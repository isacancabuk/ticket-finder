import axios from "axios";
import {
  getEventimTokens,
  getEventimResaleOffers,
  proxyEventimJson,
  fetchEventimSubBlockEntrances,
} from "../utils/eventimTokenProvider.js";
import { normalizeError } from "../utils/normalizeError.js";
import {
  matchesSection,
  evaluateLiteMode,
  buildEventimV7Urls,
  EVENTIM_V7_HEADERS,
} from "../utils/ticketoneHelpers.js";
import { memoRequest } from "../utils/shortCache.js";
import {
  evaluateSeeTickets,
  getEventimPortalInfo,
} from "../utils/seeticketsParser.js";

async function cachedGet(url, config, origin = null) {
  const { value } = await memoRequest(`ev:${url}`, async () => {
    try {
      return await axios.get(url, config);
    } catch (err) {
      // Some Akamai-gated /seatmap/ endpoints require browser telemetry; fall back seamlessly
      if (err.response?.status === 403 || err.response?.status === 401) {
        const proxied = await proxyEventimJson(url, origin).catch(() => null);
        if (proxied) return { data: proxied, status: 200 };
      }
      throw err;
    }
  });
  return value;
}

// ── Eventim v7 Decoders ───────────────────────────────────────────────

function decodeMappingV7(mappingData) {
  const validPcIds = new Set();
  for (const pc of mappingData?.priceCategories || []) {
    const rawId = pc?.id ?? pc?.[0];
    const numId = Number(String(rawId ?? "").replace(/^p/i, ""));
    if (Number.isFinite(numId) && numId > 0) validPcIds.add(numId);
  }

  // Eventim v7 mapping tuples: [deltaId, status, deltaPcId, holds].
  // `status` is an absolute enum (mh.NONE = 0 bookable, mh.BLOCKED = 1 not bookable), NOT a delta.
  const seatPcMap = new Map();
  let seatId = 0;
  let pcId = 0;

  for (const s of mappingData?.seats || []) {
    seatId += s[0];
    const status = s[1];
    pcId += s[2];
    if (status === 0 && pcId > 0 && (validPcIds.size === 0 || validPcIds.has(pcId))) {
      seatPcMap.set(seatId, pcId);
    }
  }

  const gaPcMap = new Map();
  let gaId = 0;
  let gaPc = 0;

  for (const g of mappingData?.generalAdmissions || []) {
    gaId += g[0];
    const status = g[1];
    gaPc += g[2];
    if (status === 0 && gaPc > 0 && (validPcIds.size === 0 || validPcIds.has(gaPc))) {
      gaPcMap.set(gaId, gaPc);
    }
  }

  return { seatPcMap, gaPcMap };
}

function decodeAvailabilityV7(availData) {
  const availMap = new Map();
  let seatId = 0;

  for (const s of availData?.seats || []) {
    seatId += s[0];
    availMap.set(seatId, s[1]);
  }

  const gaAvailMap = new Map();
  let gaId = 0;

  for (const g of availData?.generalAdmissions || []) {
    gaId += g[0];
    gaAvailMap.set(gaId, g[1]);
  }

  return { availMap, gaAvailMap };
}

function buildPcInfoMap(mappingPriceCategories = [], harvestedPriceCategories = []) {
  const harvestedById = new Map();
  for (const p of harvestedPriceCategories || []) {
    if (p?.id != null) {
      harvestedById.set(Number(String(p.id).replace(/^p/i, "")), p);
    }
  }

  const pcInfoById = new Map();
  for (const pc of mappingPriceCategories || []) {
    if (!pc) continue;
    const rawId = pc.id ?? pc[0];
    if (rawId == null) continue;
    const numId = Number(String(rawId).replace(/^p/i, ""));
    if (!Number.isFinite(numId) || numId <= 0) continue;

    const name = pc.name || pc[1] || `Category ${numId}`;
    const priceInfo = harvestedById.get(numId);
    const priceCents = priceInfo?.priceCents > 0 ? priceInfo.priceCents : null;

    pcInfoById.set(numId, { id: numId, name, priceCents });
  }

  return pcInfoById;
}

/**
 * Indexes seatmap geometry once per evaluation:
 *   - `seatSegmentInfo`: seatId -> { rowKey, segIndex, posInSeg } for exact resale adjacency
 *   - `gaIdToBlockName`: gaId -> blockName for GA resale section matching
 */
function buildSeatmapIndexes(allBlocks) {
  const seatSegmentInfo = new Map();
  const gaIdToBlockName = new Map();

  for (let bIdx = 0; bIdx < allBlocks.length; bIdx++) {
    const block = allBlocks[bIdx];
    const blockName = String(block?.name || block?.description || "").trim();

    for (const ga of block?.generalAdmissions || []) {
      if (ga?.id != null && blockName) {
        gaIdToBlockName.set(ga.id, blockName);
      }
    }

    for (let rIdx = 0; rIdx < (block?.rows || []).length; rIdx++) {
      const row = block.rows[rIdx];
      const rowKey = `${bIdx}:${row?.id ?? rIdx}`;
      const segments = row?.seats || [];
      for (let sIdx = 0; sIdx < segments.length; sIdx++) {
        const seg = segments[sIdx];
        if (!Array.isArray(seg) || seg.length === 0) continue;
        let curId = 0;
        for (let pos = 0; pos < seg.length; pos++) {
          curId = pos === 0 ? seg[pos][0] : curId + seg[pos][0];
          seatSegmentInfo.set(curId, { rowKey, segIndex: sIdx, posInSeg: pos });
        }
      }
    }
  }

  return { seatSegmentInfo, gaIdToBlockName };
}

export function evaluateBlockV7(
  block,
  seatPcMap,
  gaPcMap,
  availMap,
  gaAvailMap,
  seatToEntrance = null,
) {
  const blockStats = new Map(); // `${pcId}::${entrance || ""}` -> { pcId, entrance, availCount, maxRun }

  const recordStats = (pcId, entrance, countAdd, runLen) => {
    const statKey = `${pcId}::${entrance || ""}`;
    let entry = blockStats.get(statKey);
    if (!entry) {
      entry = { pcId, entrance: entrance || null, availCount: 0, maxRun: 0 };
      blockStats.set(statKey, entry);
    }
    entry.availCount += countAdd;
    if (runLen > entry.maxRun) entry.maxRun = runLen;
  };

  for (const row of block?.rows || []) {
    for (const seg of row?.seats || []) {
      if (!Array.isArray(seg) || seg.length === 0) continue;
      let curId = 0;
      let run = 0;
      let prevPcId = null;
      let prevEntrance = null;

      for (let i = 0; i < seg.length; i++) {
        curId = i === 0 ? seg[i][0] : curId + seg[i][0];
        const pcId = seatPcMap.get(curId);
        const isOk = pcId != null && availMap.get(curId) === 1;
        const entrance = seatToEntrance ? seatToEntrance.get(curId) || null : null;

        if (isOk) {
          if (pcId === prevPcId && entrance === prevEntrance) {
            run++;
          } else {
            run = 1;
            prevPcId = pcId;
            prevEntrance = entrance;
          }
          recordStats(pcId, entrance, 1, run);
        } else {
          run = 0;
          prevPcId = null;
          prevEntrance = null;
        }
      }
    }
  }

  for (const ga of block?.generalAdmissions || []) {
    if (!ga || ga.id == null) continue;
    const pcId = gaPcMap.get(ga.id);
    if (pcId == null) continue;
    const gaCount = gaAvailMap.get(ga.id) || 0;
    if (gaCount > 0) {
      recordStats(pcId, null, gaCount, gaCount);
    }
  }

  return blockStats;
}

function areResaleSeatsConsecutive(offer, seatSegmentInfo) {
  const seatIds = Array.isArray(offer?.seatIds) ? offer.seatIds : [];
  if (seatIds.length <= 1) return seatIds.length === 1;

  if (seatSegmentInfo && seatIds.every((id) => seatSegmentInfo.has(id))) {
    const first = seatSegmentInfo.get(seatIds[0]);
    const positions = [first.posInSeg];
    for (let i = 1; i < seatIds.length; i++) {
      const info = seatSegmentInfo.get(seatIds[i]);
      if (info.rowKey !== first.rowKey || info.segIndex !== first.segIndex) {
        return false;
      }
      positions.push(info.posInSeg);
    }
    positions.sort((a, b) => a - b);
    for (let i = 1; i < positions.length; i++) {
      if (positions[i] !== positions[i - 1] + 1) return false;
    }
    return true;
  }

  // Fallback using textual ticketRows & ticketSeats
  if (!offer?.ticketRows || String(offer.ticketRows).includes(",")) {
    return false;
  }
  const nums = String(offer?.ticketSeats || "")
    .split(/,+/)
    .map((s) => parseInt(s.trim(), 10))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);
  if (nums.length !== seatIds.length) return false;
  const step = nums.length >= 2 && nums[1] - nums[0] === 2 ? 2 : 1;
  for (let i = 1; i < nums.length; i++) {
    if (nums[i] !== nums[i - 1] + step) return false;
  }
  return true;
}

/**
 * Evaluates integrated Eventim Resale offers (atomic indivisible bundles).
 */
export function evaluateResaleOffers(
  resaleOffers,
  { section, effectiveMinSeats, seatSegmentInfo, gaIdToBlockName },
) {
  const hits = [];
  let totalResaleTickets = 0;

  for (const offer of resaleOffers || []) {
    const qty = Number(offer?.numberOfTickets) || 0;
    if (qty <= 0) continue;
    totalResaleTickets += qty;

    // Atomic bundle: cannot split a 2-ticket resale offer or combine two 1-ticket offers
    if (qty !== effectiveMinSeats) continue;

    const payable = Number(offer.buyerPayableAmountOffer);
    if (!Number.isFinite(payable) || payable <= 0) continue;
    const perTicketCents = Math.round((payable / qty) * 100);

    const isGA =
      offer.ticketGeneralAdmissions === "true" ||
      offer.ticketGeneralAdmissions === true ||
      (Array.isArray(offer.gaIds) && offer.gaIds.length > 0 && !(offer.seatIds?.length > 0));

    let blockLabel = null;
    if (isGA) {
      const gaId = offer.gaIds?.[0];
      blockLabel =
        (gaId != null ? gaIdToBlockName?.get(gaId) : null) ||
        offer.ticketAreas ||
        offer.tdlPriceLevelName ||
        "Stehplatz";
    } else {
      if (!areResaleSeatsConsecutive(offer, seatSegmentInfo)) continue;
      blockLabel = offer.ticketAreas || offer.tdlPriceLevelName || "Sitzplatz";
    }

    const entranceLabel = String(offer.ticketEntrances || "").trim() || null;
    const displayBase =
      entranceLabel && entranceLabel.toUpperCase() !== String(blockLabel || "").toUpperCase()
        ? entranceLabel
        : blockLabel;
    const levelName = offer.tdlPriceLevelName || "";
    const matches =
      !section ||
      matchesSection(displayBase, section) ||
      (levelName && matchesSection(levelName, section));

    if (!matches) continue;

    hits.push({
      blockName: `${displayBase} (Resale)`,
      pcName: levelName || "Resale",
      priceCents: perTicketCents,
      label: `${displayBase} (Resale)`,
    });
  }

  return { hits, totalResaleTickets };
}

function summarizeHits(hits, maxPrice) {
  const underBudget = hits.filter((h) =>
    h.priceCents != null ? !maxPrice || h.priceCents <= maxPrice : !maxPrice,
  );
  const overBudget = hits.filter(
    (h) => maxPrice && h.priceCents != null && h.priceCents > maxPrice,
  );

  let isAvailable = false;
  let foundPrice = null;
  let priceExceeded = false;
  let foundSection = null;

  if (underBudget.length > 0) {
    isAvailable = true;
    const priced = underBudget.filter((h) => h.priceCents != null);
    if (priced.length > 0) {
      let cheapest = priced[0];
      for (const h of priced) {
        if (h.priceCents < cheapest.priceCents) cheapest = h;
      }
      foundPrice = cheapest.priceCents;
      foundSection = [
        ...new Set(
          priced.filter((h) => h.priceCents === foundPrice).map((h) => h.label),
        ),
      ]
        .slice(0, 10)
        .join(", ");
    } else {
      foundSection = [...new Set(underBudget.map((h) => h.label))]
        .slice(0, 10)
        .join(", ");
    }
  } else if (overBudget.length > 0) {
    priceExceeded = true;
    let cheapest = overBudget[0];
    for (const h of overBudget) {
      if (h.priceCents < cheapest.priceCents) cheapest = h;
    }
    foundPrice = cheapest.priceCents;
    foundSection = [
      ...new Set(
        overBudget
          .filter((h) => h.priceCents === foundPrice)
          .map((h) => h.label),
      ),
    ]
      .slice(0, 10)
      .join(", ");
  }

  return { isAvailable, foundPrice, priceExceeded, foundSection };
}

// ── Main Fetcher ──────────────────────────────────────────────────────

export async function fetchEventim({
  eventId,
  section,
  minSeats = 1,
  maxPrice,
  eventUrl,
}) {
  const start = Date.now();
  const effectiveMinSeats = Math.max(1, Number(minSeats) || 1);
  const portalInfo = getEventimPortalInfo(eventUrl);

  try {
    let tokens;
    try {
      tokens = await getEventimTokens(eventUrl);
    } catch (err) {
      throw new Error(`TOKEN_HARVEST_FAILED: ${err.message}`);
    }

    const eventName = tokens.metadata?.eventName || "Eventim Event";

    // ── SEE TICKETS UK v2 SSR ENGINE ────────────────────────────────
    if (tokens.engine === "seetickets" || portalInfo.engine === "seetickets") {
      const result = evaluateSeeTickets(tokens.seeTicketsData, {
        section,
        minSeats: effectiveMinSeats,
        maxPrice,
        eventName,
        startTime: start,
      });
      console.log(
        `[SCRAPER-EVENTIM] 🎫 SeeTickets Result: available=${result.isAvailable}, price=${result.foundPrice}, exceeded=${result.priceExceeded}, ` +
          `section="${result.foundSection}", places=${result.placesCount}, latency=${result.latencyMs}ms`,
      );
      return result;
    }

    const platformId = portalInfo.platformId || 1;
    const origin = portalInfo.origin || "https://www.eventim.de";
    const resaleOffers = await getEventimResaleOffers(eventId, platformId, origin);

    // ── LITE MODE (no seatmap, e.g. stepper / Bestplatzbuchung only) ──
    if (!tokens.seatmapOptions || (tokens.liteMode && !tokens.seatmapOptions.fromResaleWidget)) {
      console.log(
        `[SCRAPER-EVENTIM] 🔄 Lite mode for event ${portalInfo.portal}:${eventId} — evaluating page categories + resale`,
      );
      const liteResult = evaluateLiteMode({
        categories: tokens.priceCategories || [],
        section,
        minSeats: effectiveMinSeats,
        maxPrice,
        eventName,
        startTime: start,
      });

      const resaleEval = evaluateResaleOffers(resaleOffers, {
        section,
        effectiveMinSeats,
        seatSegmentInfo: null,
        gaIdToBlockName: null,
      });

      if (resaleEval.hits.length > 0) {
        const combinedHits = [...resaleEval.hits];
        if (liteResult.isAvailable || liteResult.priceExceeded) {
          combinedHits.push({
            label: liteResult.foundSection || section || "Primary",
            priceCents: liteResult.foundPrice,
          });
        }
        const summary = summarizeHits(combinedHits, maxPrice);
        return {
          ...liteResult,
          ...summary,
          latencyMs: Date.now() - start,
        };
      }

      return liteResult;
    }

    // ── FULL MODE: Eventim Seatmap v7 ───────────────────────────────
    const fetchV7Payloads = async (tkns, bypassCache = false) => {
      const { seatmapUrl, mappingUrl, availabilityUrl } = buildEventimV7Urls(
        tkns.seatmapOptions,
      );
      const headers = EVENTIM_V7_HEADERS(
        tkns.userAgent,
        origin,
        eventUrl,
      );
      const getter = bypassCache ? axios.get : cachedGet;
      const getWithProxyFallback = async (url) => {
        try {
          return await getter(url, { headers, timeout: 15000 }, origin);
        } catch (err) {
          const st = err.response?.status;
          if (st === 403 || st === 401 || st === 400) {
            const proxied = await proxyEventimJson(url, origin).catch(() => null);
            if (proxied) return { data: proxied, status: 200 };
          }
          throw err;
        }
      };

      const availPromise = getWithProxyFallback(availabilityUrl).catch((err) => {
        if (tkns.seatmapOptions?.fromResaleWidget) {
          return { data: { seats: [], generalAdmissions: [] } };
        }
        throw err;
      });

      const [seatmapRes, mappingRes, availRes] = await Promise.all([
        getWithProxyFallback(seatmapUrl),
        getWithProxyFallback(mappingUrl),
        availPromise,
      ]);
      return {
        seatmapData: seatmapRes.data,
        mappingData: mappingRes.data,
        availData: availRes.data,
        seatmapUrl,
        headers,
      };
    };

    let activeTokens = tokens;
    let payloads;

    try {
      payloads = await fetchV7Payloads(activeTokens, false);
    } catch (err) {
      const errStatus = err.response?.status;
      if (errStatus === 403 || errStatus === 401 || errStatus === 400) {
        console.warn(
          `[SCRAPER-EVENTIM] 🛡️ Eventim v7 returned ${errStatus} — refreshing tokens...`,
        );
        try {
          activeTokens = await getEventimTokens(eventUrl, true);
          if (
            !activeTokens.seatmapOptions ||
            (activeTokens.liteMode && !activeTokens.seatmapOptions.fromResaleWidget)
          ) {
            return evaluateLiteMode({
              categories: activeTokens.priceCategories || [],
              section,
              minSeats: effectiveMinSeats,
              maxPrice,
              eventName: activeTokens.metadata?.eventName || eventName,
              startTime: start,
            });
          }
          payloads = await fetchV7Payloads(activeTokens, true);
        } catch (retryErr) {
          if ((activeTokens.priceCategories || []).length > 0) {
            return evaluateLiteMode({
              categories: activeTokens.priceCategories || [],
              section,
              minSeats: effectiveMinSeats,
              maxPrice,
              eventName: activeTokens.metadata?.eventName || eventName,
              startTime: start,
            });
          }
          throw retryErr;
        }
      } else if ((activeTokens.priceCategories || []).length > 0) {
        return evaluateLiteMode({
          categories: activeTokens.priceCategories || [],
          section,
          minSeats: effectiveMinSeats,
          maxPrice,
          eventName: activeTokens.metadata?.eventName || eventName,
          startTime: start,
        });
      } else {
        throw err;
      }
    }

    const { seatmapData, mappingData, availData, seatmapUrl, headers: v7Headers } = payloads;
    if (
      !seatmapData?.areas ||
      !Array.isArray(mappingData?.seats) ||
      !Array.isArray(availData?.seats)
    ) {
      throw new Error("Eventim v7 API returned invalid structure");
    }

    const { seatPcMap, gaPcMap } = decodeMappingV7(mappingData);
    const { availMap, gaAvailMap } = decodeAvailabilityV7(availData);
    const pcInfoById = buildPcInfoMap(
      mappingData.priceCategories,
      activeTokens.priceCategories,
    );

    const locale = portalInfo.portal === "UK" ? "en" : "de";
    const subBlocksByBlockId = await fetchEventimSubBlockEntrances({
      seatmapData,
      seatmapUrl,
      headers: v7Headers,
      origin,
      locale,
    });

    // Filter-independent primary total available count (seated + mapped GA)
    let totalPrimaryAvail = 0;
    for (const [seatId, status] of availMap) {
      if (status === 1 && seatPcMap.has(seatId)) {
        totalPrimaryAvail++;
      }
    }
    for (const [gaId, count] of gaAvailMap) {
      if (count > 0 && gaPcMap.has(gaId)) {
        totalPrimaryAvail += count;
      }
    }

    const allBlocks = (seatmapData.areas || []).flatMap((a) => a?.blocks || []);
    const { seatSegmentInfo, gaIdToBlockName } = buildSeatmapIndexes(allBlocks);

    const hits = [];

    for (const block of allBlocks) {
      const blockName = String(block?.name || block?.description || "").trim();
      const seatToEntrance =
        block?.id != null ? subBlocksByBlockId.get(block.id)?.seatToEntrance || null : null;
      const blockStats = evaluateBlockV7(
        block,
        seatPcMap,
        gaPcMap,
        availMap,
        gaAvailMap,
        seatToEntrance,
      );
      if (blockStats.size === 0) continue;

      for (const stats of blockStats.values()) {
        const effectiveName = stats.entrance || blockName;
        const pcInfo = pcInfoById.get(stats.pcId);
        const pcName = pcInfo?.name || `Category ${stats.pcId}`;
        const sectionMatches = Boolean(
          !section ||
            (effectiveName && matchesSection(effectiveName, section)) ||
            matchesSection(pcName, section),
        );

        if (sectionMatches) {
          if (stats.availCount > 0 && stats.maxRun >= effectiveMinSeats) {
            hits.push({
              blockName: effectiveName,
              pcId: stats.pcId,
              pcName,
              priceCents: pcInfo?.priceCents ?? null,
              label: effectiveName || pcName,
            });
          }
        }
      }
    }

    // Integrated Resale evaluation
    const resaleEval = evaluateResaleOffers(resaleOffers, {
      section,
      effectiveMinSeats,
      seatSegmentInfo,
      gaIdToBlockName,
    });
    hits.push(...resaleEval.hits);

    const totalEventAvailableCount =
      totalPrimaryAvail + resaleEval.totalResaleTickets;

    const { isAvailable, foundPrice, priceExceeded, foundSection } =
      summarizeHits(hits, maxPrice);

    const latencyMs = Date.now() - start;

    console.log(
      `[SCRAPER-EVENTIM] 📋 v7 Result: available=${isAvailable}, price=${foundPrice}, exceeded=${priceExceeded}, ` +
        `section="${foundSection}", primary=${totalPrimaryAvail}, resale=${resaleEval.totalResaleTickets}, latency=${latencyMs}ms`,
    );

    return {
      success: true,
      isAvailable,
      foundPrice,
      priceExceeded,
      foundSection,
      placesCount: totalEventAvailableCount,
      eventName: activeTokens.metadata?.eventName || eventName,
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    const normalized = normalizeError(err);
    console.error(
      `[SCRAPER-EVENTIM] ❌ Error: ${normalized.category}: ${normalized.message}`,
    );
    return {
      success: false,
      errorMessage: `${normalized.category}: ${normalized.message}`,
      errorCategory: normalized.category,
      httpStatus: normalized.httpStatus,
      responseBody: normalized.responseBody,
      retryable: normalized.retryable,
      latencyMs,
    };
  }
}
