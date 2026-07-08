import { readFile } from "fs/promises";

const MAX_COOKIE_AGE_MS = 5 * 60 * 1000; // 5 dakika — health check only

// Proxy server URL — must match test-puppeteer.js (Resale harvester)
const PROXY_BASE_URL = "http://localhost:3848";

// Cache: aynı perfId için productId ve metadata tekrar çekilmesin
const metadataCache = new Map();

/**
 * Health-check: Verifies harvester is alive by checking cookie file freshness.
 * No longer reads cookies for API calls — those go through the proxy.
 * Throws if harvester appears to be down.
 */
async function checkHarvesterHealth() {
  let raw;
  try {
    raw = await readFile("fifa-cookies.json", "utf-8");
  } catch {
    throw new Error(
      "FIFA_COOKIE_MISSING: fifa-cookies.json dosyası bulunamadı. Lütfen FIFA Resale Harvester'ı çalıştırın.",
    );
  }

  let allCookies;
  try {
    allCookies = JSON.parse(raw);
  } catch (parseErr) {
    throw new Error(
      `FIFA_COOKIE_CORRUPTED: fifa-cookies.json parse edilemedi (${parseErr.message}).`,
    );
  }

  const resaleCookies = allCookies.resale;
  if (!resaleCookies || typeof resaleCookies !== "object") {
    throw new Error(
      `FIFA_COOKIE_MISSING: "resale" key'i için çerez bulunamadı.`,
    );
  }

  const age = Date.now() - (resaleCookies._harvestedAt || 0);
  if (age > MAX_COOKIE_AGE_MS) {
    const ageMin = Math.round(age / 60000);
    const maxMin = MAX_COOKIE_AGE_MS / 60000;
    console.error(
      `\n${'═'.repeat(70)}`,
    );
    console.error(
      `[FIFA] 💀 FATAL: Cookie'ler ${ageMin} dakikadır refresh edilmedi (max ${maxMin} dk).`,
    );
    console.error(
      `[FIFA] 💀 Harvester çalışmıyor olabilir. Process sonlandırılıyor...`,
    );
    console.error(
      `${'═'.repeat(70)}\n`,
    );
    process.exit(1);
  }
}

/**
 * Fetches availability data from the Resale proxy server.
 *
 * @param {string} perfId
 * @param {string} productId
 * @returns {Promise<object>} - { status, data?, error? }
 */
async function fetchAvailabilityViaProxy(perfId, productId) {
  const url = `${PROXY_BASE_URL}/api/availability?perfId=${perfId}&productId=${productId}`;

  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  } catch (err) {
    if (err.cause?.code === "ECONNREFUSED" || err.message.includes("ECONNREFUSED") || err.message.includes("fetch failed")) {
      throw new Error(
        "FIFA_PROXY_DOWN: Proxy sunucusuna bağlanılamadı (localhost:3848). FIFA Resale Harvester çalışmıyor olabilir.",
      );
    }
    if (err.name === "TimeoutError") {
      throw new Error(
        "FIFA_PROXY_TIMEOUT: Proxy 30s timeout aştı.",
      );
    }
    throw err;
  }

  if (response.status === 200) {
    return { status: 200, data: await response.json() };
  }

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
 * Fetches metadata (productId, eventName, etc.) from the Resale proxy server.
 *
 * @param {string} perfId
 * @returns {Promise<object>} - { productId, eventName, eventDate, eventLocation }
 */
async function fetchMetadataViaProxy(perfId) {
  // Check cache first
  if (metadataCache.has(perfId)) {
    const cached = metadataCache.get(perfId);
    console.log(
      `[FIFA] ✅ Using cached metadata: productId=${cached.productId} eventName="${cached.eventName || "?"}"`,
    );
    return cached;
  }

  console.log(
    `[FIFA] 🔄 Phase: Fetching metadata via proxy (perfId=${perfId})`,
  );

  const url = `${PROXY_BASE_URL}/api/metadata?perfId=${perfId}`;

  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  } catch (err) {
    if (err.cause?.code === "ECONNREFUSED" || err.message.includes("ECONNREFUSED") || err.message.includes("fetch failed")) {
      throw new Error(
        "FIFA_PROXY_DOWN: Proxy sunucusuna bağlanılamadı. FIFA Resale Harvester çalışmıyor olabilir.",
      );
    }
    if (err.name === "TimeoutError") {
      throw new Error("FIFA_PROXY_TIMEOUT: Metadata proxy 30s timeout aştı.");
    }
    throw err;
  }

  if (response.status !== 200) {
    let errorBody = {};
    try { errorBody = await response.json(); } catch { /* ignore */ }

    if (response.status === 403) {
      throw new Error("FIFA_PAGE_ERROR: Metadata page DataDome tarafından engellendi (403).");
    }
    if (response.status === 503) {
      throw new Error(`FIFA_PROXY_NOT_READY: Browser resale sayfasında değil: ${errorBody.reason || "unknown"}`);
    }
    if (response.status === 422) {
      throw new Error("FIFA_PARSE_ERROR: productId sayfada bulunamadı. Oturum süresi dolmuş olabilir.");
    }
    throw new Error(`FIFA_PAGE_ERROR: Metadata proxy HTTP ${response.status} döndürdü`);
  }

  const metadata = await response.json();
  metadataCache.set(perfId, metadata);

  console.log(
    `[FIFA] ✅ Metadata fetched via proxy: productId=${metadata.productId} eventName="${metadata.eventName || "?"}" eventDate="${metadata.eventDate || "?"}"`,
  );

  return metadata;
}

/**
 * Parses a FIFA section string into individual category names.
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
 * Counts total available RESALE seats for a given category from areaBlocksAvailability.
 * Uses `availabilityResale` field (NOT `availability`) — resale sells secondary tickets.
 *
 * KEY DIFFERENCE FROM SHOP:
 *   Shop → uses `availability` (primary tickets)
 *   Resale → uses `availabilityResale` (secondary/resale tickets)
 *
 * @param {object} cat - The priceRangeCategory object
 * @param {object} areaBlocksAvailability - Map of blockId -> { availability, availabilityResale }
 * @returns {number} - Total available resale seats for this category
 */
function countAvailableSeats(cat, areaBlocksAvailability) {
  if (!areaBlocksAvailability || !cat.blocks) return 0;

  let total = 0;

  for (const block of cat.blocks) {
    const blockId = block.id?.toString();
    if (!blockId) continue;

    const blockAvail = areaBlocksAvailability[blockId];
    if (blockAvail && typeof blockAvail.availabilityResale === "number") {
      total += blockAvail.availabilityResale;
    }
  }

  return total;
}

/**
 * Evaluates FIFA RESALE availability data against query criteria.
 *
 * KEY DIFFERENCES FROM SHOP evaluator:
 *   1. Seat count: uses `availabilityResale` (not `availability`)
 *   2. Pricing: uses `seatPriceRanges.min / 10 * 1.15` (with 15% tax)
 *      Shop uses `cat.minPrice / 1000 * 100` (no tax)
 *   3. placesCount: sums `availabilityResale` across all blocks
 *
 * @param {object} data - Parsed availability API response
 * @param {object} opts
 * @param {string|null} opts.section - Category name(s) to match, null = any category (broad mode)
 * @param {number} opts.minSeats - Minimum available seats required
 * @param {number|null} opts.maxPrice - Max per-ticket price in cents (USD), null = no limit
 * @param {string} [opts.logPrefix="[FIFA]"] - Log prefix for grouped logging
 * @returns {{ isAvailable: boolean, foundPrice: number|null, foundSection: string|null, priceExceeded: boolean, placesCount: number }}
 */
export function evaluateFIFACategories(data, { section, minSeats = 1, maxPrice, logPrefix = "[FIFA]" }) {
  const categories = data.priceRangeCategories || [];
  const isBroadMode = !section;

  // Calculate absolute total available tickets (unfiltered)
  // Uses `availabilityResale` (resale) NOT `availability` (primary)
  let placesCount = 0;
  if (Array.isArray(categories)) {
    for (const cat of categories) {
      const catAreaBlocks = cat.areaBlocksAvailability || {};
      for (const blockId of Object.keys(catAreaBlocks)) {
        const blockAvail = catAreaBlocks[blockId];
        if (blockAvail && typeof blockAvail.availabilityResale === "number") {
          placesCount += blockAvail.availabilityResale;
        }
      }
    }
  }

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

    if (targetCategoryNames) {
      if (!targetCategoryNames.includes(catNameEN.toLowerCase())) {
        continue;
      }
    }

    // MinSeats check via category-level areaBlocksAvailability (RESALE only)
    const catAreaBlocks = cat.areaBlocksAvailability || {};
    const totalSeats = countAvailableSeats(cat, catAreaBlocks);

    // RESALE pricing: seatPriceRanges with 15% tax
    // KEY DIFFERENCE: Shop uses cat.minPrice / 1000 * 100 (no tax)
    const catId = cat.id?.toString();
    const seatPriceRanges =
      data.seatMapPriceRanges?.seatPriceRangesBySeatCat?.[catId];

    let priceCents = null;

    if (seatPriceRanges?.min != null) {
      const basePrice = seatPriceRanges.min / 10;
      priceCents = Math.round(basePrice * 1.15);
    }

    console.log(
      `${logPrefix}   📊 "${catNameEN}": ${totalSeats} resale seats, price=${priceCents ?? "N/A"} cents (minSeats=${minSeats}, maxPrice=${maxPrice ?? "none"})`,
    );

    if (totalSeats < minSeats) {
      console.log(`${logPrefix}      ↳ skipped (not enough seats)`);
      continue;
    }

    if (priceCents == null) {
      console.log(`${logPrefix}      ↳ skipped (no price data)`);
      continue;
    }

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

  if (isAvailable) {
    priceExceeded = false;
  }

  let foundSection = null;
  if (isAvailable && cheapestPriceCategories.length > 0) {
    foundSection = cheapestPriceCategories.join(", ");
  } else if (!isAvailable && priceExceeded && cheapestExceededCategories.length > 0) {
    foundSection = cheapestExceededCategories.join(", ");
  }

  const displayPrice = isAvailable ? cheapestMatchingPrice : (priceExceeded ? cheapestExceededPrice : cheapestMatchingPrice);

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
 * Checks ticket availability on FIFA WC26 Resale via the browser proxy.
 * Resale-only — shop variant is handled by fetch-fifa-shop.js.
 *
 * @param {object} opts
 * @param {string} opts.eventId - perfId from URL
 * @param {string|null} opts.section - Category name (EN) to match, null = any category
 * @param {number} opts.minSeats - Minimum available seats required
 * @param {number|null} opts.maxPrice - Max per-ticket price in cents (USD), null = no limit
 * @param {string} opts.variant - Must be "resale" (enforced)
 * @param {string|null} opts.productId - Pre-cached productId from DB
 * @param {string|null} opts.dbEventName - Event name from DB
 * @param {object|null} opts._sharedData - Pre-fetched availability data for grouped execution.
 * @returns {Promise<object>}
 */
export async function fetchFIFA({
  eventId,
  section,
  minSeats = 1,
  maxPrice,
  variant = "resale",
  productId: cachedProductId = null,
  dbEventName = null,
  _sharedData = null,
}) {
  const start = Date.now();
  const perfId = eventId;

  // ── Grouped execution: skip all HTTP calls, just evaluate ──
  if (_sharedData) {
    console.log(
      `[FIFA] 🔗 Using shared availability data for evaluation (perfId=${perfId} section=${section || "ALL"})`,
    );

    const evalResult = evaluateFIFACategories(_sharedData.data, {
      section,
      minSeats,
      maxPrice,
    });

    console.log(
      `[FIFA] ✅ Shared evaluation: available=${evalResult.isAvailable} price=${evalResult.foundPrice} ` +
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

  // ── Phase: Variant enforcement ──
  if (variant !== "resale") {
    console.error(
      `[FIFA] ❌ Variant "${variant}" is not supported — FIFA is resale-only`,
    );
    return {
      success: false,
      errorMessage: `FIFA_VARIANT_ERROR: Only "resale" variant is supported, got: "${variant}"`,
      errorCategory: "CONFIG_ERROR",
      retryable: false,
      latencyMs: Date.now() - start,
    };
  }

  // ── Phase: Health check — is the harvester alive? ──
  console.log(`[FIFA] 🔄 Phase: Checking harvester health`);
  try {
    await checkHarvesterHealth();
  } catch (err) {
    console.error(`[FIFA] ❌ Harvester health check failed: ${err.message}`);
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

    const GENERIC_EVENT_NAMES = new Set([
      null, undefined, "", "FIFA Event", "Unknown Event",
    ]);
    const needsEventName = GENERIC_EVENT_NAMES.has(dbEventName);

    if (productId && !needsEventName) {
      console.log(
        `[FIFA] ➕ Using DB-cached productId=${productId} — skipping metadata fetch`,
      );
      if (metadataCache.has(perfId)) {
        const cached = metadataCache.get(perfId);
        eventName = cached.eventName;
        eventDate = cached.eventDate;
      }
      if (!eventName && dbEventName) {
        eventName = dbEventName;
      }
    } else {
      if (productId && needsEventName) {
        console.log(
          `[FIFA] 🔄 productId=${productId} is cached but eventName is missing/generic ("${dbEventName || "null"}") — fetching metadata to populate name`,
        );
      }
      const metadata = await fetchMetadataViaProxy(perfId);
      if (!productId) {
        productId = metadata.productId;
      }
      eventName = metadata.eventName;
      eventDate = metadata.eventDate;

      // Wait 3-6s after metadata fetch before availability call
      const metaGapMs = 3000 + Math.random() * 3000;
      console.log(
        `[FIFA] ⏳ Metadata fetched — waiting ${(metaGapMs / 1000).toFixed(1)}s before availability API call`,
      );
      await new Promise((r) => setTimeout(r, metaGapMs));
    }

    // ── Phase: Availability API call via proxy ──
    console.log(
      `[FIFA] 🔄 Phase: Calling availability API via proxy (perfId=${perfId} productId=${productId})`,
    );

    const proxyResult = await fetchAvailabilityViaProxy(perfId, productId);

    if (proxyResult.status === 403) {
      console.warn(
        `[FIFA] ⚠️ Availability API 403 via proxy — DataDome block. Session may need recovery.`,
      );
      return {
        success: false,
        errorMessage: `FIFA_AVAIL_403: Availability API blocked (403 via proxy)`,
        errorCategory: "FIFA_TEMP_403",
        httpStatus: 403,
        retryable: true,
        _fifaAvail403: true,
        latencyMs: Date.now() - start,
        _extractedProductId: productId,
      };
    }

    if (proxyResult.status === 503) {
      console.warn(
        `[FIFA] ⚠️ Proxy returned 503 — browser not ready: ${proxyResult.reason || "unknown"}`,
      );
      return {
        success: false,
        errorMessage: `FIFA_PROXY_NOT_READY: ${proxyResult.reason || "Browser not on resale domain"}`,
        errorCategory: "FIFA_TEMP_403",
        retryable: true,
        _fifaAvail403: true,
        latencyMs: Date.now() - start,
        _extractedProductId: productId,
      };
    }

    if (proxyResult.status === 502) {
      console.warn(
        `[FIFA] ⚠️ Proxy returned 502 — browser session dead`,
      );
      return {
        success: false,
        errorMessage: `FIFA_PROXY_DEAD: Browser session is dead`,
        errorCategory: "FIFA_TEMP_403",
        retryable: true,
        _fifaAvail403: true,
        latencyMs: Date.now() - start,
        _extractedProductId: productId,
      };
    }

    if (proxyResult.status !== 200) {
      console.error(
        `[FIFA] ❌ Proxy returned unexpected status: ${proxyResult.status}`,
      );
      return {
        success: false,
        errorMessage: `FIFA_PROXY_ERROR: Proxy returned HTTP ${proxyResult.status}`,
        errorCategory: "HTTP_ERROR",
        httpStatus: proxyResult.status,
        retryable: true,
        latencyMs: Date.now() - start,
        _extractedProductId: productId,
      };
    }

    // ── Phase: Process priceRangeCategories ──
    const data = proxyResult.data;

    const evalResult = evaluateFIFACategories(data, {
      section,
      minSeats,
      maxPrice,
    });

    const latencyMs = Date.now() - start;

    console.log(
      `[FIFA] ✅ Availability via proxy: available=${evalResult.isAvailable} price=${evalResult.foundPrice} ` +
      `foundSection="${evalResult.foundSection || "none"}" priceExceeded=${evalResult.priceExceeded} (${latencyMs}ms)`,
    );

    return {
      success: true,
      ...evalResult,
      eventName,
      eventDate,
      latencyMs,
      _extractedProductId: productId,
      // Shared payload for grouped execution
      _sharedPayload: { data, productId, eventName, eventDate },
    };
  } catch (err) {
    if (
      err.message.includes("FIFA_PAGE_ERROR") ||
      err.message.includes("FIFA_PARSE_ERROR")
    ) {
      metadataCache.delete(perfId);
    }

    console.error(`[FIFA] ❌ Unexpected error: ${err.message}`);

    const isProxyError = err.message.includes("FIFA_PROXY_");
    return {
      success: false,
      errorMessage: err.message,
      errorCategory: isProxyError ? "FIFA_TEMP_403" : (err.message.startsWith("FIFA_") ? "SCRAPING_ERROR" : "UNKNOWN"),
      retryable: true,
      _fifaAvail403: isProxyError,
      latencyMs: Date.now() - start,
    };
  }
}
