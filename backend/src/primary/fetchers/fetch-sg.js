import { parseTicketmasterUrl } from "../utils/parseTicketmasterUrl.js";
import {
  sgGet as defaultSgGet,
  extractZoneMap,
  parseSgdPriceCents,
  fetchSGCalendarEvents as defaultFetchSGCalendarEvents,
  detectSGSmartQueue as defaultDetectSGSmartQueue,
} from "../utils/sgClient.js";
import {
  stripFieldPrefix,
  rememberSgSections,
} from "../utils/sgKnownSections.js";

const MAX_DETAIL_REQUESTS_PER_RUN = 6;

function parseSectionTokens(section) {
  if (!section || typeof section !== "string") return [];
  return section
    .split(/,+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
}

function buildZonesByDesc(zoneEntries) {
  const map = new Map();
  for (const [key, z] of zoneEntries) {
    const descUpper = String(z?.description || stripFieldPrefix(key))
      .trim()
      .toUpperCase();
    if (!map.has(descUpper)) map.set(descUpper, []);
    map.get(descUpper).push(key);
  }
  return map;
}

function matchesZone(zoneKey, zone, tokens, zonesByDesc) {
  if (!tokens || tokens.length === 0) return true;

  const stripped = stripFieldPrefix(zoneKey);
  const keyUpper = String(zoneKey || "").trim().toUpperCase();
  const descUpper = String(zone?.description || stripped)
    .trim()
    .toUpperCase();
  const groupUpper = String(zone?.groupName || "").trim().toUpperCase();
  const siblings = zonesByDesc.get(descUpper) || [];

  for (const token of tokens) {
    if (token === stripped || token === keyUpper || token === descUpper) {
      return true;
    }
    if (groupUpper && token === groupUpper) {
      return true;
    }
    // Synthetic _A alias when an unsuffixed block (e.g. field_105) coexists with field_105_B
    if (
      token === `${descUpper}_A` &&
      stripped === descUpper &&
      !siblings.some((k) => stripFieldPrefix(k) === `${descUpper}_A`)
    ) {
      return true;
    }
  }

  return false;
}

function formatFoundZoneLabel(zoneKey, zone, zonesByDesc) {
  const stripped = stripFieldPrefix(zoneKey);
  const descRaw = String(zone?.description || stripped).trim();
  const descUpper = descRaw.toUpperCase();
  const groupRaw = String(zone?.groupName || "").trim();
  const siblings = zonesByDesc.get(descUpper) || [];

  let base = descRaw;
  if (siblings.length > 1) {
    if (stripped === descUpper && !siblings.some((k) => stripFieldPrefix(k) === `${descUpper}_A`)) {
      base = `${descUpper}_A`;
    } else {
      base = stripped;
    }
  }

  return groupRaw ? `${base} (${groupRaw})` : base;
}

function getZoneMinPriceCents(zone) {
  if (!Array.isArray(zone?.price)) return null;
  let min = null;
  for (const p of zone.price) {
    const cents = parseSgdPriceCents(p?.ticketPrice);
    if (cents != null && (min == null || cents < min)) {
      min = cents;
    }
  }
  return min;
}

/**
 * Parses `/ticket/ticket/...` HTML to extract:
 * - sold-out JS alert
 * - max selectable tickets in `#ticketPriceList`
 * - whether Pick Your Own (`#pyo-shadow-host`) is enabled
 */
function parseTicketPageHtml(html) {
  if (!html || typeof html !== "string") {
    return { soldOut: false, maxSelectableQty: null, hasPyo: false };
  }

  if (
    /This event\/section is sold out/i.test(html) ||
    /\/activity\/game\//i.test(html) && !html.includes("ticketPriceList")
  ) {
    return { soldOut: true, maxSelectableQty: 0, hasPyo: false };
  }

  const hasPyo = html.includes("pyo-shadow-host");

  let maxQuota = null;
  const quotaMatch = html.match(/maxQuota\s*=\s*(\d+)/);
  if (quotaMatch) {
    maxQuota = Number.parseInt(quotaMatch[1], 10);
  }

  let maxSelectableQty = null;
  const trRegex = /<tr\b[^>]*id="pt-[^"]*"([^>]*)>([\s\S]*?)<\/tr>/gi;
  let trMatch;
  while ((trMatch = trRegex.exec(html)) !== null) {
    const attrs = trMatch[1] || "";
    const rowHtml = trMatch[2] || "";

    const priceSizeMatch = attrs.match(/data-price-size="(\d+)"/i);
    const priceSize = priceSizeMatch ? Number.parseInt(priceSizeMatch[1], 10) || 1 : 1;

    const optRegex = /<option\b[^>]*value="(\d+)"/gi;
    let rowMaxOpt = 0;
    let optFound = false;
    let optMatch;
    while ((optMatch = optRegex.exec(rowHtml)) !== null) {
      optFound = true;
      const v = Number.parseInt(optMatch[1], 10);
      if (Number.isFinite(v) && v > rowMaxOpt) {
        rowMaxOpt = v;
      }
    }

    if (optFound) {
      const rowTickets = rowMaxOpt * priceSize;
      if (maxSelectableQty == null || rowTickets > maxSelectableQty) {
        maxSelectableQty = rowTickets;
      }
    }
  }

  if (maxSelectableQty != null && maxQuota != null && maxSelectableQty > maxQuota) {
    maxSelectableQty = maxQuota;
  }

  return { soldOut: false, maxSelectableQty, hasPyo };
}

/**
 * Checks if a PYO `seats` map has at least `minSeats` physically adjacent
 * available primary seats (`status === "00"`) in the same row without crossing
 * sold (`"01"`), aisle/gap (`"02"`), or held (`"03"`) cells.
 */
export function hasConsecutiveSGSeats(seatsMap, minSeats) {
  if (!seatsMap || typeof seatsMap !== "object" || Array.isArray(seatsMap)) {
    return false;
  }

  const rows = new Map();
  for (const [key, seat] of Object.entries(seatsMap)) {
    if (!seat || seat.status !== "00") continue;
    const parts = key.split("_");
    if (parts.length !== 2) continue;
    const r = Number.parseInt(parts[0], 10);
    const c = Number.parseInt(parts[1], 10);
    if (!Number.isFinite(r) || !Number.isFinite(c)) continue;
    if (!rows.has(r)) rows.set(r, []);
    rows.get(r).push(c);
  }

  if (minSeats <= 1) {
    return rows.size > 0;
  }

  for (const cols of rows.values()) {
    if (cols.length < minSeats) continue;
    cols.sort((a, b) => a - b);
    let run = 1;
    for (let i = 1; i < cols.length; i++) {
      if (cols[i] === cols[i - 1] + 1) {
        run++;
        if (run >= minSeats) return true;
      } else {
        run = 1;
      }
    }
  }

  return false;
}

/**
 * Evaluates a candidate zone's `/ticket/ticket/...` and (if PYO) `/ticket/select-seat/...`
 * using a per-event `detailCache` so grouped sibling queries never repeat HTTP calls.
 */
async function verifyZoneDetail({
  zone,
  areaPageUrl,
  minSeats,
  detailCache,
  budgetCounter,
  sgGetFn = defaultSgGet,
}) {
  const areaUrl = zone?.areaUrl;
  if (!areaUrl) return { ok: true, available: true };

  let detail = detailCache.get(areaUrl);
  if (!detail) {
    if (budgetCounter.used >= MAX_DETAIL_REQUESTS_PER_RUN) {
      // Avoid hammering SG when many candidate sections exist: assume BA rule holds
      return { ok: true, available: true, skippedDetail: true };
    }
    budgetCounter.used++;

    const ticketRes = await sgGetFn(areaUrl, { referer: areaPageUrl, xhr: true });
    if (ticketRes.blocked) {
      return { ok: false, blocked: true, errorMessage: ticketRes.errorMessage, httpStatus: ticketRes.httpStatus };
    }
    if (ticketRes.queueBlocked) {
      return { ok: false, queueBlocked: true, errorMessage: ticketRes.errorMessage, httpStatus: ticketRes.httpStatus };
    }
    if (ticketRes.soldOutRedirect || !ticketRes.ok) {
      detail = { soldOut: true, maxSelectableQty: 0, hasPyo: false, pyoSeats: null };
      detailCache.set(areaUrl, detail);
    } else {
      const parsed = parseTicketPageHtml(ticketRes.rawText);
      let pyoSeats = null;
      let isAutoAllocated = true;

      if (!parsed.soldOut && parsed.hasPyo && areaUrl.includes("/ticket/ticket/")) {
        const selectSeatUrl = areaUrl.replace("/ticket/ticket/", "/ticket/select-seat/");
        const seatRes = await sgGetFn(selectSeatUrl, { referer: areaPageUrl, xhr: true });
        if (seatRes.blocked) {
          return { ok: false, blocked: true, errorMessage: seatRes.errorMessage, httpStatus: seatRes.httpStatus };
        }
        if (seatRes.queueBlocked) {
          return { ok: false, queueBlocked: true, errorMessage: seatRes.errorMessage, httpStatus: seatRes.httpStatus };
        }
        if (seatRes.ok && seatRes.data && typeof seatRes.data === "object") {
          isAutoAllocated = Boolean(seatRes.data.isAreaAutoAllocatedSeat);
          if (!isAutoAllocated && seatRes.data.seats && !Array.isArray(seatRes.data.seats)) {
            pyoSeats = seatRes.data.seats;
          }
        }
      }

      detail = {
        soldOut: parsed.soldOut,
        maxSelectableQty: parsed.maxSelectableQty,
        hasPyo: parsed.hasPyo && !isAutoAllocated && pyoSeats != null,
        pyoSeats,
      };
      detailCache.set(areaUrl, detail);
    }
  }

  if (detail.soldOut) {
    return { ok: true, available: false };
  }
  if (detail.maxSelectableQty != null && detail.maxSelectableQty < minSeats) {
    return { ok: true, available: false };
  }
  if (detail.hasPyo && detail.pyoSeats) {
    if (!hasConsecutiveSGSeats(detail.pyoSeats, minSeats)) {
      return { ok: true, available: false };
    }
  }

  return { ok: true, available: true };
}

function buildQueueResult({
  gameId,
  eventName,
  venueName,
  rowNoTickets,
  detailCache,
  start,
  slug,
}) {
  const sharedPayload = {
    gameId,
    eventName,
    venueName,
    soldOut: false,
    queueActive: true,
    rowNoTickets: Boolean(rowNoTickets),
    zoneObj: null,
    detailCache,
  };
  return {
    success: true,
    isAvailable: false,
    foundPrice: null,
    priceExceeded: false,
    placesCount: rowNoTickets ? 0 : null,
    foundSection: null,
    eventName: eventName || slug,
    _sgQueueActive: true,
    latencyMs: Date.now() - start,
    _sharedPayload: sharedPayload,
  };
}

function buildBlockedResult({
  gameId,
  eventName,
  venueName,
  errorMessage,
  httpStatus,
  start,
}) {
  const blockedError = {
    errorMessage,
    errorCategory: "BLOCK",
    httpStatus: httpStatus ?? 401,
  };
  return {
    success: false,
    isAvailable: false,
    foundPrice: null,
    priceExceeded: false,
    placesCount: 0,
    foundSection: null,
    eventName: null,
    ...blockedError,
    retryable: true,
    latencyMs: Date.now() - start,
    _sharedPayload: {
      gameId,
      eventName,
      venueName,
      blockedError,
    },
  };
}

/**
 * Primary fetcher for Ticketmaster Singapore (`ticketmaster.sg`).
 * Conforms to `docs/primary/FETCHER_CONTRACT.md`.
 */
export async function fetchSG({
  eventId,
  seanceId = null,
  section = null,
  minSeats = 1,
  maxPrice = null,
  eventUrl = null,
  dbEventName = null,
  _sharedData = null,
  _deps = {},
}) {
  const start = Date.now();
  const slug = String(eventId || "").trim();
  const sgGetFn = _deps.sgGet || defaultSgGet;
  const fetchCalendarFn = _deps.fetchSGCalendarEvents || defaultFetchSGCalendarEvents;
  const detectSmartQueueFn = _deps.detectSGSmartQueue || defaultDetectSGSmartQueue;

  try {
    let gameId = seanceId ? String(seanceId).trim() : null;
    if (!gameId && eventUrl) {
      try {
        const parsed = parseTicketmasterUrl(eventUrl);
        if (parsed.seanceId) gameId = String(parsed.seanceId);
      } catch {
        // ignore
      }
    }

    let eventName = dbEventName || null;
    let venueName = null;
    let zoneObj = null;
    let soldOut = false;
    let rowNoTickets = false;
    let detailCache = new Map();

    if (_sharedData && (!gameId || String(_sharedData.gameId) === String(gameId))) {
      gameId = _sharedData.gameId;
      eventName = _sharedData.eventName || eventName;
      venueName = _sharedData.venueName || null;
      detailCache = _sharedData.detailCache || new Map();

      if (_sharedData.queueActive) {
        return buildQueueResult({
          gameId,
          eventName,
          venueName,
          rowNoTickets: Boolean(_sharedData.rowNoTickets),
          detailCache,
          start,
          slug,
        });
      }
      if (_sharedData.blockedError) {
        return {
          success: false,
          isAvailable: false,
          foundPrice: null,
          priceExceeded: false,
          placesCount: 0,
          foundSection: null,
          eventName: null,
          ..._sharedData.blockedError,
          retryable: true,
          latencyMs: Date.now() - start,
          _sharedPayload: _sharedData,
        };
      }

      zoneObj = _sharedData.zoneObj || null;
      soldOut = Boolean(_sharedData.soldOut);
    } else {
      // Fetch calendar metadata (cached 2m / 30s) for venueName, eventName, and gameId resolution
      const cal = await fetchCalendarFn(slug);
      if (!cal.ok && cal.blocked) {
        return buildBlockedResult({
          gameId,
          eventName,
          venueName,
          errorMessage: cal.errorMessage,
          httpStatus: cal.httpStatus ?? 401,
          start,
        });
      }
      if (!cal.ok && cal.queueBlocked) {
        return buildQueueResult({
          gameId,
          eventName,
          venueName,
          rowNoTickets: false,
          detailCache,
          start,
          slug,
        });
      }

      if (cal.ok) {
        venueName = cal.venueName || null;
        eventName = cal.title || eventName;
        if (gameId && Array.isArray(cal.events)) {
          const matched = cal.events.find((e) => String(e.id) === gameId);
          if (matched) {
            venueName = matched.fieldName || venueName;
            eventName = matched.title || eventName;
          }
        } else if (!gameId && Array.isArray(cal.events) && cal.events.length > 0) {
          const active =
            cal.events.find(
              (e) => !String(e.class || "").toLowerCase().includes("soldout"),
            ) || cal.events[0];
          gameId = active?.id ? String(active.id) : null;
          venueName = active?.fieldName || venueName;
          eventName = active?.title || eventName;
        }
        if (gameId && cal.noTicketsByGameId) {
          rowNoTickets = Boolean(cal.noTicketsByGameId[String(gameId)]);
        }
      }

      if (!gameId) {
        return {
          success: true,
          isAvailable: false,
          foundPrice: null,
          priceExceeded: false,
          placesCount: 0,
          foundSection: null,
          eventName: eventName || slug,
          latencyMs: Date.now() - start,
        };
      }

      const mapUrl = `https://ticketmaster.sg/ticket/get-area-map/${encodeURIComponent(slug)}/${encodeURIComponent(gameId)}`;
      const areaPageUrl = `https://ticketmaster.sg/ticket/area/${encodeURIComponent(slug)}/${encodeURIComponent(gameId)}`;
      const mapRes = await sgGetFn(mapUrl, { referer: areaPageUrl, xhr: true });

      if (mapRes.blocked) {
        const isSmartQueue = await detectSmartQueueFn(slug, gameId);
        if (isSmartQueue) {
          console.log(
            `[SG] ⏳ SmartQueue aktif (${slug}/${gameId}${rowNoTickets ? " — No tickets available" : ""}) — ARANIYOR olarak devam ediliyor`,
          );
          return buildQueueResult({
            gameId,
            eventName,
            venueName,
            rowNoTickets,
            detailCache,
            start,
            slug,
          });
        }
        return buildBlockedResult({
          gameId,
          eventName,
          venueName,
          errorMessage: mapRes.errorMessage,
          httpStatus: mapRes.httpStatus ?? 401,
          start,
        });
      }

      if (mapRes.queueBlocked) {
        return buildQueueResult({
          gameId,
          eventName,
          venueName,
          rowNoTickets,
          detailCache,
          start,
          slug,
        });
      }

      if (mapRes.soldOutRedirect) {
        soldOut = true;
      } else if (!mapRes.ok) {
        return {
          success: false,
          isAvailable: false,
          foundPrice: null,
          priceExceeded: false,
          placesCount: 0,
          foundSection: null,
          eventName: null,
          errorMessage: mapRes.errorMessage,
          errorCategory: "HTTP_ERROR",
          httpStatus: mapRes.httpStatus ?? null,
          retryable: true,
          latencyMs: Date.now() - start,
        };
      } else {
        zoneObj = extractZoneMap(mapRes.rawText);
        if (!zoneObj) {
          if (/queue-it\.net|queues?\.ticketmaster|"queueConfig"/i.test(mapRes.rawText || "")) {
            return buildQueueResult({
              gameId,
              eventName,
              venueName,
              rowNoTickets,
              detailCache,
              start,
              slug,
            });
          }
          return {
            success: false,
            isAvailable: false,
            foundPrice: null,
            priceExceeded: false,
            placesCount: 0,
            foundSection: null,
            eventName: null,
            errorMessage: "PARSING_ERROR: SG harita yanıtında var zone bulunamadı",
            errorCategory: "PARSING_ERROR",
            httpStatus: 200,
            retryable: true,
            latencyMs: Date.now() - start,
          };
        }

        // Persist known event & stadium sections whenever map is open
        rememberSgSections({ eventId: slug, venueName, zoneObj });
      }
    }

    const sharedPayload = {
      gameId,
      eventName,
      venueName,
      soldOut,
      zoneObj,
      detailCache,
    };

    if (soldOut || !zoneObj || Object.keys(zoneObj).length === 0) {
      return {
        success: true,
        isAvailable: false,
        foundPrice: null,
        priceExceeded: false,
        placesCount: 0,
        foundSection: null,
        eventName: eventName || slug,
        latencyMs: Date.now() - start,
        _sharedPayload: sharedPayload,
      };
    }

    const zoneEntries = Object.entries(zoneObj).filter(
      ([, z]) => z && typeof z === "object",
    );
    const nonUnavailable = zoneEntries.filter(
      ([, z]) => String(z.areaStatus || "").toUpperCase() !== "UNAVAILABLE",
    );

    if (nonUnavailable.length === 0) {
      return {
        success: true,
        isAvailable: false,
        foundPrice: null,
        priceExceeded: false,
        placesCount: 0,
        foundSection: null,
        eventName: eventName || slug,
        latencyMs: Date.now() - start,
        _sharedPayload: sharedPayload,
      };
    }

    const zonesByDesc = buildZonesByDesc(zoneEntries);
    const tokens = parseSectionTokens(section);
    const effectiveMinSeats = Math.max(1, Number(minSeats) || 1);
    const areaPageUrl = `https://ticketmaster.sg/ticket/area/${encodeURIComponent(slug)}/${encodeURIComponent(gameId)}`;

    const candidates = [];
    for (const [zoneKey, z] of nonUnavailable) {
      if (!matchesZone(zoneKey, z, tokens, zonesByDesc)) continue;
      const statusUpper = String(z.areaStatus || "").toUpperCase();
      if (effectiveMinSeats >= 2 && statusUpper === "SINGLE SEATS") {
        continue;
      }
      const priceCents = getZoneMinPriceCents(z);
      candidates.push({ zoneKey, zone: z, priceCents });
    }

    candidates.sort(
      (a, b) => (a.priceCents ?? Number.MAX_SAFE_INTEGER) - (b.priceCents ?? Number.MAX_SAFE_INTEGER),
    );

    let cheapestAvailable = null;
    let availableLabels = [];
    let cheapestExceeded = null;
    let exceededLabels = [];

    const budgetCounter = { used: 0 };

    for (const cand of candidates) {
      // Once we have a confirmed within-budget match, skip strictly more expensive candidates
      if (
        cheapestAvailable != null &&
        cand.priceCents != null &&
        cand.priceCents > cheapestAvailable
      ) {
        break;
      }

      // For minSeats >= 2, verify ticket dropdown qty and PYO adjacency (if PYO enabled)
      if (effectiveMinSeats >= 2) {
        const verify = await verifyZoneDetail({
          zone: cand.zone,
          areaPageUrl,
          minSeats: effectiveMinSeats,
          detailCache,
          budgetCounter,
          sgGetFn,
        });

        if (!verify.ok) {
          if (verify.queueBlocked) {
            return buildQueueResult({
              gameId,
              eventName,
              venueName,
              rowNoTickets,
              detailCache,
              start,
              slug,
            });
          }
          return buildBlockedResult({
            gameId,
            eventName,
            venueName,
            errorMessage: verify.errorMessage,
            httpStatus: verify.httpStatus ?? 401,
            start,
          });
        }

        if (!verify.available) {
          continue;
        }
      }

      const label = formatFoundZoneLabel(cand.zoneKey, cand.zone, zonesByDesc);

      if (maxPrice == null || (cand.priceCents != null && cand.priceCents <= maxPrice)) {
        if (cand.priceCents != null) {
          if (cheapestAvailable == null || cand.priceCents < cheapestAvailable) {
            cheapestAvailable = cand.priceCents;
            availableLabels = [label];
          } else if (cand.priceCents === cheapestAvailable) {
            availableLabels.push(label);
          }
        } else if (cheapestAvailable == null) {
          availableLabels.push(label);
        }
      } else if (cand.priceCents != null) {
        if (cheapestExceeded == null || cand.priceCents < cheapestExceeded) {
          cheapestExceeded = cand.priceCents;
          exceededLabels = [label];
        } else if (cand.priceCents === cheapestExceeded) {
          exceededLabels.push(label);
        }
      }
    }

    const isAvailable = availableLabels.length > 0;
    const priceExceeded = !isAvailable && cheapestExceeded != null;
    const foundPrice = isAvailable
      ? cheapestAvailable
      : priceExceeded
        ? cheapestExceeded
        : null;
    const foundSection = isAvailable
      ? [...new Set(availableLabels)].slice(0, 5).join(", ")
      : priceExceeded
        ? [...new Set(exceededLabels)].slice(0, 5).join(", ")
        : null;

    return {
      success: true,
      isAvailable,
      foundPrice,
      priceExceeded,
      placesCount: null,
      foundSection,
      eventName: eventName || slug,
      latencyMs: Date.now() - start,
      _sharedPayload: sharedPayload,
    };
  } catch (err) {
    return {
      success: false,
      isAvailable: false,
      foundPrice: null,
      priceExceeded: false,
      placesCount: 0,
      foundSection: null,
      eventName: null,
      errorMessage: `SG_ERROR: ${err.message}`,
      httpStatus: err.response?.status ?? null,
      latencyMs: Date.now() - start,
    };
  }
}
