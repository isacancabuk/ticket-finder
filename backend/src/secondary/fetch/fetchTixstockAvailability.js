const TIXSTOCK_FEED_BASE = "https://pf.tixstock.com/v1/tickets/feed";

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
  Accept: "application/json",
  Authorization: "Bearer 192e09f27640f0e79b195e871f",
  Origin: "https://my.tixstock.com",
  Referer: "https://my.tixstock.com/",
};

/**
 * Section & Category matching logic for TixStock listings.
 * Checks both seat_details.section and seat_details.category against target sections.
 *
 * @param {string} itemSection - e.g. "104", "420", "Pista"
 * @param {string} itemCategory - e.g. "Grada baja", "Grada alta", "Pista"
 * @param {string[]|null} targetSections - List of target search terms
 * @returns {boolean}
 */
/**
 * Check if str contains sub as a whole word/segment (not as a substring of a longer word).
 * E.g. "LOWER 2" in "LOWER 24" → false, "LOWER 2" in "LOWER 2" → true
 */
function containsAsSegment(str, sub) {
  if (str === sub) return true;
  const idx = str.indexOf(sub);
  if (idx === -1) return false;
  const before = idx > 0 ? str[idx - 1] : " ";
  const after = idx + sub.length < str.length ? str[idx + sub.length] : " ";
  return !/[A-Z0-9]/i.test(before) && !/[A-Z0-9]/i.test(after);
}

function matchesSectionOrCategory(itemSection, itemCategory, targetSections) {
  if (!targetSections || targetSections.length === 0) return true;

  const secUpper = (itemSection || "").replace(/\s+/g, " ").toUpperCase().trim();
  const catUpper = (itemCategory || "").replace(/\s+/g, " ").toUpperCase().trim();
  const combinedUpper =
    catUpper && secUpper && catUpper !== secUpper ? `${catUpper} ${secUpper}`.trim() : "";
  const combinedReverse =
    catUpper && secUpper && catUpper !== secUpper ? `${secUpper} ${catUpper}`.trim() : "";

  // Helper: Is this string a tier/floor category? (e.g. "PLANTA 6", "TIER 2", "LEVEL 4", "CAT 1")
  const isTierCategory = (str) =>
    /^(PLANTA|TIER|LEVEL|PISO|ETAGE|KAT|GRADA|CAT|CATEGORY)\b/i.test(str);

  for (const target of targetSections) {
    if (!target) continue;

    // Normalize target (collapse internal newlines and extra spaces)
    const normTarget = target.replace(/\s+/g, " ").trim();
    if (!normTarget) continue;

    const isPureNumber = /^\d+$/.test(normTarget);

    // 1. Exact match against section, category, or combined (e.g. "Front Stage" + "A" -> "Front Stage A")
    if (secUpper && secUpper === normTarget) return true;
    if (catUpper && catUpper === normTarget) return true;
    if (combinedUpper && combinedUpper === normTarget) return true;
    if (combinedReverse && combinedReverse === normTarget) return true;

    // 2. Segment match (contains as a whole word)
    // If target is a standalone number (e.g. "6"), do NOT match tier categories like "PLANTA 6"
    if (secUpper) {
      const skipTierSec = isPureNumber && isTierCategory(secUpper);
      if (!skipTierSec && containsAsSegment(secUpper, normTarget)) return true;
    }

    if (catUpper) {
      const skipTierCat = isPureNumber && isTierCategory(catUpper);
      if (!skipTierCat && containsAsSegment(catUpper, normTarget)) return true;
    }

    // Combined segment match (only for non-pure-number targets)
    if (combinedUpper && !isPureNumber) {
      if (containsAsSegment(combinedUpper, normTarget)) return true;
    }

    // 3. Clean "SECTION 104" -> "104"
    const targetClean = normTarget.replace(/^SECTION\s+/, "").trim();
    if (targetClean && targetClean !== normTarget) {
      const isCleanPureNumber = /^\d+$/.test(targetClean);
      if (secUpper) {
        const skipTierSec = isCleanPureNumber && isTierCategory(secUpper);
        if (secUpper === targetClean || (!skipTierSec && containsAsSegment(secUpper, targetClean))) return true;
      }
      if (catUpper) {
        const skipTierCat = isCleanPureNumber && isTierCategory(catUpper);
        if (catUpper === targetClean || (!skipTierCat && containsAsSegment(catUpper, targetClean))) return true;
      }
      if (combinedUpper && !isCleanPureNumber) {
        if (combinedUpper === targetClean || containsAsSegment(combinedUpper, targetClean)) return true;
      }
    }
  }

  return false;
}

/**
 * Determine the smallest purchasable quantity for this listing that is >= minSeats.
 * Follows TixStock's split rules (reverse-engineered from tx-trade bundle):
 * - "No Preferences", "Single Tickets", "Single Seats": buyer can buy any quantity 1..maxQty.
 * - "All Together": buyer is forced to buy all maxQty tickets.
 * - "Avoid Leaving One Ticket": buyer cannot leave exactly 1 ticket behind.
 * - "Sell In Multiples": buyer must buy in multiples of splitQuantity (default: 2).
 *
 * @param {number} availableQty - Total tickets available
 * @param {string} splitType - Seller's split rule
 * @param {number} splitQuantity - Multiplier for "Sell In Multiples"
 * @param {number} minSeats - Target consecutive seats requested
 * @param {number} displayQuantity - Max display quantity if restricted
 * @returns {number|null} effectiveQty - The actual quantity to purchase, or null if cannot fulfill
 */
function getEffectivePurchaseQuantity(
  availableQty,
  splitType,
  splitQuantity,
  minSeats,
  displayQuantity
) {
  let maxQty = availableQty;
  if (displayQuantity && displayQuantity > 0 && displayQuantity < availableQty) {
    maxQty = displayQuantity;
  }
  if (maxQty < minSeats) return null;

  const st = (splitType || "").trim();

  // 1. "All Together": Buyer must buy all available tickets
  if (st === "All Together") {
    return maxQty;
  }

  // 2. "Avoid Leaving One Ticket": Cannot leave exactly 1 ticket
  if (st === "Avoid Leaving One Ticket") {
    // If buying minSeats leaves exactly 1 ticket, buyer cannot buy minSeats
    if (maxQty - minSeats === 1) {
      if (maxQty >= minSeats + 1) {
        return minSeats + 1;
      }
      return null;
    }
    return minSeats;
  }

  // 3. "Sell In Multiples": Must buy in multiples of splitQuantity (default: 2)
  if (st === "Sell In Multiples") {
    const mult = splitQuantity > 0 ? splitQuantity : 2;
    const qty = Math.ceil(minSeats / mult) * mult;
    if (qty <= maxQty) {
      return qty;
    }
    return null;
  }

  // 4. "No Preferences", "Single Tickets", "Single Seats", or default:
  // Can buy any quantity 1..maxQty -> buys exactly minSeats
  return minSeats;
}

/**
 * Extract TixStock event ID from eventUrl or ID string.
 * Supports:
 * - Direct ULIDs (26 chars starting with 01, e.g. 01k..., 01m..., 01j..., 01n...)
 * - URLs: https://tx-trade.com/events/<id> or https://my.tixstock.com/events/<id>
 * - Algolia objectID format: App\Models\Event::<id>
 *
 * @param {string} input 
 * @returns {string|null}
 */
export function extractTixstockEventId(input) {
  if (!input) return null;
  const str = String(input).trim();

  // 1. Path format: /events/<id>
  const urlMatch = str.match(/\/events\/([0-9a-zA-Z]+)/i);
  if (urlMatch) return urlMatch[1];

  // 2. ULID pattern: 26 alphanumeric chars starting with 01
  const ulidMatch = str.match(/\b(01[0-9a-zA-Z]{24})\b/i);
  if (ulidMatch) return ulidMatch[1];

  // 3. Fallback: Any 01[a-z0-9] token of at least 15 chars
  const fallback01 = str.match(/01[a-z0-9]{15,}/i);
  if (fallback01) return fallback01[0];

  // 4. Plain ID without slashes
  if (!str.includes("/") && str.length >= 10) return str;

  return null;
}

/**
 * TixStock feed'inin tek bir sayfası. Secondary ve listing pricing (backend-scheduler.md §6.1)
 * ortak kullanır; ham Response döner. Varsayılanlar Secondary'nin bugünkü isteğiyle aynıdır.
 *
 * @param {string} eventId
 * @param {number} page - 1'den başlar
 * @param {object} [opts]
 * @param {number} [opts.perPage=250] - Sayfa boyutu (TixStock en fazla 500 kabul ediyor)
 * @param {number} [opts.minQuantity=1]
 * @returns {Promise<Response>}
 */
export function fetchTixstockFeedPage(eventId, page, { perPage = 250, minQuantity = 1 } = {}) {
  const url = `${TIXSTOCK_FEED_BASE}?event_id=${eventId}&min_quantity=${minQuantity}&per_page=${perPage}&page=${page}&sort_order=asc&order_by=price&lighter_response=true&target_currency=EUR`;
  return fetch(url, { headers: HEADERS });
}

/**
 * Fetch TixStock availability for an event.
 *
 * @param {object} opts
 * @param {string} opts.eventUrl - TixStock event URL or ID string
 * @param {string|null} opts.section - Target section(s) or category, comma-separated. null = all sections.
 * @param {number} opts.minSeats - Minimum consecutive seats required (default: 1)
 * @param {number|null} opts.maxPrice - Max total group price in EUR cents. null = no limit.
 * @returns {Promise<object>} Fetcher contract-compatible result
 */
export async function fetchTixstockAvailability({
  eventUrl,
  section = null,
  minSeats = 1,
  maxPrice = null,
}) {
  const start = Date.now();

  const eventId = extractTixstockEventId(eventUrl);
  if (!eventId) {
    return {
      success: false,
      errorMessage: "Valid TixStock eventId or eventUrl is required",
      errorCategory: "CONFIG_ERROR",
      retryable: false,
      latencyMs: Date.now() - start,
    };
  }

  const TAG = `[tixstock:${eventId}]`;

  // Parse target sections / categories
  const targetSections = section
    ? section
        .split(/[,;]+/)
        .map((s) => s.replace(/\s+/g, " ").trim().toUpperCase())
        .filter(Boolean)
    : null;

  const sectionClean = (section || "ALL").replace(/\s+/g, " ").trim();
  console.log(
    `${TAG} 🚀 Kontrol başlıyor — section=${sectionClean} minSeats=${minSeats} maxPrice=${maxPrice ?? "∞"}`
  );

  try {
    const res = await fetchTixstockFeedPage(eventId, 1);
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return {
        success: false,
        errorMessage: `TixStock feed API returned ${res.status}: ${text.slice(0, 150)}`,
        errorCategory: "HTTP_ERROR",
        httpStatus: res.status,
        retryable: res.status >= 500,
        latencyMs: Date.now() - start,
      };
    }

    const feedData = await res.json();
    let listings = feedData.data || [];
    const totalPlacesCount = feedData.meta?.total_tickets ?? listings.length;
    const lastPage = Math.min(feedData.meta?.last_page || 1, 4);

    if (lastPage > 1) {
      const pagePromises = [];
      for (let p = 2; p <= lastPage; p++) {
        pagePromises.push(
          fetchTixstockFeedPage(eventId, p)
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null)
        );
      }
      const pageResults = await Promise.all(pagePromises);
      for (const pData of pageResults) {
        if (pData?.data?.length) {
          listings = listings.concat(pData.data);
        }
      }
    }

    let bestMatch = null;
    let sectionListingsCount = 0;
    let hasAnyMatchingSection = false;
    const allMatchedSections = new Set();

    for (const item of listings) {
      const availableQty =
        item.number_of_tickets_for_sale?.quantity_available ?? 0;
      const displayQty =
        item.number_of_tickets_for_sale?.display_quantity ?? 0;
      const splitType = item.ticket?.split_type || "No Preferences";
      const splitQuantity =
        item.number_of_tickets_for_sale?.split_quantity ?? 0;

      // Quantity Check: Determine effective purchase quantity based on split rules
      const effectiveQty = getEffectivePurchaseQuantity(
        availableQty,
        splitType,
        splitQuantity,
        minSeats,
        displayQty
      );
      if (!effectiveQty) continue;

      const itemSection = item.seat_details?.section || "";
      const itemCategory = item.seat_details?.category || "";

      // Section or Category matching
      if (
        targetSections &&
        !matchesSectionOrCategory(itemSection, itemCategory, targetSections)
      ) {
        continue;
      }

      sectionListingsCount++;
      hasAnyMatchingSection = true;
      const sectionNameDisplay =
        itemSection && itemSection !== itemCategory
          ? `${itemCategory} (${itemSection})`
          : itemCategory || itemSection || "General";
      allMatchedSections.add(sectionNameDisplay);

      // proceed_price.amount is PER-TICKET seller proceed price in EUR.
      // tx-trade applies a standard 3% B2B buyer fee / commission on checkout.
      // Matching Viagogo, StubHub, and Gigsberg all-inclusive buyer checkout pricing.
      const pricePerTicketRaw = parseFloat(item.proceed_price?.amount || 0);
      if (isNaN(pricePerTicketRaw) || pricePerTicketRaw <= 0) continue;

      const TIXSTOCK_BUYER_FEE_MULTIPLIER = 1.03;
      const buyerPricePerTicket = pricePerTicketRaw * TIXSTOCK_BUYER_FEE_MULTIPLIER;

      // Calculate TOTAL GROUP PRICE for effective purchase quantity in EUR cents
      const totalGroupPriceEURCents = Math.round(
        buyerPricePerTicket * effectiveQty * 100
      );

      const sectionLabel =
        itemCategory && itemSection && itemSection.length <= 2 && itemSection !== itemCategory
          ? `${itemCategory} ${itemSection}`
          : itemSection || itemCategory || "General";
      if (
        !bestMatch ||
        totalGroupPriceEURCents < bestMatch.totalGroupPriceEURCents
      ) {
        bestMatch = {
          totalGroupPriceEURCents,
          perTicketEURCents: Math.round(buyerPricePerTicket * 100),
          foundSection: sectionLabel,
          sections: new Set([sectionLabel]),
          quantityAvailable: availableQty,
          effectiveQty,
        };
      } else if (bestMatch && totalGroupPriceEURCents === bestMatch.totalGroupPriceEURCents && sectionLabel) {
        bestMatch.sections.add(sectionLabel);
      }
    }

    const latencyMs = Date.now() - start;
    const elapsed = (latencyMs / 1000).toFixed(1);

    if (!hasAnyMatchingSection) {
      console.log(
        `${TAG} 🔍 Sonuç: Section/Kategori eşleşmesi yok — toplam=${totalPlacesCount} bilet (${elapsed}s)`
      );
      return {
        success: true,
        isAvailable: false,
        foundPrice: null,
        priceExceeded: false,
        placesCount: targetSections ? 0 : totalPlacesCount,
        totalPlacesCount,
        foundSection: null,
        foundQuantity: null,
        tixstockPrice: null,
        tixstockCurrency: "EUR",
        latencyMs,
      };
    }

    if (bestMatch) {
      const priceExceeded =
        maxPrice != null && bestMatch.totalGroupPriceEURCents > maxPrice;
      const totalStr = `${(bestMatch.totalGroupPriceEURCents / 100).toFixed(2)} EUR`;
      const perTicketStr = `${(bestMatch.perTicketEURCents / 100).toFixed(2)} EUR`;
      const emoji = priceExceeded ? "💰" : "✅";
      const statusWord = priceExceeded ? "FİYAT AŞILDI" : "BULUNDU";
      const forcedBundleNote =
        bestMatch.effectiveQty !== minSeats ? ` (${bestMatch.effectiveQty}'li zorunlu paket)` : "";

      console.log(
        `${TAG} ${emoji} Sonuç: ${statusWord} — toplam=${totalStr} (bilet başı=${perTicketStr} × ${bestMatch.effectiveQty}${forcedBundleNote}) ` +
          `section=${bestMatch.foundSection} (stok: ${bestMatch.quantityAvailable}) listings=${sectionListingsCount} toplam=${totalPlacesCount} (${elapsed}s)`
      );

      return {
        success: true,
        isAvailable: !priceExceeded,
        foundPrice: bestMatch.totalGroupPriceEURCents,
        priceExceeded,
        placesCount: sectionListingsCount,
        totalPlacesCount,
        foundSection: bestMatch.sections.size > 1 ? [...bestMatch.sections].join(", ") : bestMatch.foundSection,
        foundQuantity: bestMatch.effectiveQty !== minSeats ? bestMatch.effectiveQty : null,
        tixstockPrice: bestMatch.totalGroupPriceEURCents,
        tixstockCurrency: "EUR",
        latencyMs,
      };
    }

    return {
      success: true,
      isAvailable: false,
      foundPrice: null,
      priceExceeded: false,
      placesCount: sectionListingsCount,
      totalPlacesCount,
      foundSection: [...allMatchedSections].join(", "),
      foundQuantity: null,
      tixstockPrice: null,
      tixstockCurrency: "EUR",
      latencyMs,
    };
  } catch (err) {
    console.error(`${TAG} 💥 Hata:`, err.message);
    return {
      success: false,
      errorMessage: `TixStock fetch error: ${err.message}`,
      errorCategory: "FETCH_ERROR",
      retryable: true,
      latencyMs: Date.now() - start,
    };
  }
}
