import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

/* ======================================================================
 * Cookie Loading — SecondaryCookies.env (gigsbergEventsCookie)
 * ====================================================================== */
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const cookieFilePath = join(__dirname, "../../../SecondaryCookies.env");

let EVENTS_COOKIE = "";

try {
  const raw = readFileSync(cookieFilePath, "utf-8");
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    if (key === "gigsbergEventsCookie") EVENTS_COOKIE = val;
  }
} catch {
  // Cookies will be empty — fetches may fail
}

const GIGSBERG_API_BASE = "https://server.gigsberg.com";

const API_HEADERS = {
  "Content-Type": "application/json",
  Accept: "application/json",
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36",
  "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8,tr;q=0.7",
  "Cache-Control": "no-cache",
  Pragma: "no-cache",
  Origin: "https://www.gigsberg.com",
  Referer: "https://www.gigsberg.com/",
  "X-Website-Domain": "www.gigsberg.com",
  "sec-ch-ua": '"Not;A=Brand";v="99", "Google Chrome";v="151", "Chromium";v="151"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"macOS"',
  "sec-fetch-dest": "empty",
  "sec-fetch-mode": "cors",
  "sec-fetch-site": "same-site",
};

/**
 * Extract numeric Gigsberg event ID from a Gigsberg event URL.
 * e.g. "https://www.gigsberg.com/.../show-251478" → 251478
 */
export function extractEventId(eventUrl) {
  const match = eventUrl.match(/show-(\d+)/);
  return match ? parseInt(match[1], 10) : null;
}

/**
 * Section matching for Gigsberg listings.
 *
 * Gigsberg returns:
 *   item.category_name  — e.g. "Upper Tier", "Lower Tier", "Floor"
 *   item.block          — e.g. "C2", "A1", "116", or null
 *
 * User can select / specify:
 *   - A block code: "116", "C2", "Block 116"
 *   - A combined category + block: "Lower Tier › 116", "Lower Tier - 116", "Lower Tier 116"
 *   - A general category: "Lower Tier", "Upper Tier", "Floor"
 *
 * CRITICAL RULE:
 * Listings with item.block === null are unassigned / general category tickets.
 * They MUST NOT match when the user is searching for a specific block (e.g. 116),
 * because an unassigned ticket does not guarantee the requested block.
 *
 * @param {object} item - Listing object from Gigsberg API
 * @param {string[]} targetSections - Array of uppercased target section codes
 * @returns {boolean}
 */
function matchesSection(item, targetSections) {
  if (!targetSections || targetSections.length === 0) return true;

  const categoryName = (item.category_name || "").toUpperCase().trim();
  const block = (item.block || "").toUpperCase().trim();
  const cleanBlock = block.replace(/^(?:BLOCK|SECTION)\s+/i, "");

  const combinedDash = block ? `${categoryName} - ${block}` : categoryName;
  const combinedSpace = block ? `${categoryName} ${block}` : categoryName;
  const combinedArrow = block ? `${categoryName} › ${block}` : categoryName;

  for (const target of targetSections) {
    const t = target.toUpperCase().trim();
    const cleanTarget = t.replace(/^(?:BLOCK|SECTION)\s+/i, "");

    // 1. Direct block match: "116", "C2", "BLOCK 116"
    // (Only if the listing actually has a specified block!)
    if (block) {
      if (
        block === t ||
        cleanBlock === cleanTarget ||
        `BLOCK ${block}` === t ||
        `SECTION ${block}` === t
      ) {
        return true;
      }
    }

    // 2. Direct category match: "LOWER TIER", "UPPER TIER"
    // (User explicitly searched for the broad category)
    if (categoryName && categoryName === t) {
      return true;
    }

    // 3. Combined category + block match:
    // e.g. "Lower Tier › 116", "Lower Tier - 116", "Lower Tier 116", "Grada Inferior B1", "Grada Inferior 1 B1"
    if (block) {
      if (
        combinedDash === t ||
        combinedSpace === t ||
        combinedArrow === t ||
        combinedDash.replace(/\s+/g, " ") === t.replace(/\s+/g, " ")
      ) {
        return true;
      }
      const normalizedTarget = t.replace(/[-›>–—/]+/g, " ").replace(/\s+/g, " ").trim();
      const normalizedCombined = `${categoryName} ${block}`.replace(/\s+/g, " ").trim();
      if (normalizedTarget === normalizedCombined) {
        return true;
      }

      // Check if target ends with block code and prefix matches category
      // (e.g. target="GRADA INFERIOR B1" and category="Grada Inferior 1" with block="B1")
      for (const b of [block, cleanBlock]) {
        if (!b) continue;
        const bSuffix = ` ${b}`;
        if (normalizedTarget === b || normalizedTarget.endsWith(bSuffix)) {
          const prefix = normalizedTarget.endsWith(bSuffix)
            ? normalizedTarget.slice(0, normalizedTarget.length - bSuffix.length).trim()
            : "";
          if (!prefix) return true;

          const catClean = categoryName.replace(/[-›>–—/]+/g, " ").replace(/\s+/g, " ").trim();
          const catNoTrailingNum = catClean.replace(/\s+\d+$/, "").trim();
          const prefixNoTrailingNum = prefix.replace(/\s+\d+$/, "").trim();

          if (
            catClean === prefix ||
            catNoTrailingNum === prefix ||
            catClean === prefixNoTrailingNum ||
            catNoTrailingNum === prefixNoTrailingNum ||
            catClean.startsWith(prefix) ||
            prefix.startsWith(catNoTrailingNum)
          ) {
            return true;
          }
        }
      }
    }
  }

  return false;
}

/**
 * Fetch total stadium-wide tickets across all quantities (Quantity: Any).
 * Returns the absolute total ticket count matching FETCHER_CONTRACT.md rules.
 *
 * @param {number} eventId
 * @returns {Promise<number|null>}
 */
export async function fetchTotalTicketsAny(eventId) {
  try {
    const payload = {
      event_id: eventId,
      page: 1,
      per_page: 1,
      currency_code: "EUR",
    };

    const res = await fetch(`${GIGSBERG_API_BASE}/listings/external-search`, {
      method: "POST",
      headers: {
        ...API_HEADERS,
        Cookie: EVENTS_COOKIE,
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) return null;
    const data = await res.json();
    return data?.totalTickets ?? null;
  } catch {
    return null;
  }
}

/**
 * Fetch ALL Gigsberg ticket listings for a specific event and quantity.
 *
 * Paginates through all pages to ensure Floor/Middle sections
 * (which appear on later pages) are included.
 *
 * Listing pricing de kullanır (backend-scheduler.md §6.1): opsiyonlar verilmezse davranış aynıdır.
 *
 * @param {number} eventId - Gigsberg numeric event ID
 * @param {number|null} minSeats - Required consecutive seats (maps to number_of_tickets). null = adet filtresi yok
 * @param {object} [opts]
 * @param {number} [opts.maxPages=5] - En fazla okunacak sayfa
 * @param {boolean} [opts.includeTotalTickets=true] - Etkinlik geneli bilet sayısı için ek request
 * @returns {Promise<{items: Array, totalTickets: number}>}
 */
export async function fetchListings(eventId, minSeats, { maxPages = 5, includeTotalTickets = true } = {}) {
  const PER_PAGE = 500;
  const MAX_PAGES = maxPages; // 5 × 500 = 2500 items max (covers entire large stadiums in 1-2 calls)
  let allItems = [];
  let totalTickets = 0;

  // Run stadium-wide total tickets query in parallel with page 1
  const totalAnyPromise = includeTotalTickets ? fetchTotalTicketsAny(eventId) : Promise.resolve(null);

  for (let page = 1; page <= MAX_PAGES; page++) {
    const payload = {
      event_id: eventId,
      page,
      per_page: PER_PAGE,
      currency_code: "EUR",
      number_of_tickets: minSeats,
    };
    if (minSeats == null) delete payload.number_of_tickets;

    const res = await fetch(`${GIGSBERG_API_BASE}/listings/external-search`, {
      method: "POST",
      headers: {
        ...API_HEADERS,
        Cookie: EVENTS_COOKIE,
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      // If first page fails, throw. Otherwise, stop paginating.
      if (page === 1) {
        const text = await res.text().catch(() => "");
        throw new Error(`Gigsberg listings API returned ${res.status}: ${text.slice(0, 200)}`);
      }
      break;
    }

    const data = await res.json();
    const items = data?.listings?.items || [];

    if (page === 1) {
      const anyTotal = await totalAnyPromise;
      totalTickets = anyTotal ?? data?.totalTickets ?? 0;
    }

    if (items.length === 0) break;

    allItems = allItems.concat(items);

    // Stop if we got fewer items than requested (last page)
    if (items.length < PER_PAGE) break;
  }

  return { items: allItems, totalTickets };
}

/**
 * Fetch Gigsberg availability for an event.
 *
 * Key behaviors:
 * - number_of_tickets = minSeats → Gigsberg filters server-side (only returns
 *   listings that can provide minSeats consecutive seats).
 * - price = per-ticket price in EUR (including service/handling fees) → foundPrice = price × minSeats (EUR cents)
 * - section = null → evaluate all listings (best price across entire event)
 * - section = "Upper Tier" → only listings where category_name matches
 * - section = "C2" → only listings where block matches
 *
 * @param {object} opts
 * @param {string} opts.eventUrl - Full Gigsberg event URL (https://www.gigsberg.com/.../show-251478)
 * @param {string|null} opts.section - Target section code(s), comma-separated. null = all.
 * @param {number} opts.minSeats - Minimum consecutive seats needed
 * @param {number|null} opts.maxPrice - Max total price in EUR cents. null = no limit.
 * @returns {Promise<object>} FETCHER_CONTRACT-compatible result
 */
export async function fetchGigsbergAvailability({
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
      errorMessage: `Could not extract event ID from URL: ${eventUrl}`,
      errorCategory: "CONFIG_ERROR",
      retryable: false,
      latencyMs: Date.now() - start,
    };
  }

  // Parse target sections (comma or semicolon separated)
  const targetSections = section
    ? section
        .split(/[,;]+/)
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean)
    : null;

  const TAG = `[gigsberg:${eventId}]`;
  console.log(
    `${TAG} 🚀 Kontrol başlıyor — section=${section || "ALL"} minSeats=${minSeats} maxPrice=${
      maxPrice != null ? (maxPrice / 100).toFixed(2) + " EUR" : "∞"
    }`
  );

  try {
    const { items, totalTickets } = await fetchListings(eventId, minSeats);

    console.log(`${TAG}    ✓ ${items.length} listing döndü — toplam bilet: ${totalTickets}`);

    let bestMatch = null; // { totalPrice (EUR cents), perTicketPrice, block, categoryName, quantity }
    let sectionListings = 0;
    let hasAnyMatchingSection = false;
    const allMatchedSections = new Set();

    for (const item of items) {
      // Section filtering
      if (targetSections && !matchesSection(item, targetSections)) {
        continue;
      }

      sectionListings++;
      hasAnyMatchingSection = true;

      // Track matched section name for display
      const matchedSection = item.block || item.category_name || "Unknown";
      allMatchedSections.add(matchedSection);

      // Check quantity options if present (ensure minSeats consecutive seats can be purchased)
      if (
        Array.isArray(item.quantity_options) &&
        item.quantity_options.length > 0 &&
        !item.quantity_options.includes(minSeats)
      ) {
        continue;
      }
      if (item.quantity != null && item.quantity < minSeats) {
        continue;
      }

      // ── Price per ticket in EUR ──
      // Gigsberg API returns:
      // - item.price: Final per-ticket price including all service fees (buyer_fee + seller_fee + handling_fee).
      //               This matches the exact checkout charge.
      // - item.proceeds: Base seller ticket price before buyer service charges.
      // We prioritize item.price (or proceeds + fees) so checkout service fees are fully included.
      let perTicketEUR = item.price;
      if (perTicketEUR == null || perTicketEUR <= 0) {
        const feeSum = (item.buyer_fee || 0) + (item.seller_fee || 0) + (item.handling_fee || 0);
        perTicketEUR = (item.proceeds || 0) + feeSum;
      }
      if (perTicketEUR == null || perTicketEUR <= 0) {
        perTicketEUR = item.proceeds;
      }
      if (perTicketEUR == null || perTicketEUR <= 0) continue;

      // ── CRITICAL: foundPrice = per-ticket × minSeats (EUR cents) ──
      // FETCHER_CONTRACT: foundPrice must be total price for minSeats tickets.
      const totalPriceEURCents = Math.round(perTicketEUR * minSeats * 100);

      const sectionLabel = item.block ? `${item.category_name ? item.category_name + " - " : ""}${item.block}` : (item.category_name || "");
      if (!bestMatch || totalPriceEURCents < bestMatch.totalPrice) {
        bestMatch = {
          totalPrice: totalPriceEURCents,
          perTicketPrice: Math.round(perTicketEUR * 100),
          block: item.block || null,
          categoryName: item.category_name || null,
          sectionLabel,
          sections: new Set([sectionLabel]),
          quantity: item.quantity || minSeats,
        };
      } else if (bestMatch && totalPriceEURCents === bestMatch.totalPrice && sectionLabel) {
        bestMatch.sections.add(sectionLabel);
      }
    }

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
        placesCount: targetSections ? 0 : items.length,
        totalPlacesCount: totalTickets,
        foundSection: null,
        foundQuantity: null,
        gigsbergPrice: null,
        gigsbergCurrency: "EUR",
        latencyMs,
      };
    }

    // Sections matched — check price
    if (bestMatch) {
      const priceExceeded = maxPrice != null && bestMatch.totalPrice > maxPrice;
      const totalStr = `${(bestMatch.totalPrice / 100).toFixed(2)} EUR`;
      const perTicketStr = `${(bestMatch.perTicketPrice / 100).toFixed(2)} EUR`;
      const emoji = priceExceeded ? "💰" : "✅";
      const statusWord = priceExceeded ? "FİYAT AŞILDI" : "BULUNDU";

      console.log(
        `${TAG} ${emoji} Sonuç: ${statusWord} — toplam=${totalStr} ` +
        `(bilet başı=${perTicketStr} × ${minSeats}) ` +
        `section=${[...allMatchedSections].join(", ")} listings=${sectionListings} toplam=${totalTickets} (${elapsed}s)`
      );

      return {
        success: true,
        isAvailable: !priceExceeded,
        foundPrice: bestMatch.totalPrice,
        priceExceeded,
        placesCount: sectionListings,
        totalPlacesCount: totalTickets,
        foundSection: bestMatch.sections.size > 1 ? [...bestMatch.sections].join(", ") : (bestMatch.sectionLabel || [...allMatchedSections].join(", ")),
        foundQuantity: null,
        gigsbergPrice: bestMatch.totalPrice,
        gigsbergCurrency: "EUR",
        latencyMs,
      };
    }

    // Sections matched but no usable price
    console.log(
      `${TAG} 🔍 Sonuç: Section bulundu ama fiyat yok — listings=${sectionListings} toplam=${totalTickets} (${elapsed}s)`
    );
    return {
      success: true,
      isAvailable: false,
      foundPrice: null,
      priceExceeded: false,
      placesCount: sectionListings,
      totalPlacesCount: totalTickets,
      foundSection: [...allMatchedSections].join(", "),
      foundQuantity: null,
      gigsbergPrice: null,
      gigsbergCurrency: "EUR",
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    console.error(`${TAG} ❌ Hata: ${err.message} (${(latencyMs / 1000).toFixed(1)}s)`);
    return {
      success: false,
      errorMessage: err.message,
      errorCategory: "HTTP_ERROR",
      retryable: true,
      latencyMs,
    };
  }
}
