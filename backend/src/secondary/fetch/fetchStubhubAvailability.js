import { convert } from "../../shared/fxService.js";
import {
  getCookieString,
  updateCookiesFromResponse,
  generateHawkHeader,
  STUBHUB_BASE,
  BROWSER_HEADERS,
  toQueryString,
} from "../shared/stubhubCookieStore.js";

/* ======================================================================
 * Helpers
 * ====================================================================== */

/**
 * Extract StubHub event ID from a StubHub event URL.
 * e.g. "https://www.stubhub.ie/muse-tickets-.../event/107431077?priceWithFees=true"
 *   → "107431077"
 */
export function extractEventId(eventUrl) {
  const match = eventUrl.match(/\/event\/(\d+)/);
  return match ? match[1] : null;
}

/**
 * Sleep helper.
 */
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Section matching strategy.
 *
 * StubHub uses full section names in sectionStats (e.g. "Lower Ring X1")
 * but short codes in listing.sectionName (e.g. "X1").
 *
 * When user selects "Lower Ring X1" from section picker:
 * - Direct match: target "LOWER RING X1" === sectionStat "Lower Ring X1"
 * - Short code match: target includes "X1" → listing.sectionName "X1" matches
 *
 * @param {string} itemSection - Section name from listing or sectionStats (e.g. "X1" or "Lower Ring X1")
 * @param {string[]} targetSections - Parsed user target sections, uppercased (e.g. ["LOWER RING X1"])
 * @returns {boolean}
 */
function matchesSection(itemSection, targetSections) {
  if (!targetSections || targetSections.length === 0) return true;
  const upper = (itemSection || "").toUpperCase().trim();
  if (!upper) return false;

  for (const target of targetSections) {
    // Direct full match
    if (upper === target) return true;

    // Short code match: listing returns "X1", target is "LOWER RING X1"
    // Check if target ends with this short code
    if (target.endsWith(` ${upper}`)) return true;

    // Reverse: target is just "X1", listing section is "Lower Ring X1"
    if (upper.endsWith(` ${target}`)) return true;

    // Extract last word from target and compare
    const targetLastWord = target.split(/\s+/).pop();
    if (targetLastWord && upper === targetLastWord) return true;

    // Extract last word from item and compare
    const itemLastWord = upper.split(/\s+/).pop();
    if (itemLastWord && itemLastWord === target) return true;
  }

  return false;
}

/**
 * Check if a listing's splitVector supports the desired minSeats.
 * splitVector = [1, 2, 3, 4] means 1, 2, 3, or 4 tickets can be purchased.
 *
 * @param {number[]} splitVector
 * @param {number} minSeats
 * @returns {boolean}
 */
function supportsQuantity(splitVector, minSeats) {
  if (!splitVector || !Array.isArray(splitVector) || splitVector.length === 0) return true; // No info → assume ok
  return splitVector.some((q) => Number(q) === Number(minSeats));
}

/* ======================================================================
 * Core: Fetch StubHub Inventory API
 * ====================================================================== */

/**
 * Fetch the StubHub inventory listings API.
 * Returns both listing array and sectionStats in a single response
 * when rows > 0.
 */
export async function fetchInventoryAPI(
  eventId,
  {
    quantity = "",
    sectionIdList = "",
    retryCount = 0,
    // Listing pricing için (backend-scheduler.md §6.1); varsayılanlar Secondary'nin bugünkü isteği
    rows = "100",
    priceType = "bundledPrice",
    zoneIdList = "",
    start = "0",
  } = {}
) {
  const params = new URLSearchParams({
    additionalPricingInfo: "true",
    allSectionZoneStats: "true",
    edgeControlEnabled: "true",
    eventLevelStats: "true",
    eventPricingSummary: "true",
    listingAttributeCategorySummary: "true",
    pricingSummary: "true",
    quantitySummary: "true",
    sectionStats: "true",
    shstore: "14",
    start: String(start),
    valuePercentage: "false",
    zoneStats: "true",
    scoreVersion: "v2",
    eventId: String(eventId),
    quantity: quantity ? String(quantity) : "",
    rows: String(rows),
    sort: "price asc, value desc",
    priceType,
    listingAttributeCategoryList: "",
    excludeListingAttributeCategoryList: "",
    deliveryTypeList: "",
    sectionIdList: sectionIdList ? String(sectionIdList) : "",
    zoneIdList: zoneIdList ? String(zoneIdList) : "",
    pricemin: "",
    pricemax: "",
    listingRows: "",
  });

  const url = `${STUBHUB_BASE}/bfx/api/search/inventory/v2/listings?${toQueryString(params)}`;
  const cookie = getCookieString();
  const hawk = generateHawkHeader(url, "GET");

  const res = await fetch(url, {
    method: "GET",
    headers: {
      ...BROWSER_HEADERS,
      Cookie: cookie,
      Authorization: hawk,
    },
  });

  // Always update cookies from response
  updateCookiesFromResponse(res);

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    console.warn(
      `[stubhub-fetch] Inventory API returned ${res.status}: ${text.slice(0, 150)} (attempt ${retryCount + 1})`
    );

    if (retryCount < 2) {
      console.log(`[stubhub-fetch] Retrying in 600ms...`);
      await sleep(600);
      return fetchInventoryAPI(eventId, { quantity, sectionIdList, retryCount: retryCount + 1, rows, priceType, zoneIdList, start });
    }

    throw new Error(`StubHub inventory API returned ${res.status}`);
  }

  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("json")) {
    const preview = (await res.text()).slice(0, 300);
    throw new Error(
      `StubHub inventory API returned non-JSON (status ${res.status}). ` +
        "Cookies may be expired. Preview: " +
        preview.slice(0, 100)
    );
  }

  return res.json();
}

/* ======================================================================
 * Public API — fetchStubhubAvailability
 * ====================================================================== */

/**
 * Fetch StubHub availability for a specific event.
 *
 * @param {object} opts
 * @param {string} opts.eventUrl - Full StubHub event URL
 * @param {string|null} opts.section - Target section(s), comma/space-separated. null = all.
 * @param {number} opts.minSeats - Minimum seats needed (checked via splitVector)
 * @param {number|null} opts.maxPrice - Max price per ticket in EUR cents. null = no limit.
 * @returns {Promise<object>} Fetcher contract-compatible result
 */
export async function fetchStubhubAvailability({
  eventUrl,
  section = null,
  minSeats = 1,
  maxPrice = null,
}) {
  const start = Date.now();

  if (!eventUrl) {
    return {
      success: false,
      errorMessage: "eventUrl is required",
      errorCategory: "CONFIG_ERROR",
      retryable: false,
      latencyMs: Date.now() - start,
    };
  }

  const eventId = extractEventId(eventUrl);
  if (!eventId) {
    return {
      success: false,
      errorMessage: `Could not extract eventId from URL: ${eventUrl}`,
      errorCategory: "CONFIG_ERROR",
      retryable: false,
      latencyMs: Date.now() - start,
    };
  }

  // Parse target sections
  const targetSections = section
    ? section
        .split(/[,]+/)
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean)
    : null;

  const TAG = `[stubhub:${eventId}]`;
  console.log(
    `${TAG} 🚀 Kontrol başlıyor — section=${section || "ALL"} minSeats=${minSeats} maxPrice=${maxPrice ?? "∞"}`
  );

  try {
    const data = await fetchInventoryAPI(eventId, { quantity: "" });

    let listings = data.listing || [];
    const sectionStats = data.sectionStats || [];
    const totalListings = data.totalListings || 0;
    const totalTickets = data.totalTickets || 0;
    const rawCurrency = data.currency || "EUR";

    console.log(
      `${TAG}    🎫 Toplam: ${totalListings} listing, ${totalTickets} bilet, ${sectionStats.length} bölüm (${rawCurrency})`
    );

    // ── Evaluate sectionStats for overall section matching info ──
    let matchedSectionNames = new Set();
    let matchedSectionIds = new Set();
    let sectionListingCount = 0;

    for (const stat of sectionStats) {
      if (matchesSection(stat.sectionName, targetSections)) {
        matchedSectionNames.add(stat.sectionName);
        sectionListingCount += stat.totalListings || 0;
        if (stat.sectionId) {
          matchedSectionIds.add(String(stat.sectionId));
        }
      }
    }

    // ── Targeted section fetch: ALWAYS fetch sectionIdList when targets are matched ──
    // This guarantees we get ALL specific listings (all splitVectors/quantities) for target sections
    if (targetSections && matchedSectionIds.size > 0 && matchedSectionIds.size <= 25) {
      try {
        const targetedData = await fetchInventoryAPI(eventId, {
          quantity: "",
          sectionIdList: [...matchedSectionIds].join(","),
        });
        if (targetedData.listing && targetedData.listing.length > 0) {
          listings = targetedData.listing;
        }
      } catch (secErr) {
        console.warn(
          `${TAG} ⚠️ sectionIdList sorgusu başarısız: ${secErr.message}, genel listingler kullanılacak`
        );
      }
    }

    // ── Evaluate individual listings for price + quantities ──
    let bestMatch = null;
    let hasAnyMatchingSection = matchedSectionNames.size > 0;
    let matchedListingCount = 0;

    for (const listing of listings) {
      const sectionName = listing.sectionName || "";

      // Section filter
      if (!matchesSection(sectionName, targetSections)) continue;

      hasAnyMatchingSection = true;
      matchedSectionNames.add(sectionName);
      matchedListingCount++;

      // Evaluate what quantities this listing's splitVector can satisfy:
      // must be >= minSeats and <= minSeats + 3 (e.g. if minSeats=1, can evaluate 1, 2, 3, 4)
      const candidateQuantities = (listing.splitVector || [])
        .map(Number)
        .filter((q) => q >= minSeats && q <= minSeats + 3);

      if (candidateQuantities.length === 0) {
        continue;
      }

      // Smallest valid quantity for this listing gives the cheapest total purchase cost for this listing
      const bestQty = Math.min(...candidateQuantities);

      // Price extraction — bundledPrice includes fees
      const priceAmount = listing.price?.amount;
      if (priceAmount == null) continue;

      const listingCurrency = (listing.price?.currency || rawCurrency || "EUR").toUpperCase();
      const perTicketRawCents = Math.round(priceAmount * 100);
      let perTicketEURCents = perTicketRawCents;

      if (listingCurrency !== "EUR") {
        const converted = await convert(perTicketRawCents, listingCurrency, "EUR");
        if (converted != null) {
          perTicketEURCents = converted;
        } else {
          console.warn(`${TAG} ⚠️ FX conversion failed for ${listingCurrency} -> EUR, using raw cents`);
        }
      }

      const totalPriceCents = perTicketEURCents * bestQty;

      if (!bestMatch || totalPriceCents < bestMatch.totalPrice) {
        bestMatch = {
          totalPrice: totalPriceCents,
          perTicketPrice: perTicketEURCents,
          rawPrice: perTicketRawCents,
          section: sectionName,
          sections: new Set([sectionName]),
          currency: listingCurrency,
          quantity: bestQty,
        };
      } else if (bestMatch && totalPriceCents === bestMatch.totalPrice && sectionName) {
        bestMatch.sections.add(sectionName);
      }
    }

    // ── Also check sectionStats for min prices (if no listings matched but stats do) ──
    // Sadece bölümün hiçbir ilanı listing'lerde görülmediyse (ör. liste kesildiyse) devreye girer.
    // Bölümün ilanları değerlendirilmiş ve hiçbiri minSeats'i karşılayamamışsa (splitVector),
    // sectionStats'in minimum fiyatı × minSeats ile sahte bir eşleşme üretilmez
    // (örn. F1'de 1+1 bilet varken 4'lü bulundu denmesi).
    if (!bestMatch && targetSections && matchedListingCount === 0) {
      for (const stat of sectionStats) {
        if (!matchesSection(stat.sectionName, targetSections)) continue;

        // Bölümde toplam bilet sayısı minSeats'ten azsa satın alınamaz
        if (stat.totalTickets != null && Number(stat.totalTickets) < minSeats) continue;

        const minPrice = stat.minTicketPriceWithCurrency?.amount;
        if (minPrice == null) continue;

        const statCurrency = (stat.minTicketPriceWithCurrency?.currency || rawCurrency || "EUR").toUpperCase();
        const perTicketRawCents = Math.round(minPrice * 100);
        let perTicketEURCents = perTicketRawCents;

        if (statCurrency !== "EUR") {
          const converted = await convert(perTicketRawCents, statCurrency, "EUR");
          if (converted != null) {
            perTicketEURCents = converted;
          }
        }

        const totalPriceCents = perTicketEURCents * minSeats;

        if (!bestMatch || totalPriceCents < bestMatch.totalPrice) {
          bestMatch = {
            totalPrice: totalPriceCents,
            perTicketPrice: perTicketEURCents,
            rawPrice: perTicketRawCents,
            section: stat.sectionName,
            sections: new Set([stat.sectionName]),
            currency: statCurrency,
            quantity: minSeats,
          };
        } else if (bestMatch && totalPriceCents === bestMatch.totalPrice && stat.sectionName) {
          bestMatch.sections.add(stat.sectionName);
        }
      }
    }

    // ── Build result ──
    const latencyMs = Date.now() - start;
    const elapsed = (latencyMs / 1000).toFixed(1);

    // No matching section found
    if (!hasAnyMatchingSection) {
      console.log(
        `${TAG} 🔍 Sonuç: Section eşleşmesi yok — toplam=${totalTickets} bilet (${elapsed}s)`
      );
      return {
        success: true,
        isAvailable: false,
        foundPrice: null,
        priceExceeded: false,
        placesCount: targetSections ? 0 : totalTickets,
        totalPlacesCount: totalTickets,
        foundSection: null,
        stubhubPrice: null,
        stubhubCurrency: rawCurrency,
        foundQuantity: null,
        latencyMs,
      };
    }

    // Use the better of sectionStats count vs listing-level count
    const effectivePlacesCount = Math.max(sectionListingCount, matchedListingCount);

    // Matching section found — check price
    if (bestMatch) {
      const priceExceeded = maxPrice != null && bestMatch.totalPrice > maxPrice;
      const totalStr = `${(bestMatch.totalPrice / 100).toFixed(2)} EUR`;
      const perTicketStr = `${(bestMatch.perTicketPrice / 100).toFixed(2)} EUR`;
      const rawStr =
        bestMatch.currency !== "EUR"
          ? ` [${(bestMatch.rawPrice / 100).toFixed(2)} ${bestMatch.currency}/bilet]`
          : "";
      const qtyBadge =
        bestMatch.quantity !== minSeats ? ` (${bestMatch.quantity}'li bilet)` : "";
      const emoji = priceExceeded ? "💰" : "✅";
      const statusWord = priceExceeded ? "FİYAT AŞILDI" : "BULUNDU";
      console.log(
        `${TAG} ${emoji} Sonuç: ${statusWord} — toplam=${totalStr} (bilet başı=${perTicketStr}${rawStr} × ${bestMatch.quantity}${qtyBadge}) ` +
          `section=${[...matchedSectionNames].join(", ")} listings=${effectivePlacesCount} toplam=${totalTickets} (${elapsed}s)`
      );

      return {
        success: true,
        isAvailable: !priceExceeded,
        foundPrice: bestMatch.totalPrice,
        priceExceeded,
        placesCount: effectivePlacesCount,
        totalPlacesCount: totalTickets,
        foundSection: bestMatch.sections.size > 1 ? [...bestMatch.sections].join(", ") : (bestMatch.section || [...matchedSectionNames].join(", ")),
        stubhubPrice: bestMatch.totalPrice, // Total for all tickets in EUR cents
        stubhubCurrency: bestMatch.currency || rawCurrency,
        foundQuantity: bestMatch.quantity,
        latencyMs,
      };
    }

    // Sections matched but no price data
    console.log(
      `${TAG} 🔍 Sonuç: Section bulundu ama fiyat verisi yok — listings=${effectivePlacesCount} toplam=${totalTickets} (${elapsed}s)`
    );
    return {
      success: true,
      isAvailable: false,
      foundPrice: null,
      priceExceeded: false,
      placesCount: effectivePlacesCount,
      totalPlacesCount: totalTickets,
      foundSection: [...matchedSectionNames].join(", "),
      stubhubPrice: null,
      stubhubCurrency: rawCurrency,
      foundQuantity: null,
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    console.error(
      `${TAG} ❌ Hata: ${err.message} (${(latencyMs / 1000).toFixed(1)}s)`
    );
    return {
      success: false,
      errorMessage: err.message,
      errorCategory: "HTTP_ERROR",
      retryable: true,
      latencyMs,
    };
  }
}
