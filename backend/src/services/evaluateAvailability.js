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
 * API key'inden section code'unu çıkarır.
 * Key formatı genellikle "PREFIX-SECTIONCODE" şeklindedir.
 * Son tire'den sonraki kısım section code olarak döndürülür.
 *
 * @param {string} key - API'den gelen section key (Örn: "12345-N1")
 * @returns {string} - Section code (Örn: "N1")
 */
function extractSectionFromKey(key) {
  const idx = key.lastIndexOf("-");
  return idx >= 0 ? key.substring(idx + 1) : key;
}

/**
 * Prefix-aware section key eşleştirmesi.
 * Kullanıcının girdiği kısa section adı, API key'indeki section code'unun
 * prefix'i olarak eşleşir.
 *
 * Örnekler:
 *   - target="N" → key="12345-N1" (section "N1") → eşleşir (N1 starts with N)
 *   - target="N3" → key="12345-N3" → eşleşir (tam eşleşme)
 *   - target="N3" → key="12345-N1" → eşleşMEZ
 *
 * @param {string} key - API'den gelen section key (Örn: "12345-N1")
 * @param {string} targetSection - Kullanıcının girdiği section (Örn: "N")
 * @returns {boolean}
 */
function keyMatchesSection(key, targetSection) {
  const apiSection = extractSectionFromKey(key).toUpperCase();
  const target = targetSection.toUpperCase();
  return apiSection.startsWith(target);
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
  domain,
}) {
  let isAvailable = false;
  let priceExceeded = false;

  // Broad mode: when section is null, match ANY section
  const isBroadMode = !section;

  // ── Tüm EU domain'leri için sadece virgülle böl ─────────────────
  // Section isimleri boşluk içerebilir (Örn: "Stehplatz Links")
  // Bu yüzden boşluk ayırıcı olarak kullanılMAMALI.
  const splitRegex = /,+/;
  const sectionsToCheck = isBroadMode
    ? [null]
    : section
        .split(splitRegex)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);

  // Track prices separately to avoid mixing available vs price-exceeded results
  let lowestAvailablePrice = null;
  let lowestPriceExceededPrice = null;

  // ── Section'ları fiyatlarıyla birlikte topla ────────────────────
  // Sonunda sadece en ucuz fiyata sahip section'lar foundSections'a eklenir
  const availableSectionsWithPrice = [];  // [{ section, price }]
  const exceededSectionsWithPrice = [];   // [{ section, price }]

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
        availableSectionsWithPrice.push({
          section: singleSection,
          price: sectionResult.foundPrice,
        });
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
        exceededSectionsWithPrice.push({
          section: singleSection,
          price: sectionResult.foundPrice,
        });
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
  let foundSections = [];

  if (lowestAvailablePrice != null) {
    foundPrice = lowestAvailablePrice;
    priceExceeded = false;
    // Sadece en ucuz fiyata sahip available section'ları göster
    foundSections = availableSectionsWithPrice
      .filter((e) => e.price === lowestAvailablePrice)
      .map((e) => e.section);
  } else if (lowestPriceExceededPrice != null) {
    foundPrice = lowestPriceExceededPrice;
    priceExceeded = true;
    // Sadece en ucuz fiyata sahip exceeded section'ları göster
    foundSections = exceededSectionsWithPrice
      .filter((e) => e.price === lowestPriceExceededPrice)
      .map((e) => e.section);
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
 * Pricing bug fix:
 *   Fiyatlı ve fiyatsız offer'lar artık ayrı ayrı izlenir.
 *   - bestAvailablePrice: maxPrice altında en ucuz fiyat
 *   - hasAvailableNullPrice: fiyatı olmayan ama uygun offer var mı?
 *   - bestPriceExceededPrice: maxPrice'ı aşan en ucuz fiyat
 *
 *   Sonuç çözümleme sırası:
 *   1. bestAvailablePrice varsa → isAvailable=true, foundPrice=bestAvailablePrice
 *   2. hasAvailableNullPrice varsa → isAvailable=true, foundPrice=-1
 *   3. bestPriceExceededPrice varsa → priceExceeded=true, foundPrice=bestPriceExceededPrice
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
  const isBroadMode = !section;

  // ── Ayrıştırılmış fiyat takip state'leri ────────────────────────
  // Fiyatlı ve fiyatsız offer'ların karışmasını önler
  let bestAvailablePrice = null;      // maxPrice altında en ucuz fiyat
  let hasAvailableNullPrice = false;   // Fiyatı olmayan ama uygun offer var mı?
  let bestPriceExceededPrice = null;   // maxPrice'ı aşan en ucuz fiyat
  let hasAnyOfferlessMatch = false;    // offerIds boş olan group eşleşmesi var mı?

  // ── Three-stage matching: section → seats → price ─────────
  for (const g of data.groups) {
    const places = g.places || {};
    const offerIds = g.offerIds || [];

    // Stage 1: Section match — prefix-aware eşleştirme
    const matchingKeys = isBroadMode
      ? Object.keys(places)
      : Object.keys(places).filter((k) => keyMatchesSection(k, section));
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

        // ── Fiyat yoksa (null) ────────────────────────────────────
        if (offerPrice == null) {
          hasAvailableNullPrice = true;
          continue;
        }

        // ── Fiyat varsa → maxPrice karşılaştırması ────────────────
        if (!maxPrice || offerPrice <= maxPrice) {
          // maxPrice altında veya sınırsız → available
          if (bestAvailablePrice === null || offerPrice < bestAvailablePrice) {
            bestAvailablePrice = offerPrice;
          }
        } else {
          // maxPrice aşıldı
          if (bestPriceExceededPrice === null || offerPrice < bestPriceExceededPrice) {
            bestPriceExceededPrice = offerPrice;
          }
        }
      }
    } else {
      // offerIds boş → section var ama offer bilgisi yok
      hasAnyOfferlessMatch = true;
    }
  }

  // ── Floor / General-Admission fallback ─────────────────────
  // Sadece places tabanlı eşleşme hiç sonuç vermediyse sections tabanlı fallback
  if (
    bestAvailablePrice === null &&
    !hasAvailableNullPrice &&
    bestPriceExceededPrice === null &&
    !hasAnyOfferlessMatch
  ) {
    for (const g of data.groups) {
      const sections = g.sections || {};
      const offerIds = g.offerIds || [];

      // Prefix-aware eşleştirme — floor/GA section'ları
      const matchingKeys = isBroadMode
        ? Object.keys(sections)
        : Object.keys(sections).filter((k) => keyMatchesSection(k, section));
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
            hasAvailableNullPrice = true;
            continue;
          }

          if (!maxPrice || offerPrice <= maxPrice) {
            if (bestAvailablePrice === null || offerPrice < bestAvailablePrice) {
              bestAvailablePrice = offerPrice;
            }
          } else {
            if (bestPriceExceededPrice === null || offerPrice < bestPriceExceededPrice) {
              bestPriceExceededPrice = offerPrice;
            }
          }
        }
      } else {
        hasAnyOfferlessMatch = true;
      }
    }
  }

  // ── Sonuç çözümleme ────────────────────────────────────────────
  // Öncelik sırası:
  //   1. Fiyatlı ve uygun offer → isAvailable=true, foundPrice=bestAvailablePrice
  //   2. Fiyatsız ama uygun offer → isAvailable=true, foundPrice=-1
  //   3. Fiyatı aşan offer → priceExceeded=true, foundPrice=bestPriceExceededPrice
  //   4. Offer'sız section eşleşmesi → isAvailable=true, foundPrice=null
  let isAvailable = false;
  let foundPrice = null;
  let priceExceeded = false;

  if (bestAvailablePrice !== null) {
    isAvailable = true;
    foundPrice = bestAvailablePrice;
  } else if (hasAvailableNullPrice) {
    isAvailable = true;
    foundPrice = -1;
  } else if (bestPriceExceededPrice !== null) {
    priceExceeded = true;
    foundPrice = bestPriceExceededPrice;
  } else if (hasAnyOfferlessMatch) {
    isAvailable = true;
  }

  return { isAvailable, foundPrice, priceExceeded };
}
