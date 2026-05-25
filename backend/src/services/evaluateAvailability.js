/**
 * Evaluates a pre-fetched Ticketmaster availability API response against
 * query criteria (section, minSeats, maxPrice).
 *
 * This module extracts the evaluation logic from the European fetchers
 * (DE, ES, NL, PL, BE, SE, CH) so it can be reused for grouped execution
 * without re-fetching the API.
 *
 * @module evaluateAvailability
 */

/**
 * Checks if a sorted array of seat numbers contains at least `n` consecutive values.
 * e.g. [14, 15, 16, 17, 18] with n=3 → true (14,15,16)
 */
function hasConsecutiveSeats(sortedSeats, n) {
  if (sortedSeats.length < n) return false;

  let run = 1;
  for (let i = 1; i < sortedSeats.length; i++) {
    if (sortedSeats[i] === sortedSeats[i - 1] + 1) {
      run++;
      if (run >= n) return true;
    } else {
      run = 1;
    }
  }
  return false;
}

/**
 * Calculates the total unique seat count (placesCount) from the API response data.
 *
 * @param {object} data - Raw API response with `groups` array
 * @returns {number} Total unique seats
 */
export function calculatePlacesCount(data) {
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
  return placesCount;
}

/**
 * Builds an offers lookup map from the API response.
 *
 * @param {object} data - Raw API response with `offers` array
 * @returns {object} Map of offerId -> offer object
 */
export function buildOffersMap(data) {
  const offersMap = {};
  if (Array.isArray(data.offers)) {
    for (const offer of data.offers) {
      if (offer.id && !offersMap[offer.id]) {
        offersMap[offer.id] = offer;
      }
    }
  }
  return offersMap;
}

/**
 * Evaluates a pre-fetched API response against specific query criteria.
 *
 * @param {object} params
 * @param {object} params.data - Raw API response (with groups, offers, event)
 * @param {object} params.offersMap - Pre-built offers lookup map
 * @param {object|null} params.priceMap - Price map from priceMapFetcher (can be null)
 * @param {string|null} params.section - Target section (null = broad availability mode)
 * @param {number} params.minSeats - Minimum seats required (default 1)
 * @param {number|null} params.maxPrice - Max price in cents (null = no limit)
 * @param {number} params.placesCount - Pre-calculated total seat count
 * @returns {{ isAvailable: boolean, foundPrice: number|null, priceExceeded: boolean, foundSections: string[], placesCount: number }}
 */
export function evaluateAvailability({
  data,
  offersMap,
  priceMap,
  section,
  minSeats = 1,
  maxPrice,
  placesCount,
}) {
  let isAvailable = false;
  let priceExceeded = false;
  const foundSections = [];

  // Broad mode: when section is null, match ANY section
  const isBroadMode = !section;

  // For multi-section queries (e.g. "101 102 103"), we need to check each section
  // against the single API response
  const sectionsToCheck = isBroadMode
    ? [null]
    : section
        .split(/[\s,]+/)
        .filter((s) => s.length > 0);

  // Track prices separately to avoid mixing available vs price-exceeded results
  let lowestAvailablePrice = null;
  let lowestPriceExceededPrice = null;

  for (const singleSection of sectionsToCheck) {
    const sectionResult = evaluateSingleSection({
      data,
      offersMap,
      priceMap,
      section: singleSection,
      minSeats,
      maxPrice,
    });

    if (sectionResult.isAvailable) {
      isAvailable = true;
      if (singleSection) {
        foundSections.push(singleSection);
      }
      if (sectionResult.foundPrice != null) {
        if (
          lowestAvailablePrice == null ||
          sectionResult.foundPrice < lowestAvailablePrice
        ) {
          lowestAvailablePrice = sectionResult.foundPrice;
        }
      }
    } else if (sectionResult.priceExceeded && sectionResult.foundPrice != null) {
      if (singleSection) {
        foundSections.push(singleSection);
      }
      if (
        lowestPriceExceededPrice == null ||
        sectionResult.foundPrice < lowestPriceExceededPrice
      ) {
        lowestPriceExceededPrice = sectionResult.foundPrice;
      }
    }
  }

  // Set final foundPrice: prefer available prices over price-exceeded prices
  let foundPrice = null;
  if (lowestAvailablePrice != null) {
    foundPrice = lowestAvailablePrice;
    priceExceeded = false;
  } else if (lowestPriceExceededPrice != null) {
    foundPrice = lowestPriceExceededPrice;
    priceExceeded = true;
  }

  return {
    isAvailable,
    foundPrice,
    priceExceeded,
    foundSections,
    placesCount,
  };
}

/**
 * Evaluates a single section against the pre-fetched API data.
 * This is the core matching logic extracted from the EU fetchers.
 *
 * @param {object} params
 * @param {object} params.data - Raw API response
 * @param {object} params.offersMap - Offers lookup map
 * @param {object|null} params.priceMap - Price map
 * @param {string|null} params.section - Single section code (null = broad)
 * @param {number} params.minSeats - Minimum seats
 * @param {number|null} params.maxPrice - Max price in cents
 * @returns {{ isAvailable: boolean, foundPrice: number|null, priceExceeded: boolean }}
 */
function evaluateSingleSection({ data, offersMap, priceMap, section, minSeats, maxPrice }) {
  let isAvailable = false;
  let cheapestMatchingPrice = null;
  const isBroadMode = !section;

  // ── Three-stage matching: section → seats → price ─────────
  for (const g of data.groups) {
    const places = g.places || {};
    const offerIds = g.offerIds || [];

    // Stage 1: Section match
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
          (seatsArr) => Array.isArray(seatsArr) && seatsArr.length > 0,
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

    // Stage 2 & 3: offer-based matching
    if (offerIds.length > 0) {
      for (const offerId of offerIds) {
        const offer = offersMap[offerId];
        if (!offer) continue;

        if (offer.quantities && offer.quantities.length > 0) {
          const seatsMatch = offer.quantities.some((q) => q >= minSeats);
          if (!seatsMatch) continue;
        }

        let offerPrice = null;
        if (offer.price && offer.price.total != null) {
          offerPrice = offer.price.total;
        } else if (priceMap && offer.priceType && offer.priceLevel) {
          if (
            priceMap[offer.priceType] &&
            priceMap[offer.priceType][offer.priceLevel] != null
          ) {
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

        if (
          cheapestMatchingPrice === null ||
          cheapestMatchingPrice === -1 ||
          offerPrice < cheapestMatchingPrice
        ) {
          cheapestMatchingPrice = offerPrice;
        }

        if (!maxPrice || offerPrice <= maxPrice) {
          isAvailable = true;
        }
      }
    } else {
      isAvailable = true;
    }
  }

  // ── Floor / General-Admission fallback ─────────────────────
  if (!isAvailable && cheapestMatchingPrice === null) {
    for (const g of data.groups) {
      const sections = g.sections || {};
      const offerIds = g.offerIds || [];

      const matchingKeys = isBroadMode
        ? Object.keys(sections)
        : Object.keys(sections).filter((k) => k.endsWith(`-${section}`));
      if (matchingKeys.length === 0) continue;

      if (offerIds.length > 0) {
        for (const offerId of offerIds) {
          const offer = offersMap[offerId];
          if (!offer) continue;

          let offerPrice = null;
          if (offer.price && offer.price.total != null) {
            offerPrice = offer.price.total;
          } else if (priceMap && offer.priceType && offer.priceLevel) {
            if (
              priceMap[offer.priceType] &&
              priceMap[offer.priceType][offer.priceLevel] != null
            ) {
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

          if (
            cheapestMatchingPrice === null ||
            cheapestMatchingPrice === -1 ||
            offerPrice < cheapestMatchingPrice
          ) {
            cheapestMatchingPrice = offerPrice;
          }

          if (!maxPrice || offerPrice <= maxPrice) {
            isAvailable = true;
          }
        }
      } else {
        isAvailable = true;
      }
    }
  }

  // Determine final price result
  let foundPrice = null;
  let priceExceeded = false;
  if (cheapestMatchingPrice !== null) {
    foundPrice = cheapestMatchingPrice;
    if (!isAvailable) {
      priceExceeded = true;
    }
  }

  return { isAvailable, foundPrice, priceExceeded };
}
