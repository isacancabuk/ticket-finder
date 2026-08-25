import { gotScraping } from "got-scraping";
import { normalizeError } from "../utils/normalizeError.js";
import { getHUCredentials } from "../utils/huCookieProvider.js";

const eventCache = new Map();
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

function parseEventData(eventPageData) {
  const priceMap = {};
  let totalStock = 0;
  
  // 1. Build priceMap from price_bands (converting to cents)
  const priceBands = eventPageData?.props?.price_bands || [];
  for (const pb of priceBands) {
    if (pb.id && pb.lowest_price != null) {
      priceMap[pb.id] = Math.round(pb.lowest_price * 100);
    }
  }
  
  // 2. Sum current_stock from tickets items
  const tickets = eventPageData?.props?.tickets || [];
  for (const group of tickets) {
    const items = group.items || [];
    for (const item of items) {
      if (item.current_stock != null) {
        totalStock += item.current_stock;
      }
      // Fallback pricing if price_bands was empty (converting to cents)
      if (item.price_band_id && item.pricing?.[0]?.display_total != null) {
        if (priceMap[item.price_band_id] == null) {
          priceMap[item.price_band_id] = Math.round(item.pricing[0].display_total * 100);
        }
      }
    }
  }
  
  return { priceMap, totalStock };
}

export async function getEventDetails(eventId, credentials) {
  const now = Date.now();
  if (eventCache.has(eventId)) {
    const cached = eventCache.get(eventId);
    if (now - cached.cachedAt < CACHE_TTL_MS) {
      return cached;
    }
  }

  const url = `https://ln.funcode.hu/events/${eventId}`;
  
  // Step 1: Fetch HTML to get Inertia version and initial event details
  const resHtml = await gotScraping({
    url,
    headers: {
      "User-Agent": credentials.userAgent,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
      Referer: "https://ln.funcode.hu/",
      Cookie: credentials.cookieString,
    },
    timeout: { request: 15000 },
  });

  if (resHtml.statusCode !== 200) {
    throw new Error(`Failed to fetch event page HTML: HTTP ${resHtml.statusCode}`);
  }

  const html = resHtml.body;
  const match = html.match(/data-page="([^"]+)"/);
  if (!match) {
    throw new Error("data-page attribute not found in HTML");
  }

  const unescaped = match[1]
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#039;/g, "'")
    .replace(/&#x27;/g, "'");

  const parsed = JSON.parse(unescaped);
  const version = parsed.version;
  if (!version) {
    throw new Error("Inertia version not found in HTML data-page");
  }

  const props = parsed.props || {};
  const eventName = props.event?.name || "Funcode Event";
  const eventDate = props.event?.start_date || props.event?.start_datetime?.split(" ")[0] || null;
  
  const venueName = props.venue?.name || "";
  const venueCity = props.venue?.city?.name || props.venue?.city || "";
  const eventLocation = [venueName, venueCity].filter(Boolean).join(" - ") || null;

  // Step 2: Fetch Inertia JSON with partial reload headers to load tickets and price_bands
  const resJson = await gotScraping({
    url,
    headers: {
      "User-Agent": credentials.userAgent,
      Accept: "application/json, text/plain, */*",
      "X-Inertia": "true",
      "X-Inertia-Version": version,
      "X-Inertia-Partial-Component": "shop::events/show",
      "X-Inertia-Partial-Only": "tickets,price_bands,seating_plan,bundles,charities,general_admission_spaces,guest_lists,products,season_tickets",
      "X-Requested-With": "XMLHttpRequest",
      Referer: url,
      Cookie: credentials.cookieString,
    },
    timeout: { request: 15000 },
    responseType: "json",
  });

  if (resJson.statusCode !== 200) {
    throw new Error(`Failed to fetch event details Inertia JSON: HTTP ${resJson.statusCode}`);
  }

  const { priceMap, totalStock } = parseEventData(resJson.body);

  const result = {
    priceMap,
    eventName,
    eventDate,
    eventLocation,
    totalStock,
    seatingPlanSchema: resJson.body?.props?.seating_plan?.schema || null,
    cachedAt: now,
  };

  eventCache.set(eventId, result);
  return result;
}

function detectStep(sortedSeats) {
  if (sortedSeats.length < 2) return 1;
  let count1 = 0, count2 = 0;
  for (let i = 1; i < sortedSeats.length; i++) {
    const gap = sortedSeats[i] - sortedSeats[i - 1];
    if (gap === 1) count1++;
    else if (gap === 2) count2++;
  }
  return count2 > count1 ? 2 : 1;
}

function hasConsecutiveSeats(sortedSeats, n) {
  if (sortedSeats.length < n) return false;
  if (n <= 1) return true;
  const step = detectStep(sortedSeats);
  let run = 1;
  for (let i = 1; i < sortedSeats.length; i++) {
    if (sortedSeats[i] === sortedSeats[i - 1] + step) {
      run++;
      if (run >= n) return true;
    } else {
      run = 1;
    }
  }
  return false;
}

function matchesSection(key, section) {
  if (!key || !section) return false;
  const k = key.trim().toLowerCase();
  const s = section.trim().toLowerCase();
  if (k === s) return true;
  if (k.startsWith(`${s} `) || k.startsWith(`${s}-`)) return true;
  if (k.endsWith(` ${s}`) || k.endsWith(`-${s}`)) return true;
  if (k.includes(` ${s} `) || k.includes(`(${s})`)) return true;
  return false;
}

export async function fetchHU({ eventId, section, minSeats = 1, maxPrice }) {
  const start = Date.now();

  const doFetch = async (creds) => {
    // 1. Fetch cached/fresh event details
    const eventDetails = await getEventDetails(eventId, creds);
    const { priceMap, eventName, totalStock } = eventDetails;

    // 2. Fetch general availability
    const availUrl = `https://ln.funcode.hu/events/${eventId}/seating-plan/availability?force_refresh=0`;
    const res = await gotScraping({
      url: availUrl,
      headers: {
        "User-Agent": creds.userAgent,
        Accept: "application/json, text/plain, */*",
        Referer: "https://ln.funcode.hu/",
        Cookie: creds.cookieString,
      },
      timeout: { request: 15000 },
      responseType: "json",
    });

    if (res.statusCode !== 200) {
      throw new Error(`Failed to fetch general availability: HTTP ${res.statusCode}`);
    }

    const data = res.body;
    const priceBands = data?.price_bands || [];

    let isAvailable = false;
    let foundPrice = null;
    let priceExceeded = false;
    let foundSectionStr = null;

    const isBroadMode = !section;

    // ── Step A: Collect ALL unique available areas across all price bands (for global placesCount) ──
    const allAvailableAreas = new Map(); // areaId -> areaId (deduplicated)
    let hasGAWithoutAreas = false;

    for (const pb of priceBands) {
      const areas = pb.areas || [];
      const hasAreas = areas.length > 0;
      if (hasAreas) {
        for (const a of areas) {
          if (a.has_available_spaces && !allAvailableAreas.has(a.id)) {
            allAvailableAreas.set(a.id, a.id);
          }
        }
      } else if (pb.has_available_tickets) {
        hasGAWithoutAreas = true;
      }
    }

    // ── Step B: Fetch seat details for ALL available areas in parallel (used for placesCount) ──
    const areaSeatCache = new Map(); // areaId -> seats array
    if (allAvailableAreas.size > 0) {
      const areaIds = Array.from(allAvailableAreas.keys());
      const seatFetches = areaIds.map(async (areaId) => {
        try {
          const areaUrl = `https://ln.funcode.hu/events/${eventId}/seating-plan/availability?force_refresh=0&area_id=${areaId}&area_schema=1`;
          const areaRes = await gotScraping({
            url: areaUrl,
            headers: {
              "User-Agent": creds.userAgent,
              Accept: "application/json, text/plain, */*",
              Referer: "https://ln.funcode.hu/",
              Cookie: creds.cookieString,
            },
            timeout: { request: 15000 },
            responseType: "json",
          });
          if (areaRes.statusCode === 200 && areaRes.body?.seats) {
            const available = areaRes.body.seats.filter(
              (s) => s.is_available === true && s.is_restricted === false
            );
            return { areaId, seats: available };
          }
          return { areaId, seats: [] };
        } catch {
          return { areaId, seats: [] };
        }
      });
      const results = await Promise.all(seatFetches);
      for (const r of results) {
        areaSeatCache.set(r.areaId, r.seats);
      }
    }

    // ── Step C: Compute global placesCount (always total available seats across entire event) ──
    let realPlacesCount = 0;
    for (const seats of areaSeatCache.values()) {
      realPlacesCount += seats.length;
    }
    if (realPlacesCount === 0 && hasGAWithoutAreas) {
      realPlacesCount = totalStock || 1;
    }

    // ── Step D: Availability & price logic (differs by broad vs section mode) ──
    if (isBroadMode) {
      let cheapestPrice = null;
      const cheapestPriceBandNames = [];

      for (const pb of priceBands) {
        const areas = pb.areas || [];
        const hasAreas = areas.length > 0;
        const hasAvailableAreas = hasAreas && areas.some(a => a.has_available_spaces);
        const isPbAvailable = pb.has_available_tickets && (!hasAreas || hasAvailableAreas);

        if (isPbAvailable) {
          const price = priceMap[pb.id];
          if (price != null) {
            if (cheapestPrice === null || price < cheapestPrice) {
              cheapestPrice = price;
              cheapestPriceBandNames.length = 0;
              if (pb.name) cheapestPriceBandNames.push(pb.name);
            } else if (price === cheapestPrice) {
              if (pb.name && !cheapestPriceBandNames.includes(pb.name)) {
                cheapestPriceBandNames.push(pb.name);
              }
            }
            if (!maxPrice || price <= maxPrice) {
              isAvailable = true;
            } else {
              priceExceeded = true;
            }
          } else {
            isAvailable = true;
            if (pb.name && !cheapestPriceBandNames.includes(pb.name)) {
              cheapestPriceBandNames.push(pb.name);
            }
          }
        }
      }

      if (cheapestPrice !== null) {
        foundPrice = cheapestPrice;
        if (isAvailable) {
          priceExceeded = false;
        }
      }

      if (cheapestPriceBandNames.length > 0) {
        foundSectionStr = cheapestPriceBandNames.join(", ");
      }
    } else {
      // Section mode: check specific area(s) for availability/price using cached seat data
      const targetSections = section
        .split(/,+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);

      let lowestAvailablePrice = null;
      let lowestPriceExceededPrice = null;
      let matchedSectionName = null;

      for (const targetSec of targetSections) {
        const matchingAreas = [];
        for (const pb of priceBands) {
          const areas = pb.areas || [];
          const hasAreas = areas.length > 0;

          // Support General Admission matching for categories with no seating plan areas
          if (!hasAreas && matchesSection(pb.name, targetSec)) {
            if (pb.has_available_tickets) {
              const price = priceMap[pb.id];
              if (price != null) {
                if (!maxPrice || price <= maxPrice) {
                  if (lowestAvailablePrice === null || price < lowestAvailablePrice) {
                    lowestAvailablePrice = price;
                    matchedSectionName = pb.name;
                  }
                } else {
                  if (lowestPriceExceededPrice === null || price < lowestPriceExceededPrice) {
                    lowestPriceExceededPrice = price;
                    matchedSectionName = pb.name;
                  }
                }
              } else {
                isAvailable = true;
                matchedSectionName = pb.name;
              }
            }
            continue;
          }

          for (const area of areas) {
            if (matchesSection(area.name, targetSec) || matchesSection(pb.name, targetSec)) {
              matchingAreas.push({
                areaId: area.id,
                areaName: area.name,
                priceBandId: pb.id,
                hasAvailableSpaces: area.has_available_spaces,
              });
            }
          }
        }

        const availableAreas = matchingAreas.filter((a) => a.hasAvailableSpaces);

        if (availableAreas.length > 0) {
          for (const area of availableAreas) {
            // Use cached seat data instead of fetching again
            const availableSeats = areaSeatCache.get(area.areaId) || [];

            if (availableSeats.length === 0) continue;

            const seatsByRow = {};
            for (const s of availableSeats) {
              const rowId = s.row?.name || s.row?.local_id || "default";
              if (!seatsByRow[rowId]) {
                seatsByRow[rowId] = [];
              }
              const seatNum = parseInt(s.name, 10);
              if (!isNaN(seatNum)) {
                seatsByRow[rowId].push(seatNum);
              }
            }

            let areaHasSeats = false;
            for (const rowId of Object.keys(seatsByRow)) {
              const rowSeats = seatsByRow[rowId].sort((a, b) => a - b);
              if (hasConsecutiveSeats(rowSeats, minSeats)) {
                areaHasSeats = true;
                break;
              }
            }

            if (areaHasSeats) {
              const price = priceMap[area.priceBandId];
              if (price != null) {
                if (!maxPrice || price <= maxPrice) {
                  if (lowestAvailablePrice === null || price < lowestAvailablePrice) {
                    lowestAvailablePrice = price;
                    matchedSectionName = area.areaName;
                  }
                } else {
                  if (lowestPriceExceededPrice === null || price < lowestPriceExceededPrice) {
                    lowestPriceExceededPrice = price;
                    matchedSectionName = area.areaName;
                  }
                }
              } else {
                isAvailable = true;
                matchedSectionName = area.areaName;
              }
            }
          }
        }
      }

      if (lowestAvailablePrice !== null) {
        isAvailable = true;
        foundPrice = lowestAvailablePrice;
        foundSectionStr = matchedSectionName;
      } else if (lowestPriceExceededPrice !== null) {
        priceExceeded = true;
        foundPrice = lowestPriceExceededPrice;
        foundSectionStr = matchedSectionName;
      }

    }

    // placesCount is ALWAYS the total available seats across the entire event
    const placesCount = (isAvailable || priceExceeded) ? realPlacesCount : 0;
    const latencyMs = Date.now() - start;
    return {
      success: true,
      isAvailable,
      foundPrice,
      priceExceeded,
      foundSection: foundSectionStr,
      placesCount,
      eventName,
      latencyMs,
    };
  };

  try {
    let credentials = await getHUCredentials(eventId, false);
    try {
      return await doFetch(credentials);
    } catch (err) {
      const isSessionError =
        err.response?.statusCode === 419 ||
        err.response?.statusCode === 403 ||
        err.response?.statusCode === 401 ||
        err.message.includes("data-page") ||
        err.message.includes("419") ||
        err.message.includes("403");

      if (isSessionError) {
        console.warn(`[fetchHU] ⚠️ Session error detected (status/message: ${err.response?.statusCode || err.message}). Force refreshing cookies...`);
        // Invalidate cache
        eventCache.delete(eventId);
        credentials = await getHUCredentials(eventId, true);
        console.log(`[fetchHU] 🔄 Retrying fetch with new credentials...`);
        return await doFetch(credentials);
      }
      throw err;
    }
  } catch (err) {
    const latencyMs = Date.now() - start;
    const normalized = normalizeError(err);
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
