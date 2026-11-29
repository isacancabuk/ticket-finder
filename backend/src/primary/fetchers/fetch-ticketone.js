import axios from "axios";
import { getTicketOneTokens } from "../utils/ticketoneTokenProvider.js";
import { normalizeError } from "../utils/normalizeError.js";
import {
  matchesSection,
  evaluateLiteMode,
  buildEventimV7Urls,
  EVENTIM_V7_HEADERS,
} from "../utils/ticketoneHelpers.js";
import { memoRequest } from "../utils/shortCache.js";

// Aynı etkinliğin sorguları (grup) seatmap / mapping / availability yanıtlarını 30 sn
// paylaşır. İmzalı URL anahtar olduğu için token yenilenince cache kendiliğinden ayrışır.
async function cachedGet(url, config) {
  const { value } = await memoRequest(`t1:${url}`, () => axios.get(url, config));
  return value;
}

// ── Eventim v7 Decoders ───────────────────────────────────────────────

/**
 * Decodes Eventim v7 mapping payload:
 *   - seats: [[dSeatId, dCol1, dPriceCategoryId, [holds]], ...]
 *   - generalAdmissions: [[dGaId, dCol1, dPriceCategoryId, ...], ...]
 * Note: Hold tags like [20] (VIP package contingent) are NOT filtered out;
 * mapped seats with priceCatId > 0 are evaluated directly against availability status === 1.
 */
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

/**
 * Decodes Eventim v7 availability payload:
 *   - seats: [[dSeatId, status], ...] (seatId is cumulative delta, status is absolute: 1=available, 2=sold, 0=held)
 *   - generalAdmissions: [[dGaId, count], ...]
 */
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
 * Evaluates a single Eventim v7 block across its contiguous row segments and mapped GA areas.
 * Within each row segment (`row.seats[k]`), consecutive elements are physically adjacent seats
 * without crossing aisles (aisle breaks start a new segment or distinct `row.id`).
 */
function evaluateBlockV7(block, seatPcMap, gaPcMap, availMap, gaAvailMap) {
  const blockPcStats = new Map(); // pcId -> { availCount, maxRun }

  const recordStats = (pcId, countAdd, runLen) => {
    let entry = blockPcStats.get(pcId);
    if (!entry) {
      entry = { availCount: 0, maxRun: 0 };
      blockPcStats.set(pcId, entry);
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

      for (let i = 0; i < seg.length; i++) {
        curId = i === 0 ? seg[i][0] : curId + seg[i][0];
        const pcId = seatPcMap.get(curId);
        const isOk = pcId != null && availMap.get(curId) === 1;

        if (isOk) {
          if (pcId === prevPcId) {
            run++;
          } else {
            run = 1;
            prevPcId = pcId;
          }
          recordStats(pcId, 1, run);
        } else {
          run = 0;
          prevPcId = null;
        }
      }
    }
  }

  for (const ga of block?.generalAdmissions || []) {
    if (!ga || ga.id == null) continue;
    const pcId = gaPcMap.get(ga.id);
    if (pcId == null) continue; // unmapped decorative block (Disabili, Sky Box, Upgrade, VIP 1)
    const gaCount = gaAvailMap.get(ga.id) || 0;
    if (gaCount > 0) {
      recordStats(pcId, gaCount, gaCount);
    }
  }

  return blockPcStats;
}

// ── Main Fetcher ──────────────────────────────────────────────────────

/**
 * Fetches TicketOne (Eventim IT) availability using Eventim Seatmap API v7.
 *
 * @param {object} params
 * @param {string} params.eventId - Numeric event ID
 * @param {string|null} params.section - Comma-separated section/block or category names to filter
 * @param {number} params.minSeats - Minimum consecutive seats required (default: 1)
 * @param {number|null} params.maxPrice - Maximum price in eurocents (null = no limit)
 * @param {string} params.eventUrl - Full TicketOne event URL
 * @returns {Promise<object>} Standardized availability result
 */
export async function fetchTicketOne({
  eventId,
  section,
  minSeats = 1,
  maxPrice,
  eventUrl,
}) {
  const start = Date.now();
  const effectiveMinSeats = Math.max(1, Number(minSeats) || 1);

  try {
    // ── Phase 1: Get tokens ─────────────────────────────────────────
    let tokens;
    try {
      tokens = await getTicketOneTokens(eventUrl);
    } catch (err) {
      throw new Error(`TOKEN_HARVEST_FAILED: ${err.message}`);
    }

    const eventName = tokens.metadata?.eventName || "TicketOne Event";

    // ── LITE MODE: Page-level availability (no Eventim seatmap) ─────
    if (tokens.liteMode || !tokens.seatmapOptions) {
      console.log(
        `[SCRAPER-TICKETONE] 🔄 Lite mode for event ${eventId} — using page-level data`,
      );
      return evaluateLiteMode({
        categories: tokens.priceCategories || [],
        section,
        minSeats: effectiveMinSeats,
        maxPrice,
        eventName,
        startTime: start,
      });
    }

    // ── Phase 2: Fetch Eventim v7 Seatmap + Mapping + Availability ──
    const fetchV7Payloads = async (tkns, bypassCache = false) => {
      const { seatmapUrl, mappingUrl, availabilityUrl } = buildEventimV7Urls(
        tkns.seatmapOptions,
      );
      const headers = EVENTIM_V7_HEADERS(
        tkns.userAgent,
        "https://www.ticketone.it",
        eventUrl,
      );
      const getter = bypassCache ? axios.get : cachedGet;
      const [seatmapRes, mappingRes, availRes] = await Promise.all([
        getter(seatmapUrl, { headers, timeout: 15000 }),
        getter(mappingUrl, { headers, timeout: 15000 }),
        getter(availabilityUrl, { headers, timeout: 15000 }),
      ]);
      return {
        seatmapData: seatmapRes.data,
        mappingData: mappingRes.data,
        availData: availRes.data,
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
          `[SCRAPER-TICKETONE] 🛡️ Eventim v7 returned ${errStatus} — refreshing tokens...`,
        );
        try {
          activeTokens = await getTicketOneTokens(eventUrl, true);
          if (activeTokens.liteMode || !activeTokens.seatmapOptions) {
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
            console.warn(
              `[SCRAPER-TICKETONE] 🛡️ v7 retry failed (${retryErr.response?.status || retryErr.message}) — falling back to lite mode`,
            );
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
        console.warn(
          `[SCRAPER-TICKETONE] 🛡️ Eventim v7 failed (${err.response?.status || err.message}) — falling back to lite mode`,
        );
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

    const { seatmapData, mappingData, availData } = payloads;

    if (
      !seatmapData?.areas ||
      !Array.isArray(mappingData?.seats) ||
      !Array.isArray(availData?.seats)
    ) {
      throw new Error("Eventim v7 API returned invalid structure");
    }

    // ── Phase 3: Decode Mapping & Availability ──────────────────────
    const { seatPcMap, gaPcMap } = decodeMappingV7(mappingData);
    const { availMap, gaAvailMap } = decodeAvailabilityV7(availData);
    const pcInfoById = buildPcInfoMap(
      mappingData.priceCategories,
      activeTokens.priceCategories,
    );

    // Filter-independent total available seats across the entire event
    let totalEventAvailableCount = 0;
    for (const [seatId, status] of availMap) {
      if (status === 1 && seatPcMap.has(seatId)) {
        totalEventAvailableCount++;
      }
    }
    for (const [gaId, count] of gaAvailMap) {
      if (count > 0 && gaPcMap.has(gaId)) {
        totalEventAvailableCount += count;
      }
    }

    // ── Phase 4: Evaluate Each Block & Segment ──────────────────────
    const allBlocks = (seatmapData.areas || []).flatMap((a) => a?.blocks || []);
    const hits = [];

    for (const block of allBlocks) {
      const blockName = String(block?.name || block?.description || "").trim();
      const blockPcStats = evaluateBlockV7(
        block,
        seatPcMap,
        gaPcMap,
        availMap,
        gaAvailMap,
      );
      if (blockPcStats.size === 0) continue;

      const blockMatches = !section || matchesSection(blockName, section);

      for (const [pcId, stats] of blockPcStats) {
        const pcInfo = pcInfoById.get(pcId);
        const pcName = pcInfo?.name || `Category ${pcId}`;
        const pcMatches = Boolean(section && matchesSection(pcName, section));

        if (!section || blockMatches || pcMatches) {
          if (stats.availCount > 0 && stats.maxRun >= effectiveMinSeats) {
            hits.push({
              blockName,
              pcId,
              pcName,
              priceCents: pcInfo?.priceCents ?? null,
              label: blockName || pcName,
            });
          }
        }
      }
    }

    // ── Phase 5: Budget Filtering & Result Formatting ───────────────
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
        const matchedLabels = [
          ...new Set(
            priced.filter((h) => h.priceCents === foundPrice).map((h) => h.label),
          ),
        ];
        foundSection = matchedLabels.slice(0, 10).join(", ");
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
      const matchedLabels = [
        ...new Set(
          overBudget
            .filter((h) => h.priceCents === foundPrice)
            .map((h) => h.label),
        ),
      ];
      foundSection = matchedLabels.slice(0, 10).join(", ");
    }

    const latencyMs = Date.now() - start;

    console.log(
      `[SCRAPER-TICKETONE] 📋 v7 Result: available=${isAvailable}, price=${foundPrice}, exceeded=${priceExceeded}, ` +
        `section="${foundSection}", totalEvent=${totalEventAvailableCount}, latency=${latencyMs}ms`,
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
      `[SCRAPER-TICKETONE] ❌ Error: ${normalized.category}: ${normalized.message}`,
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
