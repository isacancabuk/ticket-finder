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
export function detectStep(sortedSeats) {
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
export function hasConsecutiveSeats(sortedSeats, n) {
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
 * @param {boolean} [compoundKeyMatch=false] - Yalnızca tam anahtar / kat öneki (AT): "E3-I" → "E3-I",
 *   "E3" → "E3-*", "I" → "I-*" (Innenraum). Blok harfi katlar arasında tekrar ettiği için katsız
 *   blok eşleşmesi (Strategy 1) kapalı.
 * @param {boolean} [exactSuffixMatch=false] - Strategy 1'de önek yerine tam eşleşme (DK: "10" ≠ "102")
 * @returns {boolean}
 */
function keyMatchesSection(key, targetSection, enablePrefixMatch = false, compoundKeyMatch = false, exactSuffixMatch = false) {
  const target = targetSection.toUpperCase();
  const keyUpper = key.toUpperCase();

  if (compoundKeyMatch) {
    return keyUpper === target || keyUpper.startsWith(target + "-");
  }

  // Strategy 1: Son tireden sonrası ile prefix eşleştirme (her zaman aktif)
  const apiSection = extractSectionFromKey(key).toUpperCase();
  if (apiSection.length > 0 && (exactSuffixMatch ? apiSection === target : apiSection.startsWith(target))) return true;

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
 * @param {boolean} [params.salesClosed=false] - Event sayfası satışın kapalı olduğunu söylüyorsa
 *   (hasEnabledTicketTypes=false) fiyatsız ve offer'sız eşleşmeler bilet sayılmaz.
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
  compoundKeyMatch = false,
  exactSuffixMatch = false,
  salesClosed = false,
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
      compoundKeyMatch,
      exactSuffixMatch,
      salesClosed,
    });

    // Bulunan bölüm etiketi: aranan kod; AT/DK'de gerçek bölüm — kat araması ("E3", "G") da bulunan
    // bölümü gösterir (AT: kat dahil anahtar "E3-I", DK: bölüm kodu "STP")
    const useMatched =
      (compoundKeyMatch || exactSuffixMatch) &&
      Array.isArray(sectionResult.matchedSections) &&
      sectionResult.matchedSections.length > 0;

    if (sectionResult.isAvailable) {
      isAvailable = true;
      if (singleSection && !useMatched) {
        availableSectionsWithPrice.push({
          section: singleSection,
          price: sectionResult.foundPrice,
        });
      } else if (Array.isArray(sectionResult.matchedSections) && sectionResult.matchedSections.length > 0) {
        for (const sec of sectionResult.matchedSections) {
          availableSectionsWithPrice.push({
            section: sec,
            price: sectionResult.foundPrice,
          });
        }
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
      if (singleSection && !useMatched) {
        exceededSectionsWithPrice.push({
          section: singleSection,
          price: sectionResult.foundPrice,
        });
      } else if (Array.isArray(sectionResult.matchedSections) && sectionResult.matchedSections.length > 0) {
        for (const sec of sectionResult.matchedSections) {
          exceededSectionsWithPrice.push({
            section: sec,
            price: sectionResult.foundPrice,
          });
        }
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
    foundSections = [...new Set(
      availableSectionsWithPrice
        .filter((e) => e.price === lowestAvailablePrice)
        .map((e) => e.section)
    )];
  } else if (lowestPriceExceededPrice != null) {
    foundPrice = lowestPriceExceededPrice;
    priceExceeded = true;
    // Sadece en ucuz fiyata sahip exceeded section'ları göster
    foundSections = [...new Set(
      exceededSectionsWithPrice
        .filter((e) => e.price === lowestPriceExceededPrice)
        .map((e) => e.section)
    )];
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
function evaluateSingleSection({ data, offersMap, priceMap, section, minSeats, maxPrice, enablePrefixMatch = false, compoundKeyMatch = false, exactSuffixMatch = false, salesClosed = false }) {
  const isBroadMode = !section;

  // ── Ayrıştırılmış fiyat ve bölüm takip state'leri ────────────────────────
  let bestAvailablePrice = null;      // maxPrice altında en ucuz fiyat
  let hasAvailableNullPrice = false;   // Fiyatı olmayan ama uygun offer var mı?
  let bestPriceExceededPrice = null;   // maxPrice'ı aşan en ucuz fiyat
  let hasAnyOfferlessMatch = false;    // offerIds boş olan group eşleşmesi var mı?

  const availableSectionsByPrice = new Map(); // price -> Set<sectionName>
  const priceExceededSectionsByPrice = new Map(); // price -> Set<sectionName>
  const nullPriceAvailableSections = new Set();
  const offerlessAvailableSections = new Set();

  // ── Cross-group koltuk birleştirmesi ────────────────────────────
  const eligibleCrossGroupRows = new Set();
  if (minSeats > 1) {
    // Tüm group'lardan koltukları section+row bazında topla
    const aggregatedSeats = new Map(); // "sectionKey:rowId" → Set<seatNumber>
    for (const g of data.groups) {
      const places = g.places || {};
      const matchingKeys = isBroadMode
        ? Object.keys(places)
        : Object.keys(places).filter((k) => keyMatchesSection(k, section, enablePrefixMatch, compoundKeyMatch, exactSuffixMatch));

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
      : Object.keys(places).filter((k) => keyMatchesSection(k, section, enablePrefixMatch, compoundKeyMatch, exactSuffixMatch));
    if (matchingKeys.length === 0) continue;

    // Check if this group's section has enough seats
    // İki yolla geçebilir: per-group VEYA cross-group
    let sectionHasEnoughSeats = false;
    let passedViaCrossGroup = false;
    const qualifyingSectionKeys = [];

    for (const sectionKey of matchingKeys) {
      const rows = places[sectionKey];
      if (!rows) continue;

      let keyQualified = false;
      if (minSeats <= 1) {
        const hasAnySeat = Object.values(rows).some(
          (seatsArr) => Array.isArray(seatsArr) && seatsArr.length > 0,
        );
        if (hasAnySeat) {
          keyQualified = true;
          sectionHasEnoughSeats = true;
        }
      } else {
        for (const rowId of Object.keys(rows)) {
          const seats = (rows[rowId] || [])
            .map(Number)
            .filter((n) => !isNaN(n))
            .sort((a, b) => a - b);

          // Per-group kontrol (standart biletler için)
          if (hasConsecutiveSeats(seats, minSeats)) {
            keyQualified = true;
            sectionHasEnoughSeats = true;
            break;
          }

          // Cross-group kontrol (resale biletler için)
          const compositeKey = `${sectionKey}:${rowId}`;
          if (eligibleCrossGroupRows.has(compositeKey)) {
            keyQualified = true;
            sectionHasEnoughSeats = true;
            passedViaCrossGroup = true;
            break;
          }
        }
      }
      if (keyQualified) {
        qualifyingSectionKeys.push(sectionKey);
      }
    }
    if (!sectionHasEnoughSeats) continue;

    const groupSectionNames = qualifyingSectionKeys
      .map((k) => (compoundKeyMatch ? k : extractSectionFromKey(k)))
      .filter(Boolean);

    // Stage 2 & 3: offer-based matching
    if (offerIds.length > 0) {
      for (const offerId of offerIds) {
        const offer = offersMap[offerId];
        if (!offer) continue;

        // Quantities kontrolü — resale cross-group bypass
        if (offer.quantities && offer.quantities.length > 0) {
          const seatsMatch = offer.quantities.some((q) => q >= minSeats);
          if (!seatsMatch) {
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
        // Satış kapalıysa fiyatsız offer satın alınabilir bilet değildir
        if (offerPrice == null) {
          if (salesClosed) continue;
          hasAvailableNullPrice = true;
          groupSectionNames.forEach((s) => nullPriceAvailableSections.add(s));
          continue;
        }

        // ── Fiyat varsa → maxPrice karşılaştırması ────────────────
        if (!maxPrice || offerPrice <= maxPrice) {
          // maxPrice altında veya sınırsız → available
          if (bestAvailablePrice === null || offerPrice < bestAvailablePrice) {
            bestAvailablePrice = offerPrice;
          }
          if (!availableSectionsByPrice.has(offerPrice)) {
            availableSectionsByPrice.set(offerPrice, new Set());
          }
          groupSectionNames.forEach((s) => availableSectionsByPrice.get(offerPrice).add(s));
        } else {
          // maxPrice aşıldı
          if (bestPriceExceededPrice === null || offerPrice < bestPriceExceededPrice) {
            bestPriceExceededPrice = offerPrice;
          }
          if (!priceExceededSectionsByPrice.has(offerPrice)) {
            priceExceededSectionsByPrice.set(offerPrice, new Set());
          }
          groupSectionNames.forEach((s) => priceExceededSectionsByPrice.get(offerPrice).add(s));
        }
      }
    } else {
      // offerIds boş → section var ama offer bilgisi yok (satış kapalıysa bilet sayılmaz)
      if (!salesClosed) {
        hasAnyOfferlessMatch = true;
        groupSectionNames.forEach((s) => offerlessAvailableSections.add(s));
      }
    }
  }

  // ── Floor / General-Admission fallback ─────────────────────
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
        : Object.keys(sections).filter((k) => keyMatchesSection(k, section, enablePrefixMatch, compoundKeyMatch, exactSuffixMatch));
      if (matchingKeys.length === 0) continue;

      const gaSectionNames = matchingKeys
        .map((k) => (compoundKeyMatch ? k : extractSectionFromKey(k)))
        .filter(Boolean);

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
            if (salesClosed) continue;
            hasAvailableNullPrice = true;
            gaSectionNames.forEach((s) => nullPriceAvailableSections.add(s));
            continue;
          }

          if (!maxPrice || offerPrice <= maxPrice) {
            if (bestAvailablePrice === null || offerPrice < bestAvailablePrice) {
              bestAvailablePrice = offerPrice;
            }
            if (!availableSectionsByPrice.has(offerPrice)) {
              availableSectionsByPrice.set(offerPrice, new Set());
            }
            gaSectionNames.forEach((s) => availableSectionsByPrice.get(offerPrice).add(s));
          } else {
            if (bestPriceExceededPrice === null || offerPrice < bestPriceExceededPrice) {
              bestPriceExceededPrice = offerPrice;
            }
            if (!priceExceededSectionsByPrice.has(offerPrice)) {
              priceExceededSectionsByPrice.set(offerPrice, new Set());
            }
            gaSectionNames.forEach((s) => priceExceededSectionsByPrice.get(offerPrice).add(s));
          }
        }
      } else if (!salesClosed) {
        hasAnyOfferlessMatch = true;
        gaSectionNames.forEach((s) => offerlessAvailableSections.add(s));
      }
    }
  }

  // ── Sonuç çözümleme ────────────────────────────────────────────
  let isAvailable = false;
  let foundPrice = null;
  let priceExceeded = false;
  let matchedSections = [];

  if (bestAvailablePrice !== null) {
    isAvailable = true;
    foundPrice = bestAvailablePrice;
    matchedSections = Array.from(availableSectionsByPrice.get(bestAvailablePrice) || []);
  } else if (hasAvailableNullPrice) {
    isAvailable = true;
    foundPrice = -1;
    matchedSections = Array.from(nullPriceAvailableSections);
  } else if (bestPriceExceededPrice !== null) {
    priceExceeded = true;
    foundPrice = bestPriceExceededPrice;
    matchedSections = Array.from(priceExceededSectionsByPrice.get(bestPriceExceededPrice) || []);
  } else if (hasAnyOfferlessMatch) {
    isAvailable = true;
    matchedSections = Array.from(offerlessAvailableSections);
  }

  return { isAvailable, foundPrice, priceExceeded, matchedSections };
}
