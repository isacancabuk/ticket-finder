import { readFile } from "fs/promises";

const MAX_COOKIE_AGE_MS = 5 * 60 * 1000; // 5 dakika — health check only

// Proxy server URL — must match fifa-shop-harvester.js
const PROXY_BASE_URL = "http://localhost:3847";

// Cache: aynı perfId için productId ve metadata tekrar çekilmesin
// Resale cache'inden tamamen bağımsız
const shopMetadataCache = new Map();

/**
 * Health-check: Verifies harvester is alive by checking cookie file freshness.
 * No longer reads cookies for API calls — those go through the proxy.
 * Throws if harvester appears to be down.
 */
async function checkHarvesterHealth() {
  let raw;
  try {
    raw = await readFile("fifa-shop-cookies.json", "utf-8");
  } catch {
    throw new Error(
      "FIFA_SHOP_HARVESTER_DOWN: fifa-shop-cookies.json dosyası bulunamadı. Lütfen FIFA Shop Harvester'ı çalıştırın.",
    );
  }

  let allCookies;
  try {
    allCookies = JSON.parse(raw);
  } catch (parseErr) {
    throw new Error(
      `FIFA_SHOP_COOKIE_CORRUPTED: fifa-shop-cookies.json parse edilemedi (${parseErr.message}).`,
    );
  }

  const shopCookies = allCookies.shop;
  if (!shopCookies || typeof shopCookies !== "object") {
    throw new Error(
      `FIFA_SHOP_HARVESTER_DOWN: "shop" key'i için çerez bulunamadı.`,
    );
  }

  const age = Date.now() - (shopCookies._harvestedAt || 0);
  if (age > MAX_COOKIE_AGE_MS) {
    const ageMin = Math.round(age / 60000);
    const maxMin = MAX_COOKIE_AGE_MS / 60000;
    console.error(
      `\n${'═'.repeat(70)}`,
    );
    console.error(
      `[FIFA-SHOP] 💀 FATAL: Cookie'ler ${ageMin} dakikadır refresh edilmedi (max ${maxMin} dk).`,
    );
    console.error(
      `[FIFA-SHOP] 💀 Harvester çalışmıyor olabilir. Process sonlandırılıyor...`,
    );
    console.error(
      `${'═'.repeat(70)}\n`,
    );
    process.exit(1);
  }
}

/**
 * Fetches availability data from the FIFA Shop proxy server.
 *
 * @param {string} perfId
 * @param {string} productId
 * @returns {Promise<object>} - Parsed JSON response from the availability API
 */
async function fetchAvailabilityViaProxy(perfId, productId) {
  const url = `${PROXY_BASE_URL}/api/availability?perfId=${perfId}&productId=${productId}`;

  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  } catch (err) {
    // Connection refused = harvester not running
    if (err.cause?.code === "ECONNREFUSED" || err.message.includes("ECONNREFUSED") || err.message.includes("fetch failed")) {
      throw new Error(
        "FIFA_SHOP_PROXY_DOWN: Proxy sunucusuna bağlanılamadı (localhost:3847). FIFA Shop Harvester çalışmıyor olabilir.",
      );
    }
    if (err.name === "TimeoutError") {
      throw new Error(
        "FIFA_SHOP_PROXY_TIMEOUT: Proxy 30s timeout aştı.",
      );
    }
    throw err;
  }

  if (response.status === 200) {
    return { status: 200, data: await response.json() };
  }

  // Parse error body
  let errorBody = {};
  try {
    errorBody = await response.json();
  } catch {
    // Non-JSON error response
  }

  if (response.status === 403) {
    return { status: 403, error: errorBody.error || "DATADOME_BLOCKED" };
  }
  if (response.status === 503) {
    return { status: 503, error: errorBody.error || "BROWSER_NOT_READY", reason: errorBody.reason };
  }
  if (response.status === 502) {
    return { status: 502, error: errorBody.error || "BROWSER_DEAD" };
  }

  return { status: response.status, error: errorBody.error || `HTTP_${response.status}` };
}

/**
 * Fetches metadata (productId, eventName, etc.) from the FIFA Shop proxy server.
 *
 * @param {string} perfId
 * @returns {Promise<object>} - { productId, eventName, eventDate, eventLocation }
 */
async function fetchMetadataViaProxy(perfId) {
  // Check cache first
  if (shopMetadataCache.has(perfId)) {
    const cached = shopMetadataCache.get(perfId);
    console.log(
      `[FIFA-SHOP] ✅ Using cached metadata: productId=${cached.productId} eventName="${cached.eventName || "?"}"`,
    );
    return cached;
  }

  console.log(
    `[FIFA-SHOP] 🔄 Phase: Fetching metadata via proxy (perfId=${perfId})`,
  );

  const url = `${PROXY_BASE_URL}/api/metadata?perfId=${perfId}`;

  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  } catch (err) {
    if (err.cause?.code === "ECONNREFUSED" || err.message.includes("ECONNREFUSED") || err.message.includes("fetch failed")) {
      throw new Error(
        "FIFA_SHOP_PROXY_DOWN: Proxy sunucusuna bağlanılamadı. FIFA Shop Harvester çalışmıyor olabilir.",
      );
    }
    if (err.name === "TimeoutError") {
      throw new Error("FIFA_SHOP_PROXY_TIMEOUT: Metadata proxy 30s timeout aştı.");
    }
    throw err;
  }

  if (response.status !== 200) {
    let errorBody = {};
    try { errorBody = await response.json(); } catch { /* ignore */ }

    if (response.status === 403) {
      throw new Error("FIFA_SHOP_PAGE_ERROR: Metadata page DataDome tarafından engellendi (403).");
    }
    if (response.status === 503) {
      throw new Error(`FIFA_SHOP_PROXY_NOT_READY: Browser shop sayfasında değil: ${errorBody.reason || "unknown"}`);
    }
    if (response.status === 422) {
      throw new Error("FIFA_SHOP_PARSE_ERROR: productId sayfada bulunamadı. Oturum süresi dolmuş olabilir.");
    }
    throw new Error(`FIFA_SHOP_PAGE_ERROR: Metadata proxy HTTP ${response.status} döndürdü`);
  }

  const metadata = await response.json();
  shopMetadataCache.set(perfId, metadata);

  console.log(
    `[FIFA-SHOP] ✅ Metadata fetched via proxy: productId=${metadata.productId} eventName="${metadata.eventName || "?"}" eventDate="${metadata.eventDate || "?"}"`,
  );

  return metadata;
}

/**
 * Parses a FIFA section string into individual category names.
 * Same logic as resale — FIFA categories are the same across shop and resale.
 *
 * @param {string} sectionStr - Raw section string from DB
 * @returns {string[]} - Array of lowercase category names
 */
function parseFifaSectionString(sectionStr) {
  if (!sectionStr) return [];

  const categoryPattern = /(?:(?:front[\s,]+)?category[\s,]+\d|wheelchair)/gi;
  const matches = sectionStr.match(categoryPattern);
  if (matches && matches.length > 0) {
    return matches.map((m) => {
      let normalized = m.trim().toLowerCase();
      normalized = normalized.replace(/front[\s,]+category[\s,]+/i, "front category ");
      normalized = normalized.replace(/category[\s,]+/i, "category ");
      return normalized;
    });
  }

  return sectionStr
    .split(/[\s,]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
}

/**
 * Counts total available PRIMARY seats for a given category from areaBlocksAvailability.
 * Uses `availability` field (NOT `availabilityResale`) — shop sells primary tickets.
 *
 * @param {object} cat - The priceRangeCategory object
 * @param {object} areaBlocksAvailability - Map of blockId -> { availability, availabilityResale }
 * @returns {number} - Total available primary seats for this category
 */
function countAvailableSeats(cat, areaBlocksAvailability) {
  if (!areaBlocksAvailability || !cat.blocks) return 0;

  let total = 0;

  for (const block of cat.blocks) {
    const blockId = block.id?.toString();
    if (!blockId) continue;

    const blockAvail = areaBlocksAvailability[blockId];
    if (blockAvail && typeof blockAvail.availability === "number") {
      total += blockAvail.availability;
    }
  }

  return total;
}

/**
 * Evaluates FIFA Shop availability data against query criteria.
 * Extracted from fetchFIFAShop to enable grouped execution (single API call, multiple evaluations).
 *
 * Key differences from resale evaluator:
 *   - Uses `availability` field (not `availabilityResale`) for seat counts
 *   - Uses `cat.minPrice / 1000 * 100` for pricing (millicents → cents, NO tax)
 *   - placesCount sums `availability` across all blocks
 *
 * @param {object} data - Parsed availability API response
 * @param {object} opts
 * @param {string|null} opts.section - Category name(s) to match, null = any category (broad mode)
 * @param {number} opts.minSeats - Minimum available seats required
 * @param {number|null} opts.maxPrice - Max per-ticket price in cents (USD), null = no limit
 * @param {string} [opts.logPrefix="[FIFA-SHOP]"] - Log prefix for grouped logging
 * @returns {{ isAvailable: boolean, foundPrice: number|null, foundSection: string|null, priceExceeded: boolean, placesCount: number }}
 */
export function evaluateFIFAShopCategories(data, { section, minSeats = 1, maxPrice, logPrefix = "[FIFA-SHOP]" }) {
  const categories = data.priceRangeCategories || [];
  const isBroadMode = !section;

  // Calculate absolute total available tickets (unfiltered by category/minSeats)
  // Uses `availability` (primary) NOT `availabilityResale`
  let placesCount = 0;
  if (Array.isArray(categories)) {
    for (const cat of categories) {
      const catAreaBlocks = cat.areaBlocksAvailability || {};
      for (const blockId of Object.keys(catAreaBlocks)) {
        const blockAvail = catAreaBlocks[blockId];
        if (blockAvail && typeof blockAvail.availability === "number") {
          placesCount += blockAvail.availability;
        }
      }
    }
  }

  // Build target category names for multi-category matching
  const targetCategoryNames = isBroadMode
    ? null
    : parseFifaSectionString(section);

  let isAvailable = false;
  let cheapestMatchingPrice = null;
  let priceExceeded = false;
  let cheapestPriceCategories = [];
  let cheapestExceededCategories = [];
  let cheapestExceededPrice = null;

  console.log(
    `${logPrefix} 📋 Processing ${categories.length} categories (targets: ${isBroadMode ? "ALL (broad mode)" : targetCategoryNames.join(", ")})`,
  );

  for (const cat of categories) {
    const catNameEN = cat.name?.en || "";

    // Section filtering: match category name against target list (case-insensitive)
    if (targetCategoryNames) {
      if (!targetCategoryNames.includes(catNameEN.toLowerCase())) {
        continue;
      }
    }

    // MinSeats check via category-level areaBlocksAvailability (primary only)
    const catAreaBlocks = cat.areaBlocksAvailability || {};
    const totalSeats = countAvailableSeats(cat, catAreaBlocks);

    // Price extraction: shop uses cat.minPrice in millicents, NO tax added
    // e.g. minPrice: 735000 → 735000 / 1000 * 100 = 73500 cents ($735.00)
    let priceCents = null;

    if (cat.minPrice != null) {
      priceCents = Math.round(cat.minPrice / 1000 * 100);
    }

    console.log(
      `${logPrefix}   📊 "${catNameEN}": ${totalSeats} primary seats, price=${priceCents ?? "N/A"} cents (minSeats=${minSeats}, maxPrice=${maxPrice ?? "none"})`,
    );

    if (totalSeats < minSeats) {
      console.log(`${logPrefix}      ↳ skipped (not enough seats)`);
      continue;
    }

    if (priceCents == null) {
      console.log(`${logPrefix}      ↳ skipped (no price data)`);
      continue;
    }

    // Check price constraint and track cheapest
    if (!maxPrice || priceCents <= maxPrice) {
      if (cheapestMatchingPrice === null || priceCents < cheapestMatchingPrice) {
        cheapestMatchingPrice = priceCents;
        cheapestPriceCategories = [catNameEN];
        console.log(`${logPrefix}      ↳ ✅ NEW cheapest available price: ${priceCents} cents ("${catNameEN}")`);
      } else if (priceCents === cheapestMatchingPrice) {
        cheapestPriceCategories.push(catNameEN);
        console.log(`${logPrefix}      ↳ ✅ TIED cheapest available price: ${priceCents} cents ("${catNameEN}")`);
      } else {
        console.log(`${logPrefix}      ↳ available but not cheapest (${priceCents} > ${cheapestMatchingPrice})`);
      }
      isAvailable = true;
    } else {
      if (cheapestExceededPrice === null || priceCents < cheapestExceededPrice) {
        cheapestExceededPrice = priceCents;
        cheapestExceededCategories = [catNameEN];
      } else if (priceCents === cheapestExceededPrice) {
        cheapestExceededCategories.push(catNameEN);
      }
      priceExceeded = true;
      console.log(`${logPrefix}      ↳ ⚠️ price exceeded (${priceCents} > maxPrice ${maxPrice})`);
    }
  }

  // If we found tickets at acceptable price, override priceExceeded
  if (isAvailable) {
    priceExceeded = false;
  }

  // Determine the foundSection string
  let foundSection = null;
  if (isAvailable && cheapestPriceCategories.length > 0) {
    foundSection = cheapestPriceCategories.join(", ");
  } else if (!isAvailable && priceExceeded && cheapestExceededCategories.length > 0) {
    foundSection = cheapestExceededCategories.join(", ");
  }

  const displayPrice = isAvailable ? cheapestMatchingPrice : (priceExceeded ? cheapestExceededPrice : cheapestMatchingPrice);

  // Summary log
  if (cheapestPriceCategories.length > 1) {
    console.log(
      `${logPrefix} 🔗 ${cheapestPriceCategories.length} categories TIED at minimum price ${cheapestMatchingPrice}: ${cheapestPriceCategories.join(", ")}`,
    );
  }

  return {
    isAvailable,
    foundPrice: displayPrice,
    foundSection,
    priceExceeded: !isAvailable && priceExceeded,
    placesCount,
  };
}

/**
 * Checks ticket availability on FIFA WC26 Shop via the browser proxy.
 * Shop-only — resale variant is handled by fetch-fifa.js.
 *
 * NOTE: This function handles ALL sections in a single API call.
 * The section parameter filters which category to check in the response.
 *
 * @param {object} opts
 * @param {string} opts.eventId - perfId from URL
 * @param {string|null} opts.section - Category name (EN) to match, null = any category
 * @param {number} opts.minSeats - Minimum available seats required
 * @param {number|null} opts.maxPrice - Max per-ticket price in cents (USD), null = no limit
 * @param {string|null} opts.productId - Pre-cached productId from DB (skips metadata page fetch)
 * @param {string|null} opts.dbEventName - Event name from DB (skips metadata page fetch if present)
 * @param {object|null} opts._sharedData - Pre-fetched availability data for grouped execution.
 *   When provided, skips all HTTP calls and goes straight to evaluation.
 * @returns {Promise<object>}
 */
export async function fetchFIFAShop({
  eventId,
  section,
  minSeats = 1,
  maxPrice,
  productId: cachedProductId = null,
  dbEventName = null,
  _sharedData = null,
}) {
  const start = Date.now();
  const perfId = eventId;

  // ── Grouped execution: skip all HTTP calls, just evaluate ──
  if (_sharedData) {
    console.log(
      `[FIFA-SHOP] 🔗 Using shared availability data for evaluation (perfId=${perfId} section=${section || "ALL"})`,
    );

    const evalResult = evaluateFIFAShopCategories(_sharedData.data, {
      section,
      minSeats,
      maxPrice,
    });

    console.log(
      `[FIFA-SHOP] ✅ Shared evaluation: available=${evalResult.isAvailable} price=${evalResult.foundPrice} ` +
      `foundSection="${evalResult.foundSection || "none"}" priceExceeded=${evalResult.priceExceeded} (${Date.now() - start}ms)`,
    );

    return {
      success: true,
      ...evalResult,
      eventName: _sharedData.eventName,
      eventDate: _sharedData.eventDate,
      latencyMs: Date.now() - start,
      _extractedProductId: _sharedData.productId,
    };
  }

  // ── Phase: Health check — is the harvester alive? ──
  console.log(`[FIFA-SHOP] 🔄 Phase: Checking harvester health`);
  try {
    await checkHarvesterHealth();
  } catch (err) {
    console.error(`[FIFA-SHOP] ❌ Harvester health check failed: ${err.message}`);
    return {
      success: false,
      errorMessage: err.message,
      errorCategory: "AUTH_ERROR",
      retryable: true,
      latencyMs: Date.now() - start,
    };
  }

  try {
    // ── Phase: Get productId ──
    let productId = cachedProductId;
    let eventName = null;
    let eventDate = null;

    // Generic/placeholder eventName values that should trigger a re-fetch
    const GENERIC_EVENT_NAMES = new Set([
      null, undefined, "", "FIFA Event", "FIFA Shop Event", "Unknown Event",
    ]);
    const needsEventName = GENERIC_EVENT_NAMES.has(dbEventName);

    if (productId && !needsEventName) {
      console.log(
        `[FIFA-SHOP] ➕ Using DB-cached productId=${productId} — skipping metadata fetch`,
      );
      if (shopMetadataCache.has(perfId)) {
        const cached = shopMetadataCache.get(perfId);
        eventName = cached.eventName;
        eventDate = cached.eventDate;
      }
      if (!eventName && dbEventName) {
        eventName = dbEventName;
      }
    } else {
      if (productId && needsEventName) {
        console.log(
          `[FIFA-SHOP] 🔄 productId=${productId} is cached but eventName is missing/generic ("${dbEventName || "null"}") — fetching metadata to populate name`,
        );
      }
      const metadata = await fetchMetadataViaProxy(perfId);
      if (!productId) {
        productId = metadata.productId;
      }
      eventName = metadata.eventName;
      eventDate = metadata.eventDate;

      // Wait 3-6s after metadata fetch before availability call (less than before since proxy handles timing)
      const metaGapMs = 3000 + Math.random() * 3000;
      console.log(
        `[FIFA-SHOP] ⏳ Metadata fetched — waiting ${(metaGapMs / 1000).toFixed(1)}s before availability API call`,
      );
      await new Promise((r) => setTimeout(r, metaGapMs));
    }

    // ── Phase: Availability API call via proxy ──
    console.log(
      `[FIFA-SHOP] 🔄 Phase: Calling availability API via proxy (perfId=${perfId} productId=${productId})`,
    );

    const proxyResult = await fetchAvailabilityViaProxy(perfId, productId);

    // Handle proxy error responses
    if (proxyResult.status === 403) {
      console.warn(
        `[FIFA-SHOP] ⚠️ Availability API 403 via proxy — DataDome block. Session may need recovery.`,
      );
      return {
        success: false,
        errorMessage: `FIFA_SHOP_AVAIL_403: Availability API blocked (403 via proxy)`,
        errorCategory: "FIFA_SHOP_TEMP_403",
        httpStatus: 403,
        retryable: true,
        _fifaShopAvail403: true,
        latencyMs: Date.now() - start,
        _extractedProductId: productId,
      };
    }

    if (proxyResult.status === 503) {
      console.warn(
        `[FIFA-SHOP] ⚠️ Proxy returned 503 — browser not ready: ${proxyResult.reason || "unknown"}`,
      );
      return {
        success: false,
        errorMessage: `FIFA_SHOP_PROXY_NOT_READY: ${proxyResult.reason || "Browser not on shop domain"}`,
        errorCategory: "FIFA_SHOP_TEMP_403",
        retryable: true,
        _fifaShopAvail403: true,
        latencyMs: Date.now() - start,
        _extractedProductId: productId,
      };
    }

    if (proxyResult.status === 502) {
      console.warn(
        `[FIFA-SHOP] ⚠️ Proxy returned 502 — browser session dead`,
      );
      return {
        success: false,
        errorMessage: `FIFA_SHOP_PROXY_DEAD: Browser session is dead`,
        errorCategory: "FIFA_SHOP_TEMP_403",
        retryable: true,
        _fifaShopAvail403: true,
        latencyMs: Date.now() - start,
        _extractedProductId: productId,
      };
    }

    if (proxyResult.status !== 200) {
      console.error(
        `[FIFA-SHOP] ❌ Proxy returned unexpected status: ${proxyResult.status}`,
      );
      return {
        success: false,
        errorMessage: `FIFA_SHOP_PROXY_ERROR: Proxy returned HTTP ${proxyResult.status}`,
        errorCategory: "HTTP_ERROR",
        httpStatus: proxyResult.status,
        retryable: true,
        latencyMs: Date.now() - start,
        _extractedProductId: productId,
      };
    }

    // ── Phase: Process priceRangeCategories ──
    const data = proxyResult.data;

    const evalResult = evaluateFIFAShopCategories(data, {
      section,
      minSeats,
      maxPrice,
    });

    const latencyMs = Date.now() - start;

    console.log(
      `[FIFA-SHOP] ✅ Availability via proxy: available=${evalResult.isAvailable} price=${evalResult.foundPrice} ` +
      `foundSection="${evalResult.foundSection || "none"}" priceExceeded=${evalResult.priceExceeded} (${latencyMs}ms)`,
    );

    return {
      success: true,
      ...evalResult,
      eventName,
      eventDate,
      latencyMs,
      _extractedProductId: productId,
      // Shared payload for grouped execution — siblings can reuse this data
      _sharedPayload: { data, productId, eventName, eventDate },
    };
  } catch (err) {
    // Clear metadata cache on page-level errors
    if (
      err.message.includes("FIFA_SHOP_PAGE_ERROR") ||
      err.message.includes("FIFA_SHOP_PARSE_ERROR")
    ) {
      shopMetadataCache.delete(perfId);
    }

    console.error(`[FIFA-SHOP] ❌ Unexpected error: ${err.message}`);

    // Proxy connection errors should be treated as soft temporary errors
    const isProxyError = err.message.includes("FIFA_SHOP_PROXY_");
    return {
      success: false,
      errorMessage: err.message,
      errorCategory: isProxyError ? "FIFA_SHOP_TEMP_403" : (err.message.startsWith("FIFA_SHOP_") ? "SCRAPING_ERROR" : "UNKNOWN"),
      retryable: true,
      _fifaShopAvail403: isProxyError,
      latencyMs: Date.now() - start,
    };
  }
}
