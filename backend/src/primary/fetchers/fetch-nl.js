import axios from "axios";
import { normalizeError } from "../utils/normalizeError.js";
import { getPriceMap } from "../services/priceMapFetcher.js";
import { getTmCookie } from "../utils/tmCookieStore.js";

if (!getTmCookie("NL")) {
  console.warn(
    "[fetch-nl] WARNING: TM_NL_COOKIE is not set in .env — NL requests will fail."
  );
}

const headersNL = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.ticketmaster.nl/",
  Origin: "https://www.ticketmaster.nl",
  get Cookie() {
    return getTmCookie("NL");
  },
};

/**
 * Detects the dominant step (gap) between adjacent seats.
 * step=1: 1,2,3,4  |  step=2: 2,4,6,8 or 1,3,5,7
 */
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

/**
 * Checks if a sorted array of seat numbers contains at least `n` adjacent seats.
 * Step-aware: auto-detects step=1 or step=2 numbering patterns.
 */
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

export async function fetchNL({ eventId, section, minSeats = 1, maxPrice }) {
  const url = `https://availability.ticketmaster.nl/api/v2/TM_NL/availability/${eventId}?subChannelId=1`;

  const start = Date.now();

  try {
    const res = await axios.get(url, {
      headers: headersNL,
      timeout: 10000,
    });

    const latencyMs = Date.now() - start;
    const data = res.data;

    // ── Response shape validation ──────────────────────────────
    if (!data || typeof data !== "object" || !Array.isArray(data.groups)) {
      const bodySnippet =
        typeof data === "string"
          ? data.slice(0, 500)
          : JSON.stringify(data).slice(0, 500);

      return {
        success: false,
        errorMessage: "PARSING_ERROR: response missing expected structure",
        errorCategory: "PARSING_ERROR",
        httpStatus: res.status,
        responseBody: bodySnippet,
        retryable: false,
        latencyMs,
      };
    }

    // Calculate absolute total available tickets (unfiltered by section/minSeats)
    let placesCount = 0;
    if (data.groups && data.groups.length > 0) {
      const uniqueSeats = new Set();
      for (const g of data.groups) {
        const places = g.places || {};
        for (const sectionKey of Object.keys(places)) {
          const rows = places[sectionKey] || {};
          for (const rowId of Object.keys(rows)) {
            const seats = rows[rowId] || [];
            for (const seat of seats) {
              uniqueSeats.add(`${sectionKey}_${rowId}_${seat}`);
            }
          }
        }
      }
      placesCount = uniqueSeats.size;
    }

    // ── Build offers lookup map ────────────────────────────────
    const offersMap = {};
    if (Array.isArray(data.offers)) {
      for (const offer of data.offers) {
        if (offer.id && !offersMap[offer.id]) {
          offersMap[offer.id] = offer;
        }
      }
    }

    // Fetch the price map (Next.js __NEXT_DATA__ fallback for standard ticket pricing)
    const priceMap = await getPriceMap(eventId, "nl", getTmCookie("NL"));

    // ── Three-stage matching: section → seats → price ─────────
    let isAvailable = false;
    let foundPrice = null;
    let priceExceeded = false;

    // Broad mode: when section is null, match ANY section (broad availability check)
    const isBroadMode = !section;

    // Track the cheapest matching price across all groups
    let cheapestMatchingPrice = null;

    for (const g of data.groups) {
      const places = g.places || {};
      const offerIds = g.offerIds || [];

      // Stage 1: Section match — find section keys ending with `-${section}` (or all keys in broad mode)
      const matchingKeys = isBroadMode
        ? Object.keys(places)
        : Object.keys(places).filter((k) => k.endsWith(`-${section}`));
      if (matchingKeys.length === 0) continue;

      // Check if this group's section has enough seats
      let sectionHasEnoughSeats = false;
      for (const sectionKey of matchingKeys) {
        const rows = places[sectionKey];
        if (!rows) continue;

        if (minSeats <= 1) {
          const hasAnySeat = Object.values(rows).some(
            (seatsArr) => Array.isArray(seatsArr) && seatsArr.length > 0
          );
          if (hasAnySeat) {
            sectionHasEnoughSeats = true;
            break;
          }
        } else {
          for (const rowId of Object.keys(rows)) {
            const seats = (rows[rowId] || [])
              .map(Number)
              .filter((n) => !isNaN(n))
              .sort((a, b) => a - b);

            if (hasConsecutiveSeats(seats, minSeats)) {
              sectionHasEnoughSeats = true;
              break;
            }
          }
        }
        if (sectionHasEnoughSeats) break;
      }
      if (!sectionHasEnoughSeats) continue;

      // Stage 2 & 3: Try offer-based matching first (has price info)
      if (offerIds.length > 0) {
        for (const offerId of offerIds) {
          const offer = offersMap[offerId];
          if (!offer) continue;

          // Stage 2: Seat count check via quantities (for resale/specific offers)
          if (offer.quantities && offer.quantities.length > 0) {
            const seatsMatch = offer.quantities.some((q) => q >= minSeats);
            if (!seatsMatch) continue;
          }

          // We have section + seats — now check price
          let offerPrice = null;
          if (offer.price && offer.price.total != null) {
            offerPrice = offer.price.total;
          } else if (priceMap && offer.priceType && offer.priceLevel) {
            if (priceMap[offer.priceType] && priceMap[offer.priceType][offer.priceLevel] != null) {
              offerPrice = priceMap[offer.priceType][offer.priceLevel];
            }
          }

          if (offerPrice == null) {
            isAvailable = true;
            if (cheapestMatchingPrice === null) {
              cheapestMatchingPrice = -1;
            }
            continue;
          }

          // Track cheapest price that matches section + seats
          if (cheapestMatchingPrice === null || cheapestMatchingPrice === -1 || offerPrice < cheapestMatchingPrice) {
            cheapestMatchingPrice = offerPrice;
          }

          // Stage 3: Price check
          if (!maxPrice || offerPrice <= maxPrice) {
            isAvailable = true;
            // Keep looking for even cheaper, but we already have a match
          }
        }
      } else {
        // Fallback: groups without offerIds — we already validated seats above
        isAvailable = true;
      }
    }

    // ── Floor / General-Admission fallback ─────────────────────
    // Only runs if the places-based loop above found nothing.
    // Checks groups[].sections (object with keys like "I-STR")
    // using the same suffix-based matching philosophy.
    // minSeats is effectively 1 for floor/GA sections.
    // Uses "first matching group" heuristic for offerIds.
    if (!isAvailable && cheapestMatchingPrice === null) {
      for (const g of data.groups) {
        const sections = g.sections || {};
        const offerIds = g.offerIds || [];

        // Same suffix-based matching: key ends with `-${section}` (or all keys in broad mode)
        const matchingKeys = isBroadMode
          ? Object.keys(sections)
          : Object.keys(sections).filter((k) =>
              k.endsWith(`-${section}`)
            );
        if (matchingKeys.length === 0) continue;



        // Evaluate prices via this group's offerIds
        if (offerIds.length > 0) {
          for (const offerId of offerIds) {
            const offer = offersMap[offerId];
            if (!offer) continue;



            let offerPrice = null;
            if (offer.price && offer.price.total != null) {
              offerPrice = offer.price.total;
            } else if (priceMap && offer.priceType && offer.priceLevel) {
              if (priceMap[offer.priceType] && priceMap[offer.priceType][offer.priceLevel] != null) {
                offerPrice = priceMap[offer.priceType][offer.priceLevel];
              }
            }

            if (offerPrice == null) {
              isAvailable = true;
              if (cheapestMatchingPrice === null) {
                cheapestMatchingPrice = -1;
              }
              continue;
            }

            // Track cheapest price that matches section + seats
            if (cheapestMatchingPrice === null || cheapestMatchingPrice === -1 || offerPrice < cheapestMatchingPrice) {
              cheapestMatchingPrice = offerPrice;
            }

            // Price check
            if (!maxPrice || offerPrice <= maxPrice) {
              isAvailable = true;
            }
          }
        } else {
          // Floor group without offerIds — mark as available without price info
          isAvailable = true;
        }

      }
    }

    // Determine final price result
    if (cheapestMatchingPrice !== null) {
      foundPrice = cheapestMatchingPrice;
      if (!isAvailable) {
        // Section + seats matched but all prices exceeded maxPrice
        priceExceeded = true;
      }
    }

    return {
      success: true,
      isAvailable,
      foundPrice,
      priceExceeded,
      placesCount,
      eventName: data?.event?.name,
      latencyMs,
    };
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
