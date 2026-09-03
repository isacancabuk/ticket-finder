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

  const secUpper = (itemSection || "").toUpperCase().trim();
  const catUpper = (itemCategory || "").toUpperCase().trim();

  for (const target of targetSections) {
    if (!target) continue;

    // Exact or segment match against section
    if (secUpper && (secUpper === target || containsAsSegment(secUpper, target))) return true;

    // Exact or segment match against category
    if (catUpper && (catUpper === target || containsAsSegment(catUpper, target))) return true;

    // Clean "SECTION 104" -> "104"
    const targetClean = target.replace(/^SECTION\s+/, "").trim();
    if (targetClean) {
      if (secUpper && (secUpper === targetClean || containsAsSegment(secUpper, targetClean))) return true;
      if (catUpper && (catUpper === targetClean || containsAsSegment(catUpper, targetClean))) return true;
    }
  }

  return false;
}

/**
 * Extract TixStock event ID from eventUrl or ID string
 * @param {string} input 
 * @returns {string|null}
 */
function extractTixstockEventId(input) {
  if (!input) return null;
  const match = input.match(/01k[a-z0-9]+/i);
  if (match) return match[0];
  if (!input.includes("/") && input.length > 10) return input.trim();
  return null;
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
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean)
    : null;

  console.log(
    `${TAG} 🚀 Kontrol başlıyor — section=${section || "ALL"} minSeats=${minSeats} maxPrice=${maxPrice ?? "∞"}`
  );

  try {
    const feedUrl = `${TIXSTOCK_FEED_BASE}?event_id=${eventId}&min_quantity=1&per_page=100&page=1&sort_order=asc&order_by=price&lighter_response=true&target_currency=EUR`;

    const res = await fetch(feedUrl, { headers: HEADERS });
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
    const listings = feedData.data || [];
    const totalPlacesCount = feedData.meta?.total_tickets ?? listings.length;

    let bestMatch = null;
    let sectionListingsCount = 0;
    let hasAnyMatchingSection = false;
    const allMatchedSections = new Set();

    for (const item of listings) {
      const availableQty =
        item.number_of_tickets_for_sale?.quantity_available ?? 0;

      // Quantity Check: Seller must have at least minSeats available
      // (If minSeats=2 and seller has 4 or 6 tickets, this listing is VALID!)
      if (availableQty < minSeats) continue;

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

      // proceed_price.amount is PER-TICKET price in EUR
      const pricePerTicketRaw = parseFloat(item.proceed_price?.amount || 0);
      if (isNaN(pricePerTicketRaw) || pricePerTicketRaw <= 0) continue;

      // Calculate TOTAL GROUP PRICE for minSeats in EUR cents
      const totalGroupPriceEURCents = Math.round(
        pricePerTicketRaw * minSeats * 100
      );

      const sectionLabel = itemSection || itemCategory;
      if (
        !bestMatch ||
        totalGroupPriceEURCents < bestMatch.totalGroupPriceEURCents
      ) {
        bestMatch = {
          totalGroupPriceEURCents,
          perTicketEURCents: Math.round(pricePerTicketRaw * 100),
          foundSection: sectionLabel,
          sections: new Set([sectionLabel]),
          quantityAvailable: availableQty,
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

      console.log(
        `${TAG} ${emoji} Sonuç: ${statusWord} — toplam=${totalStr} (bilet başı=${perTicketStr} × ${minSeats}) ` +
          `section=${bestMatch.foundSection} (satıcı adedi: ${bestMatch.quantityAvailable}) listings=${sectionListingsCount} toplam=${totalPlacesCount} (${elapsed}s)`
      );

      return {
        success: true,
        isAvailable: !priceExceeded,
        foundPrice: bestMatch.totalGroupPriceEURCents,
        priceExceeded,
        placesCount: sectionListingsCount,
        totalPlacesCount,
        foundSection: bestMatch.sections.size > 1 ? [...bestMatch.sections].join(", ") : bestMatch.foundSection,
        foundQuantity: bestMatch.quantityAvailable,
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
