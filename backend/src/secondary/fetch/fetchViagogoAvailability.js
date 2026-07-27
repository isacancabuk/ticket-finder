import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { convert } from "../../shared/fxService.js";

/* ======================================================================
 * Cookie Loading — reuses SecondaryCookies.env (searchResultCookie)
 * ====================================================================== */
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const cookieFilePath = join(__dirname, "../../../SecondaryCookies.env");

let RESULT_COOKIE = "";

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
    if (key === "searchResultCookie") RESULT_COOKIE = val;
  }
} catch {
  // Cookies will be empty — fetches may fail
}

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
  Accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8,tr;q=0.7",
  "Cache-Control": "no-cache",
  Pragma: "no-cache",
  "sec-ch-ua":
    '"Not;A=Brand";v="8", "Chromium";v="150", "Google Chrome";v="150"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"macOS"',
  "sec-fetch-dest": "document",
  "sec-fetch-mode": "navigate",
  "sec-fetch-site": "same-origin",
  "sec-fetch-user": "?1",
};

/**
 * Sleep helper
 */
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Fetch Viagogo event page for a specific quantity and parse the
 * <script id="index-data"> JSON to extract listings.
 *
 * @param {string} eventUrl - Viagogo event URL
 * @param {number} quantity - Ticket quantity to check
 * @returns {Promise<{items: Array, buyerCurrency: string|null}>}
 */
async function fetchQuantityPage(eventUrl, quantity) {
  const url = new URL(eventUrl);
  url.searchParams.set("quantity", String(quantity));

  const res = await fetch(url.toString(), {
    headers: {
      ...BROWSER_HEADERS,
      Cookie: RESULT_COOKIE,
    },
    redirect: "follow",
  });

  if (!res.ok) {
    throw new Error(`Viagogo returned ${res.status} for quantity=${quantity}`);
  }

  const html = await res.text();

  // Extract <script id="index-data" type="application/json"> content
  const scriptMatch = html.match(
    /<script\s+id=["']index-data["'][^>]*>([\s\S]*?)<\/script>/i
  );

  if (!scriptMatch || !scriptMatch[1]) {
    throw new Error("Could not find index-data script. Cookies may be expired.");
  }

  let indexData;
  try {
    indexData = JSON.parse(scriptMatch[1]);
  } catch {
    throw new Error("Failed to parse index-data JSON");
  }

  const grid = indexData?.grid || indexData || {};
  const items = grid.items || [];
  const buyerCurrency =
    items.length > 0 ? items[0].buyerCurrencyCode || null : null;
  const totalCount = grid.totalCount ?? items.length;

  // Root level indexData has availableTickets (e.g. 285) and totalListings (e.g. 74)
  const availableTickets = indexData?.availableTickets ?? null;
  const totalListings = indexData?.totalListings ?? null;

  return { items, buyerCurrency, totalCount, availableTickets, totalListings };
}

/**
 * Fetch Viagogo availability for an event across multiple quantities.
 *
 * Checks quantity = minSeats through minSeats+3, with 1-second delays
 * between requests. If a match is found at any quantity, it's recorded.
 *
 * @param {object} opts
 * @param {string} opts.eventUrl - Full Viagogo event URL
 * @param {string|null} opts.section - Target section(s), comma-separated. null = all sections.
 * @param {number} opts.minSeats - Minimum consecutive seats needed
 * @param {number|null} opts.maxPrice - Max price per ticket in EUR cents. null = no limit.
 * @returns {Promise<object>} Fetcher contract-compatible result
 */
export async function fetchViagogoAvailability({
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

  // Parse target sections
  const targetSections = section
    ? section
        .split(/[\s,]+/)
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean)
    : null;

  // We'll check quantities: minSeats, minSeats+1, minSeats+2, minSeats+3
  const quantitiesToCheck = [];
  for (let q = minSeats; q <= minSeats + 3; q++) {
    quantitiesToCheck.push(q);
  }

  // Extract short event identifier for logs
  const eventIdMatch = eventUrl.match(/E-(\d+)/);
  const shortEvent = eventIdMatch ? `E-${eventIdMatch[1]}` : eventUrl.slice(-20);
  const TAG = `[viagogo:${shortEvent}]`;

  console.log(`${TAG} 🚀 Kontrol başlıyor — section=${section || "ALL"} minSeats=${minSeats} maxPrice=${maxPrice ?? "∞"}`);  
  console.log(`${TAG}    Kontrol edilecek quantity'ler: [${quantitiesToCheck.join(", ")}]`);

  let bestMatch = null; // { price (EUR cents), section, quantity, rawPrice, currency }
  let totalListings = 0;
  let sectionListings = 0; // Section-specific listing count
  let allMatchedSections = new Set();
  let hasAnyMatchingSection = false; // True if section+seats match exists (regardless of price)
  let buyerCurrency = null;

  try {
    for (let i = 0; i < quantitiesToCheck.length; i++) {
      const qty = quantitiesToCheck[i];

      // Add 1-second delay between requests (not before first)
      if (i > 0) {
        await sleep(1000);
      }

      console.log(`${TAG}    📡 quantity=${qty} kontrol ediliyor...`);

      let items, currency;
      try {
        const result = await fetchQuantityPage(eventUrl, qty);
        items = result.items;
        currency = result.buyerCurrency;
        if (currency) buyerCurrency = currency;

        // Every page's index-data contains root-level availableTickets (e.g. 285)
        // Capture it from the first successful response — no need for a separate quantity=0 request
        if (totalListings === 0) {
          totalListings = result.availableTickets ?? result.totalCount ?? result.items.length;
          console.log(`${TAG}    🎫 Toplam bilet: ${totalListings}`);
        }

        console.log(`${TAG}    ✓ quantity=${qty} → ${items.length} listing bulundu`);
      } catch (err) {
        console.warn(`${TAG}    ⚠ quantity=${qty} başarısız: ${err.message}`);
        continue; // Skip this quantity, try next
      }

      // Evaluate listings
      let sectionListingsForQty = 0;

      for (const item of items) {
        const sectionName = (
          item.sectionMapName || item.section || ""
        ).toUpperCase();

        // Section filter
        if (targetSections && !targetSections.includes(sectionName)) {
          continue;
        }

        // This item matches the target section(s)
        sectionListingsForQty++;
        hasAnyMatchingSection = true;
        allMatchedSections.add(sectionName);

        // rawPrice is per-ticket in buyerCurrencyCode (whole units, NOT cents)
        // e.g. rawPrice=14496 means 14,496 TRY
        const perTicketRaw = item.rawPrice;
        if (perTicketRaw == null) continue;

        // Convert to EUR cents for comparison
        // convert() works in cents, so multiply rawPrice by 100 first
        const perTicketCurrency = item.buyerCurrencyCode || "TRY";
        const perTicketEUR = await convert(
          perTicketRaw * 100,
          perTicketCurrency,
          "EUR"
        );

        if (perTicketEUR == null) continue;

        // Total price = per-ticket × quantity (user buys qty tickets)
        const totalPriceEUR = perTicketEUR * qty;

        // Check if this is a better match than what we have (compare total)
        if (!bestMatch || totalPriceEUR < bestMatch.totalPrice) {
          bestMatch = {
            totalPrice: totalPriceEUR,
            perTicketPrice: perTicketEUR,
            rawPrice: perTicketRaw,
            currency: perTicketCurrency,
            section: sectionName,
            quantity: qty,
          };
        }
      }

      // Track the max section-specific count across quantities
      if (sectionListingsForQty > sectionListings) {
        sectionListings = sectionListingsForQty;
      }
    }

    // Build result
    const latencyMs = Date.now() - start;
    const elapsed = (latencyMs / 1000).toFixed(1);

    // No matching section found at all
    if (!hasAnyMatchingSection) {
      console.log(`${TAG} 🔍 Sonuç: Section eşleşmesi yok — toplam=${totalListings} bilet (${elapsed}s)`);
      return {
        success: true,
        isAvailable: false,
        foundPrice: null,
        priceExceeded: false,
        placesCount: targetSections ? 0 : totalListings,
        totalPlacesCount: totalListings,
        foundSection: null,
        foundQuantity: null,
        viagogoPrice: null,
        viagogoCurrency: buyerCurrency,
        latencyMs,
      };
    }

    // Matching section found — check price
    if (bestMatch) {
      const priceExceeded =
        maxPrice != null && bestMatch.totalPrice > maxPrice;
      const totalStr = `${(bestMatch.totalPrice / 100).toFixed(2)} EUR`;
      const perTicketStr = `${(bestMatch.perTicketPrice / 100).toFixed(2)} EUR`;
      const emoji = priceExceeded ? "💰" : "✅";
      const statusWord = priceExceeded ? "FİYAT AŞILDI" : "BULUNDU";
      console.log(
        `${TAG} ${emoji} Sonuç: ${statusWord} — toplam=${totalStr} (bilet başı=${perTicketStr} × ${bestMatch.quantity}) ` +
        `section=${[...allMatchedSections].join(", ")} sectionListings=${sectionListings} toplam=${totalListings} (${elapsed}s)`
      );

      return {
        success: true,
        isAvailable: !priceExceeded,
        foundPrice: bestMatch.totalPrice,
        priceExceeded,
        placesCount: sectionListings,
        totalPlacesCount: totalListings,
        foundSection: [...allMatchedSections].join(", "),
        foundQuantity: bestMatch.quantity,
        viagogoPrice: bestMatch.totalPrice, // Total for all tickets in EUR cents
        viagogoCurrency: bestMatch.currency,
        latencyMs,
      };
    }

    // Sections matched but no price data
    console.log(`${TAG} 🔍 Sonuç: Section bulundu ama fiyat verisi yok — sectionListings=${sectionListings} toplam=${totalListings} (${elapsed}s)`);
    return {
      success: true,
      isAvailable: false,
      foundPrice: null,
      priceExceeded: false,
      placesCount: sectionListings,
      totalPlacesCount: totalListings,
      foundSection: [...allMatchedSections].join(", "),
      foundQuantity: null,
      viagogoPrice: null,
      viagogoCurrency: buyerCurrency,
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

