import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { convert } from "../../shared/fxService.js";

/* ======================================================================
 * Cookie Loading — SecondaryCookies.env (vividCookies)
 * ====================================================================== */
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const cookieFilePath = join(__dirname, "../../../SecondaryCookies.env");

let VIVID_COOKIE = "";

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
    if (key === "vividCookies") VIVID_COOKIE = val;
  }
} catch {
  // Cookies will be empty — fetches may fail if required
}

const VIVID_BASE = "https://www.vividseats.com";

// Vivid Seats checkout tax multiplier (~4.05% US Sales Tax added at checkout step)
const VIVID_TAX_MULTIPLIER = 1.0405;

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36",
  Accept: "application/json",
  "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8,tr;q=0.7",
  "Accept-Encoding": "gzip, deflate, br, zstd",
  "Brand-Name": "vs",
  "Cache-Control": "no-cache",
  Pragma: "no-cache",
  Referer: "https://www.vividseats.com/",
};

/**
 * Extract production ID from a Vivid Seats event URL.
 * e.g. "https://www.vividseats.com/.../production/7154934" → "7154934"
 */
function extractProductionId(eventUrl) {
  if (!eventUrl) return null;
  const prodMatch = eventUrl.match(/\/production\/(\d+)/);
  if (prodMatch) return prodMatch[1];
  const idMatch = eventUrl.match(/[?&]id=(\d+)/);
  return idMatch ? idMatch[1] : null;
}

/**
 * Section matching logic for Vivid Seats ticket listings.
 */
function matchesSection(item, targetSections, groupMap) {
  if (!targetSections || targetSections.length === 0) return true;

  const sName = (item.sectionName || item.s || "").toUpperCase().trim();
  const gName = (groupMap.get(String(item.c)) || "").toUpperCase().trim();

  for (const target of targetSections) {
    if (!target) continue;

    // 1. Direct match
    if (sName === target || gName === target) return true;

    // 2. Contains match
    if (sName.includes(target) || (gName && gName.includes(target))) return true;

    // 3. Clean leading prefixes like "SECTION ", "SECTOR ", "BLOCK ", "VAK "
    const targetClean = target.replace(/^(SECTION|SECTOR|BLOCK|VAK)\s+/, "").trim();
    if (targetClean && targetClean !== "SECTION") {
      if (sName === targetClean || sName.includes(targetClean)) return true;
      const sNameClean = sName.replace(/^(SECTION|SECTOR|BLOCK|VAK)\s+/, "").trim();
      if (sNameClean === targetClean) return true;
    }
  }

  return false;
}

/**
 * Quantity / Seat Split matching logic for Vivid Seats listings.
 * Any listing with total available tickets >= minSeats is eligible.
 */
function matchesMinSeats(item, minSeats) {
  const qty = parseInt(item.q || item.quantity || "0", 10);
  return qty >= minSeats;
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

  const listingsUrl = `${VIVID_BASE}/hermes/api/v1/listings?productionId=${productionId}&currency=USD`;

  try {
    const headers = { ...BROWSER_HEADERS, Referer: eventUrl };
    if (VIVID_COOKIE) {
      headers["Cookie"] = VIVID_COOKIE;
    }

    const res = await fetch(listingsUrl, { method: "GET", headers });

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
      if (!matchesMinSeats(t, minSeats)) continue;

      matchedListingsCount++;
      const sName = t.sectionName || t.s || "Unknown";
      matchedSectionNames.add(sName);

      // Price per ticket in native currency (aip = all-in price, p = price)
      const perTicketPrice = parseFloat(t.aip || t.p || "0");
      if (perTicketPrice <= 0) continue;

      const totalGroupPriceNative = perTicketPrice * minSeats * VIVID_TAX_MULTIPLIER;
      const totalGroupPriceNativeCents = Math.round(totalGroupPriceNative * 100);

      // Convert to EUR cents for uniform maxPrice & profit calculations
      const totalPriceEurCents = await convert(
        totalGroupPriceNativeCents,
        "USD",
        "EUR"
      );

      if (!bestMatch || totalPriceEurCents < bestMatch.totalPriceEurCents) {
        bestMatch = {
          totalPriceEurCents,
          perTicketPrice,
          sectionName: sName,
          row: t.row || t.r || null,
        };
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
        vividPrice: null,
        vividCurrency: "EUR",
        latencyMs,
      };
    }

    const priceExceeded = maxPrice != null && bestMatch.totalPriceEurCents > maxPrice;
    const totalStr = `${(bestMatch.totalPriceEurCents / 100).toFixed(2)} EUR`;
    const emoji = priceExceeded ? "💰" : "✅";
    const statusWord = priceExceeded ? "PRICE EXCEEDED" : "FOUND";

    console.log(
      `${TAG} ${emoji} Result: ${statusWord} — total=${totalStr} (minSeats=${minSeats}) ` +
        `section=${[...matchedSectionNames].join(", ")} matched=${matchedListingsCount} totalTickets=${totalTickets} (${elapsed}s)`
    );

    return {
      success: true,
      isAvailable: !priceExceeded,
      foundPrice: bestMatch.totalPriceEurCents,
      priceExceeded,
      placesCount: targetSections.length > 0 ? matchedListingsCount : totalTickets,
      totalPlacesCount: totalTickets,
      foundSection: [...matchedSectionNames].join(", "),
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
