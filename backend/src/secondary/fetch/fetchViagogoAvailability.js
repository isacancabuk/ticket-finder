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
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/150.0.0.0",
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
 * Section matching logic for Viagogo listing items.
 * Handles "SECTION 104" vs "104" and flexible substring/prefix matching.
 */
function matchesSection(itemSection, targetSections) {
  if (!targetSections || targetSections.length === 0) return true;
  const itemUpper = (itemSection || "").toUpperCase().trim();
  if (!itemUpper) return false;

  for (const target of targetSections) {
    if (itemUpper === target) return true;
    if (itemUpper.includes(target)) return true;

    // Handle "SECTION 104" vs "104"
    const targetClean = target.replace(/^SECTION\s+/, "").trim();
    if (targetClean && (itemUpper === targetClean || itemUpper.includes(targetClean))) return true;

    const itemClean = itemUpper.replace(/^SECTION\s+/, "").trim();
    if (itemClean && (target === itemClean || target.includes(itemClean))) return true;
  }

  return false;
}

/**
 * Fetch Viagogo event page for a specific quantity (and optional sectionId filter)
 * and parse the <script id="index-data"> JSON to extract listings & venue map configuration.
 *
 * @param {string} eventUrl - Viagogo event URL
 * @param {number} quantity - Ticket quantity to check
 * @param {number|string|null} sectionId - Optional Viagogo sectionId to filter results on server
 * @returns {Promise<{items: Array, buyerCurrency: string|null, venueConfig: object|null, totalCount: number, availableTickets: number|null}>}
 */
async function fetchQuantityPage(eventUrl, quantity, sectionId = null) {
  const url = new URL(eventUrl);
  url.searchParams.set("quantity", String(quantity));
  if (sectionId) {
    url.searchParams.set("sections", String(sectionId));
  }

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

  const availableTickets = indexData?.availableTickets ?? null;
  const venueConfig =
    grid?.venueMapData?.venueConfiguration ||
    indexData?.grid?.venueMapData?.venueConfiguration ||
    indexData?.venueMapData?.venueConfiguration ||
    indexData?.venueConfiguration ||
    null;

  return { items, buyerCurrency, totalCount, availableTickets, venueConfig };
}

/**
 * Fetch Viagogo availability for an event across multiple quantities.
 *
 * Checks quantity = minSeats through minSeats+3, with 1-second delays
 * between requests. Dynamically maps target section names to Viagogo sectionId
 * to ensure deep section search even when the section is not in the top 10 cheapest.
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

  // Parse target sections (comma or semicolon separated)
  const targetSections = section
    ? section
        .split(/[,;]+/)
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean)
    : null;

  const quantitiesToCheck = [];
  for (let q = minSeats; q <= minSeats + 3; q++) {
    quantitiesToCheck.push(q);
  }

  // Extract short event identifier for logs
  const eventIdMatch = eventUrl.match(/E-(\d+)/);
  const shortEvent = eventIdMatch ? `E-${eventIdMatch[1]}` : eventUrl.slice(-20);
  const TAG = `[viagogo:${shortEvent}]`;

  console.log(
    `${TAG} 🚀 Kontrol başlıyor — section=${section || "ALL"} minSeats=${minSeats} maxPrice=${maxPrice ?? "∞"}`
  );
  console.log(`${TAG}    Kontrol edilecek quantity'ler: [${quantitiesToCheck.join(", ")}]`);

  let bestMatch = null;
  let totalListings = 0;
  let sectionListings = 0;
  let allMatchedSections = new Set();
  let hasAnyMatchingSection = false;
  let buyerCurrency = null;

  // Track resolved Viagogo sectionId for targeted server filtering
  let resolvedSectionId = null;
  let sectionMapBuilt = false;

  try {
    for (let i = 0; i < quantitiesToCheck.length; i++) {
      const qty = quantitiesToCheck[i];

      if (i > 0) {
        await sleep(1000);
      }

      console.log(`${TAG}    📡 quantity=${qty} kontrol ediliyor...`);

      let result;
      try {
        result = await fetchQuantityPage(eventUrl, qty, resolvedSectionId);
      } catch (err) {
        console.warn(`${TAG}    ⚠ quantity=${qty} başarısız: ${err.message}`);
        continue;
      }

      let items = result.items;
      if (result.buyerCurrency) buyerCurrency = result.buyerCurrency;

      if (totalListings === 0) {
        totalListings = result.availableTickets ?? result.totalCount ?? items.length;
        console.log(`${TAG}    🎫 Toplam bilet: ${totalListings}`);
      }

      // Try resolving sectionId from venueConfig if section is requested and not resolved yet
      if (targetSections && targetSections.length > 0 && !sectionMapBuilt && result.venueConfig) {
        sectionMapBuilt = true;
        const sectionIdMap = new Map();
        for (const entry of Object.values(result.venueConfig)) {
          if (entry.sectionName && entry.sectionId) {
            sectionIdMap.set(String(entry.sectionName).toUpperCase().trim(), entry.sectionId);
          }
        }

        // Collect ALL matching section IDs for multi-section targets (e.g. "Section 104, Section 105")
        const resolvedIds = new Set();
        for (const target of targetSections) {
          if (sectionIdMap.has(target)) {
            resolvedIds.add(sectionIdMap.get(target));
          } else {
            const cleaned = target.replace(/^SECTION\s+/, "").trim();
            if (cleaned && sectionIdMap.has(cleaned)) {
              resolvedIds.add(sectionIdMap.get(cleaned));
            }
          }
        }
        if (resolvedIds.size > 0) {
          resolvedSectionId = Array.from(resolvedIds).join(",");
        }

        // If sectionId resolved and initial fetch didn't pass it, re-fetch quantity page with sections=sectionId
        if (resolvedSectionId && !i) {
          console.log(`${TAG}    🎯 Section ID çözümlendi: ${resolvedSectionId} — Filtrelenmiş biletler çekiliyor...`);
          try {
            const reResult = await fetchQuantityPage(eventUrl, qty, resolvedSectionId);
            items = reResult.items;
            if (reResult.buyerCurrency) buyerCurrency = reResult.buyerCurrency;
          } catch (err) {
            console.warn(`${TAG}    ⚠ Section ID refetch başarısız: ${err.message}`);
          }
        }
      }

      console.log(`${TAG}    ✓ quantity=${qty} → ${items.length} listing bulundu`);

      // Evaluate listings
      let sectionListingsForQty = 0;

      for (const item of items) {
        const itemSection = item.sectionMapName || item.section || "";

        // Section filter
        if (targetSections && !matchesSection(itemSection, targetSections)) {
          continue;
        }

        sectionListingsForQty++;
        hasAnyMatchingSection = true;
        allMatchedSections.add(itemSection);

        const perTicketRaw = item.rawPrice;
        if (perTicketRaw == null) continue;

        const perTicketCurrency = item.buyerCurrencyCode || buyerCurrency || "TRY";
        const perTicketEUR = await convert(
          perTicketRaw * 100,
          perTicketCurrency,
          "EUR"
        );

        if (perTicketEUR == null) continue;

        const totalPriceEUR = perTicketEUR * qty;

        if (!bestMatch || totalPriceEUR < bestMatch.totalPrice) {
          bestMatch = {
            totalPrice: totalPriceEUR,
            perTicketPrice: perTicketEUR,
            rawPrice: perTicketRaw,
            currency: perTicketCurrency,
            section: itemSection,
            quantity: qty,
          };
        }
      }

      if (sectionListingsForQty > sectionListings) {
        sectionListings = sectionListingsForQty;
      }
    }

    // Build result
    const latencyMs = Date.now() - start;
    const elapsed = (latencyMs / 1000).toFixed(1);

    if (!hasAnyMatchingSection) {
      console.log(
        `${TAG} 🔍 Sonuç: Section eşleşmesi yok — toplam=${totalListings} bilet (${elapsed}s)`
      );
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
        viagogoCurrency: buyerCurrency || "EUR",
        latencyMs,
      };
    }

    if (bestMatch) {
      const priceExceeded = maxPrice != null && bestMatch.totalPrice > maxPrice;
      const totalStr = `${(bestMatch.totalPrice / 100).toFixed(2)} EUR`;
      const perTicketStr = `${(bestMatch.perTicketPrice / 100).toFixed(2)} EUR`;
      const emoji = priceExceeded ? "💰" : "✅";
      const statusWord = priceExceeded ? "FİYAT AŞILDI" : "BULUNDU";

      console.log(
        `${TAG} ${emoji} Sonuç: ${statusWord} — toplam=${totalStr} (bilet başı=${perTicketStr} × ${bestMatch.quantity}) ` +
          `section=${[...allMatchedSections].join(", ")} listings=${sectionListings} toplam=${totalListings} (${elapsed}s)`
      );

      return {
        success: true,
        isAvailable: !priceExceeded,
        foundPrice: bestMatch.totalPrice,
        priceExceeded,
        placesCount: sectionListings,
        totalPlacesCount: totalListings,
        foundSection: bestMatch.section || [...allMatchedSections].join(", "),
        foundQuantity: bestMatch.quantity,
        viagogoPrice: bestMatch.totalPrice,
        viagogoCurrency: bestMatch.currency,
        latencyMs,
      };
    }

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
      viagogoCurrency: buyerCurrency || "EUR",
      latencyMs,
    };
  } catch (err) {
    console.error(`${TAG} 💥 Hata:`, err.message);
    return {
      success: false,
      errorMessage: `Viagogo fetch error: ${err.message}`,
      errorCategory: "FETCH_ERROR",
      retryable: true,
      latencyMs: Date.now() - start,
    };
  }
}
