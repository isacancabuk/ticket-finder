import { convert } from "../../shared/fxService.js";
import {
  getVividHeaders,
  updateVividCookiesFromResponse,
  VIVID_BASE,
} from "../shared/vividCookieStore.js";

/**
 * Extract production ID from a Vivid Seats event URL.
 * e.g. "https://www.vividseats.com/.../production/7154934" → "7154934"
 */
export function extractProductionId(eventUrl) {
  if (!eventUrl) return null;
  const prodMatch = eventUrl.match(/\/production\/(\d+)/);
  if (prodMatch) return prodMatch[1];
  const idMatch = eventUrl.match(/[?&]id=(\d+)/);
  return idMatch ? idMatch[1] : null;
}

/**
 * Section matching logic for Vivid Seats ticket listings.
 */
/**
 * Check if str contains sub as a whole word/segment (not as a substring of a longer word).
 */
function containsAsSegment(str, sub) {
  if (str === sub) return true;
  const idx = str.indexOf(sub);
  if (idx === -1) return false;
  const before = idx > 0 ? str[idx - 1] : " ";
  const after = idx + sub.length < str.length ? str[idx + sub.length] : " ";
  return !/[A-Z0-9]/i.test(before) && !/[A-Z0-9]/i.test(after);
}

function matchesSection(item, targetSections, groupMap) {
  if (!targetSections || targetSections.length === 0) return true;

  const sName = (item.sectionName || item.s || "").toUpperCase().trim();
  const gName = (groupMap.get(String(item.c)) || "").toUpperCase().trim();

  for (const target of targetSections) {
    if (!target) continue;

    // 1. Direct match
    if (sName === target || gName === target) return true;

    // 2. Segment match (word-boundary aware)
    if (containsAsSegment(sName, target) || (gName && containsAsSegment(gName, target))) return true;

    // 3. Clean leading prefixes like "SECTION ", "SECTOR ", "BLOCK ", "VAK "
    const targetClean = target.replace(/^(SECTION|SECTOR|BLOCK|VAK)\s+/, "").trim();
    if (targetClean && targetClean !== "SECTION") {
      if (sName === targetClean || containsAsSegment(sName, targetClean)) return true;
      const sNameClean = sName.replace(/^(SECTION|SECTOR|BLOCK|VAK)\s+/, "").trim();
      if (sNameClean === targetClean) return true;
    }
  }

  return false;
}

/**
 * Quantity / Seat Split matching logic for Vivid Seats listings.
 * Vivid provides an `m` field (split vector / purchasing mask, e.g. "1,3", "2", "1,2,4").
 * Returns candidate quantities >= minSeats that can be purchased, capped at minSeats + 3.
 *
 * @param {object} item - Ticket listing
 * @param {number} minSeats - Requested seats
 * @returns {number[]} Allowed purchase quantities satisfying minSeats
 */
function getCandidateQuantities(item, minSeats) {
  let splitOptions = [];
  if (typeof item.m === "string" && item.m.trim()) {
    splitOptions = item.m
      .split(",")
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => !isNaN(n) && n > 0);
  } else {
    const totalQty = parseInt(item.q || item.quantity || "0", 10);
    if (totalQty >= minSeats) {
      splitOptions = [totalQty];
    }
  }
  return splitOptions.filter((q) => q >= minSeats && q <= minSeats + 3);
}

/**
 * Vivid listings isteği (tek request'te tüm market listing'ler). Secondary ve listing pricing
 * (backend-scheduler.md §6.1) ortak kullanır; ham Response döner, cookie'ler güncellenir.
 *
 * @param {string} eventUrl - Etkinlik sayfası (Referer olarak gönderilir; yoksa Akamai sahte 404 döner)
 * @param {string} [productionId] - Verilmezse eventUrl'den çıkarılır
 * @returns {Promise<Response>}
 */
export async function fetchVividListings(eventUrl, productionId = extractProductionId(eventUrl)) {
  const listingsUrl = `${VIVID_BASE}/hermes/api/v1/listings?productionId=${productionId}&currency=EUR`;
  const headers = getVividHeaders({ Referer: eventUrl });
  const res = await fetch(listingsUrl, { method: "GET", headers });
  updateVividCookiesFromResponse(res);
  return res;
}

/**
 * Fetch Vivid Seats event availability for a query.
 *
 * @param {object} opts
 * @param {string} opts.eventUrl - Vivid Seats event URL
 * @param {string|null} opts.section - Target section(s) string (comma or semicolon separated)
 * @param {number} opts.minSeats - Required consecutive seats (default: 1)
 * @param {number|null} opts.maxPrice - Maximum total group budget limit in EUR cents
 * @returns {Promise<object>} Fetcher contract return object
 */
export async function fetchVividAvailability({
  eventUrl,
  section = null,
  minSeats = 1,
  maxPrice = null,
}) {
  const start = Date.now();
  const TAG = "[vivid-avail]";

  if (!eventUrl) {
    return {
      success: false,
      errorMessage: "eventUrl is required",
      errorCategory: "CONFIG_ERROR",
      retryable: false,
      latencyMs: Date.now() - start,
    };
  }

  const productionId = extractProductionId(eventUrl);
  if (!productionId) {
    return {
      success: false,
      errorMessage: `Could not extract productionId from eventUrl: ${eventUrl}`,
      errorCategory: "PARSE_ERROR",
      retryable: false,
      latencyMs: Date.now() - start,
    };
  }

  try {
    const res = await fetchVividListings(eventUrl, productionId);

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return {
        success: false,
        errorMessage: `Vivid listings returned HTTP ${res.status}: ${text.slice(0, 200)}`,
        errorCategory: "HTTP_ERROR",
        httpStatus: res.status,
        retryable: res.status >= 500 || res.status === 429,
        latencyMs: Date.now() - start,
      };
    }

    const data = await res.json();
    const globalInfo = data.global?.[0] || {};
    const tickets = data.tickets || [];
    const groups = data.groups || [];

    const totalTickets = parseInt(globalInfo.ticketCount || "0", 10) || tickets.length;

    // Parse target sections by comma/semicolon ONLY (do NOT split by space to preserve "SECTION 104")
    const targetSections = (section || "")
      .split(/[,;]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);

    // Group ID -> Name map
    const groupMap = new Map();
    groups.forEach((g) => {
      if (g.i && g.n) groupMap.set(String(g.i), g.n);
    });

    let bestMatch = null;
    let matchedListingsCount = 0;
    const matchedSectionNames = new Set();

    for (const t of tickets) {
      if (!matchesSection(t, targetSections, groupMap)) continue;

      const candidates = getCandidateQuantities(t, minSeats);
      if (candidates.length === 0) continue;

      matchedListingsCount++;
      const sName = t.sectionName || t.s || "Unknown";
      matchedSectionNames.add(sName);

      const bestQty = Math.min(...candidates);

      // Price per ticket in EUR: prefer direct all-in price from localPrices.aip
      let perTicketPrice = 0;
      let totalPriceEurCents = null;

      if (t.localPrices && (t.localPrices.aip || t.localPrices.p)) {
        perTicketPrice = parseFloat(t.localPrices.aip || t.localPrices.p || "0");
        if (perTicketPrice <= 0) continue;
        totalPriceEurCents = Math.round(perTicketPrice * bestQty * 100);
      } else {
        // Fallback: convert native price to EUR via FX service
        const perTicketNative = parseFloat(t.aip || t.p || "0");
        if (perTicketNative <= 0) continue;
        perTicketPrice = perTicketNative;
        const totalGroupPriceNativeCents = Math.round(perTicketNative * bestQty * 100);
        totalPriceEurCents = await convert(
          totalGroupPriceNativeCents,
          "USD",
          "EUR"
        );
      }

      if (totalPriceEurCents == null || totalPriceEurCents <= 0) continue;

      if (!bestMatch || totalPriceEurCents < bestMatch.totalPriceEurCents) {
        bestMatch = {
          totalPriceEurCents,
          perTicketPrice,
          sectionName: sName,
          sections: new Set([sName]),
          row: t.row || t.r || null,
          quantity: bestQty,
        };
      } else if (bestMatch && totalPriceEurCents === bestMatch.totalPriceEurCents && sName) {
        bestMatch.sections.add(sName);
      }
    }

    const latencyMs = Date.now() - start;
    const elapsed = (latencyMs / 1000).toFixed(1);

    // No matching tickets found
    if (!bestMatch) {
      console.log(
        `${TAG} 🔍 Result: No matching tickets — totalTickets=${totalTickets} (${elapsed}s)`
      );
      return {
        success: true,
        isAvailable: false,
        foundPrice: null,
        priceExceeded: false,
        placesCount: targetSections.length > 0 ? 0 : totalTickets,
        totalPlacesCount: totalTickets,
        foundSection: null,
        foundQuantity: null,
        vividPrice: null,
        vividCurrency: "EUR",
        latencyMs,
      };
    }

    const priceExceeded = maxPrice != null && bestMatch.totalPriceEurCents > maxPrice;
    const totalStr = `${(bestMatch.totalPriceEurCents / 100).toFixed(2)} EUR`;
    const emoji = priceExceeded ? "💰" : "✅";
    const statusWord = priceExceeded ? "PRICE EXCEEDED" : "FOUND";
    const foundSectionStr = bestMatch.sections.size > 1
      ? [...bestMatch.sections].join(", ")
      : (bestMatch.sectionName || [...matchedSectionNames].join(", "));

    console.log(
      `${TAG} ${emoji} Result: ${statusWord} — total=${totalStr} (qty=${bestMatch.quantity} minSeats=${minSeats}) ` +
        `section=${foundSectionStr} matched=${matchedListingsCount} totalTickets=${totalTickets} (${elapsed}s)`
    );

    return {
      success: true,
      isAvailable: !priceExceeded,
      foundPrice: bestMatch.totalPriceEurCents,
      priceExceeded,
      placesCount: targetSections.length > 0 ? matchedListingsCount : totalTickets,
      totalPlacesCount: totalTickets,
      foundSection: foundSectionStr,
      foundQuantity: bestMatch.quantity,
      vividPrice: bestMatch.totalPriceEurCents,
      vividCurrency: "EUR",
      latencyMs,
    };
  } catch (err) {
    return {
      success: false,
      errorMessage: `Fetch error: ${err.message}`,
      errorCategory: "FETCH_ERROR",
      retryable: true,
      latencyMs: Date.now() - start,
    };
  }
}
