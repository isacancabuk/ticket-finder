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
 * Detects the dominant step (gap) between adjacent seats.
 * Some venues number seats 1,2,3,4 (step=1) while others use
 * 2,4,6,8 or 1,3,5,7 (step=2, same parity).
 *
 * @param {number[]} sortedSeats - Numerically sorted seat numbers
 * @returns {number} 1 or 2
 */
function detectStep(sortedSeats) {
  if (sortedSeats.length < 2) return 1;

  let count1 = 0;
  let count2 = 0;
  for (let i = 1; i < sortedSeats.length; i++) {
    const gap = sortedSeats[i] - sortedSeats[i - 1];
    if (gap === 1) count1++;
    else if (gap === 2) count2++;
  }

  return count2 > count1 ? 2 : 1;
}

/**
 * Checks if a sorted array of seat numbers contains at least `n` adjacent seats.
 *
 * Step-aware: Otomatik olarak koltuk numaralama pattern'ini algılar.
 *   step=1: 14,15,16,17 (klasik ardışık)
 *   step=2: 46,48,50,52 (çift/tek numaralama — ES Estadio La Cartuja vb.)
 *
 * @param {number[]} sortedSeats - Numerically sorted seat numbers
 * @param {number} n - Minimum adjacent seats required
 * @returns {boolean}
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
      // ── Numbered seats (places) ────────────────────────────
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

      // ── General Admission sections (sections.placeCount) ───
      // GA biletlerde koltuk numarası yoktur, sadece placeCount verilir.
      // Örn: ES → { "-P": { placeCount: 270 }, "-GD": { placeCount: 172 } }
      const sections = g.sections || {};
      for (const secKey of Object.keys(sections)) {
        const sec = sections[secKey];
        if (sec && typeof sec === "object" && sec.placeCount != null) {
          placesCount += sec.placeCount;
        }
      }
    }
    placesCount += uniqueSeats.size;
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
 * Prefix-aware section key eşleştirmesi (iki strateji).
 *
 * Strategy 1 (her zaman aktif):
 *   Son tireden sonraki kısmı çıkar, target ile prefix eşleştir.
 *   DE pattern: key="U-151", target="151" → extracted="151" → match ✅
 *   CH pattern: key="E1-J1", target="J1"  → extracted="J1"  → match ✅
 *   CH pattern: key="E1-J1", target="E1"  → extracted="J1"  → match ❌ (doğru!)
 *
 * Strategy 2 (sadece enablePrefixMatch=true iken, BE için):
 *   Tam key'in target ile tire sınırında eşleşip eşleşmediğine bak.
 *   BE pattern: key="TR-103", target="TR"     → "TR-103".startsWith("TR-") → match ✅
 *   BE pattern: key="TR-103", target="TR-103" → exact match → ✅
 *   BE pattern: key="P-",     target="P"      → "P-".startsWith("P-") → match ✅
 *
 *   Bu strateji CH gibi domain'lerde devre dışıdır çünkü level/section
 *   kodları çakışabilir (E1 hem Sitzplatz level'ı hem Sektor E1 section'ı).
 *
 * @param {string} key - API'den gelen section key (Örn: "12345-N1", "TR-103", "P-")
 * @param {string} targetSection - Kullanıcının girdiği section (Örn: "N", "TR", "P")
 * @param {boolean} [enablePrefixMatch=false] - Strategy 2'yi aktifleştir (BE için)
 * @returns {boolean}
 */
function keyMatchesSection(key, targetSection, enablePrefixMatch = false) {
  const target = targetSection.toUpperCase();
  const keyUpper = key.toUpperCase();

  // Strategy 1: Son tireden sonrası ile prefix eşleştirme (her zaman aktif)
  const apiSection = extractSectionFromKey(key).toUpperCase();
  if (apiSection.length > 0 && apiSection.startsWith(target)) return true;

  // Strategy 2: Tam key ile tire-sınırlı prefix eşleştirme
  // Sadece enablePrefixMatch=true iken aktif (BE domain'i için).
  // Level/section kod çakışması olan domain'lerde (CH) devre dışı.
  if (enablePrefixMatch) {
    if (keyUpper === target || keyUpper.startsWith(target + "-")) return true;
  }

  return false;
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
  enablePrefixMatch = false,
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
      enablePrefixMatch,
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
function evaluateSingleSection({ data, offersMap, priceMap, section, minSeats, maxPrice, enablePrefixMatch = false }) {
  const isBroadMode = !section;

  // ── Ayrıştırılmış fiyat takip state'leri ────────────────────────
  // Fiyatlı ve fiyatsız offer'ların karışmasını önler
  let bestAvailablePrice = null;      // maxPrice altında en ucuz fiyat
  let hasAvailableNullPrice = false;   // Fiyatı olmayan ama uygun offer var mı?
  let bestPriceExceededPrice = null;   // maxPrice'ı aşan en ucuz fiyat
  let hasAnyOfferlessMatch = false;    // offerIds boş olan group eşleşmesi var mı?

  // ── Cross-group koltuk birleştirmesi ────────────────────────────
  // Resale biletler farklı group'larda tek tek gelir ama aynı row'da
  // yan yana olabilirler. minSeats>1 kontrolü tek group içinde başarısız
  // olsa bile, cross-group birleştirmede ardışık koltuklar bulunabilir.
  //
  // Yapı: eligibleCrossGroupRows = Set<"sectionKey:rowId">
  // Sadece minSeats>1 iken hesaplanır (minSeats=1 için gereksiz).
  const eligibleCrossGroupRows = new Set();
  if (minSeats > 1) {
    // Tüm group'lardan koltukları section+row bazında topla
    const aggregatedSeats = new Map(); // "sectionKey:rowId" → Set<seatNumber>
    for (const g of data.groups) {
      const places = g.places || {};
      const matchingKeys = isBroadMode
        ? Object.keys(places)
        : Object.keys(places).filter((k) => keyMatchesSection(k, section, enablePrefixMatch));

      for (const sectionKey of matchingKeys) {
        const rows = places[sectionKey];
        if (!rows) continue;
        for (const rowId of Object.keys(rows)) {
          const compositeKey = `${sectionKey}:${rowId}`;
          if (!aggregatedSeats.has(compositeKey)) {
            aggregatedSeats.set(compositeKey, new Set());
          }
          const seatSet = aggregatedSeats.get(compositeKey);
          for (const seat of (rows[rowId] || [])) {
            const num = Number(seat);
            if (!isNaN(num)) seatSet.add(num);
          }
        }
      }
    }

    // Birleştirilmiş koltuklar üzerinden ardışık koltuk kontrolü
    for (const [compositeKey, seatSet] of aggregatedSeats) {
      const sortedSeats = [...seatSet].sort((a, b) => a - b);
      if (hasConsecutiveSeats(sortedSeats, minSeats)) {
        eligibleCrossGroupRows.add(compositeKey);
      }
    }
  }

  // ── Three-stage matching: section → seats → price ─────────
  for (const g of data.groups) {
    const places = g.places || {};
    const offerIds = g.offerIds || [];

    // Stage 1: Section match — prefix-aware eşleştirme
    const matchingKeys = isBroadMode
      ? Object.keys(places)
      : Object.keys(places).filter((k) => keyMatchesSection(k, section, enablePrefixMatch));
    if (matchingKeys.length === 0) continue;

    // Check if this group's section has enough seats
    // İki yolla geçebilir: per-group VEYA cross-group
    let sectionHasEnoughSeats = false;
    let passedViaCrossGroup = false;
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

          // Per-group kontrol (standart biletler için)
          if (hasConsecutiveSeats(seats, minSeats)) {
            sectionHasEnoughSeats = true;
            break;
          }

          // Cross-group kontrol (resale biletler için)
          // Bu group tek koltukluk olsa bile, cross-group'ta o row
          // yeterli ardışık koltuğa sahipse geçebilir.
          const compositeKey = `${sectionKey}:${rowId}`;
          if (eligibleCrossGroupRows.has(compositeKey)) {
            sectionHasEnoughSeats = true;
            passedViaCrossGroup = true;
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

        // Quantities kontrolü — resale cross-group bypass
        if (offer.quantities && offer.quantities.length > 0) {
          const seatsMatch = offer.quantities.some((q) => q >= minSeats);
          if (!seatsMatch) {
            // Cross-group ile geçtiyse quantities kısıtlamasını atla
            // (resale biletler tek tek satılır ama aynı row'daki
            // farklı group'lardan yan yana koltuklar oluşturabilir)
            if (!passedViaCrossGroup) continue;
          }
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
        : Object.keys(sections).filter((k) => keyMatchesSection(k, section, enablePrefixMatch));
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
