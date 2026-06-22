import { gotScraping } from "got-scraping";
import { readFile } from "fs/promises";

const MAX_COOKIE_AGE_MS = 5 * 60 * 1000; // 5 dakika

// Cache: aynı perfId için productId ve metadata tekrar çekilmesin
// Resale cache'inden tamamen bağımsız
const shopMetadataCache = new Map();

// ── Rate limiting (bağımsız — resale ile paylaşılmaz) ───────────────
const MIN_REQUEST_INTERVAL_MS = 15000; // İstekler arası minimum 15 saniye
let shopConsecutive403Count = 0;
let shopLastRequestTime = 0;

// Metadata keys written by the harvester — must never appear in Cookie header
const COOKIE_METADATA_KEYS = new Set(["_harvestedAt", "_readinessChecks"]);

/**
 * Enforces minimum 15s between requests. No cooldown, no jitter.
 * Independent from resale rate limiter.
 */
async function waitForRateLimit() {
  const now = Date.now();
  const elapsed = now - shopLastRequestTime;
  if (elapsed < MIN_REQUEST_INTERVAL_MS) {
    const waitMs = MIN_REQUEST_INTERVAL_MS - elapsed;
    console.log(
      `[FIFA-SHOP] ⏳ Rate limit: waiting ${(waitMs / 1000).toFixed(1)}s before next request`,
    );
    await new Promise((r) => setTimeout(r, waitMs));
  }

  shopLastRequestTime = Date.now();
  return { skip: false };
}

/**
 * Logs 403 but does NOT activate any cooldown (aggressive mode).
 */
function activateCooldown() {
  shopConsecutive403Count++;
  console.warn(
    `[FIFA-SHOP] ⚠️ 403 detected (${shopConsecutive403Count} consecutive) — NO cooldown (aggressive mode)`,
  );
}

/**
 * Resets consecutive 403 counter on successful response.
 */
function resetCooldownEscalation() {
  if (shopConsecutive403Count > 0) {
    console.log(
      `[FIFA-SHOP] ✅ Successful response — resetting consecutive 403 counter (was ${shopConsecutive403Count})`,
    );
    shopConsecutive403Count = 0;
  }
}

/**
 * Validates that the shop cookie map contains all critical cookies
 * required for a working FIFA shop session.
 *
 * @param {object} cookieMap - key/value map of cookies
 * @returns {{ valid: boolean, missing: string[] }}
 */
function validateShopCookies(cookieMap) {
  const missing = [];

  if (!cookieMap.datadome) missing.push("datadome");
  if (!cookieMap.STX_SESSION && !cookieMap.PKP_ID) missing.push("STX_SESSION/PKP_ID");
  if (!cookieMap.CACHE_PKP_TOKEN) missing.push("CACHE_PKP_TOKEN");

  // Check for any AcpAT cookie (shop variant — not necessarily *-Resale)
  const hasAuthCookie = Object.keys(cookieMap).some(
    (k) => k.startsWith("AcpAT"),
  );
  if (!hasAuthCookie) missing.push("AcpAT-* (any variant)");

  return { valid: missing.length === 0, missing };
}

/**
 * Reads cookies from fifa-shop-cookies.json.
 * Returns them as a Cookie header string.
 * Throws if the file is missing, cookies are too old,
 * or critical session cookies are missing.
 *
 * @returns {Promise<string>} - Cookie header string (name=value; name=value; ...)
 */
async function loadFifaShopCookies() {
  let raw;
  try {
    raw = await readFile("fifa-shop-cookies.json", "utf-8");
  } catch {
    throw new Error(
      "FIFA_SHOP_COOKIE_MISSING: fifa-shop-cookies.json dosyası bulunamadı. Lütfen FIFA Shop cookie harvester'ı çalıştırın.",
    );
  }

  // Safe JSON parse — handle corrupted or half-written files
  let allCookies;
  try {
    allCookies = JSON.parse(raw);
  } catch (parseErr) {
    throw new Error(
      `FIFA_SHOP_COOKIE_CORRUPTED: fifa-shop-cookies.json parse edilemedi (${parseErr.message}). Dosya yarım yazılmış olabilir.`,
    );
  }

  // Shop cookies are stored under "shop" key
  const shopCookies = allCookies.shop;
  if (!shopCookies || typeof shopCookies !== "object") {
    throw new Error(
      `FIFA_SHOP_COOKIE_MISSING: "shop" key'i için çerez bulunamadı. fifa-shop-cookies.json içinde ${Object.keys(allCookies).join(", ")} key'leri var.`,
    );
  }

  // Age check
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

  // Validate critical cookies are present
  const { valid, missing } = validateShopCookies(shopCookies);
  if (!valid) {
    console.error(
      `[FIFA-SHOP] ❌ Cookie validation failed — missing critical cookies: ${missing.join(", ")}`,
    );
    throw new Error(
      `FIFA_SHOP_COOKIE_INCOMPLETE: Shop session eksik — missing: ${missing.join(", ")}. Harvester çalışıyor mu kontrol edin.`,
    );
  }

  // Build cookie string — exclude metadata keys (never send as browser cookies)
  return Object.entries(shopCookies)
    .filter(([k]) => !COOKIE_METADATA_KEYS.has(k) && !k.startsWith("_"))
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

/**
 * Common headers for FIFA Shop requests, mimicking a real Chrome browser.
 */
function buildHeaders(
  cookieString,
  perfId,
  baseUrl = "https://fwc26-shop-usd.tickets.fifa.com",
) {
  const referer = perfId
    ? `${baseUrl}/secure/selection/event/seat/performance/${perfId}/lang/en`
    : `${baseUrl}/`;
  const hostFromUrl = new URL(baseUrl).hostname;
  return {
    Cookie: cookieString,
    "User-Agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36",
    Accept:
      "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
    "Accept-Encoding": "gzip, deflate, br",
    "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8,tr;q=0.7",
    Referer: referer,
    Origin: baseUrl,
    "X-Secutix-Host": hostFromUrl,
    "Sec-Ch-Ua":
      '"Chromium";v="148", "Google Chrome";v="148", "Not/A)Brand";v="99"',
    "Sec-Ch-Ua-Mobile": "?0",
    "Sec-Ch-Ua-Platform": '"macOS"',
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "same-origin",
    "Upgrade-Insecure-Requests": "1",
  };
}

/**
 * Fetches the HTML page for a given perfId and extracts:
 *  - productId (from product_description_header CSS class)
 *  - eventName (from JSON-LD or og:title)
 *  - eventDate
 */
async function fetchShopPageMetadata(perfId, cookieString, baseUrl) {
  // Check cache first
  if (shopMetadataCache.has(perfId)) {
    const cached = shopMetadataCache.get(perfId);
    console.log(
      `[FIFA-SHOP] ✅ Using cached metadata: productId=${cached.productId} eventName="${cached.eventName || "?"}"`,
    );
    return cached;
  }

  console.log(
    `[FIFA-SHOP] 🔄 Phase: Fetching metadata page (perfId=${perfId})`,
  );

  const pageUrl = `${baseUrl}/secure/selection/event/seat/performance/${perfId}/lang/en`;

  let response;
  try {
    response = await gotScraping({
      url: pageUrl,
      headers: buildHeaders(cookieString, perfId, baseUrl),
      headerGeneratorOptions: {
        browsers: [{ name: "chrome", minVersion: 148, maxVersion: 148 }],
        operatingSystems: ["macos"],
      },
      timeout: { request: 15000 },
      maxRedirects: 3,
      followRedirect: true,
    });
  } catch (reqErr) {
    // Catch redirect loops and provide actionable error
    if (reqErr.message?.includes("Redirected") || reqErr.code === "ERR_TOO_MANY_REDIRECTS") {
      console.error(
        `[FIFA-SHOP] ❌ Metadata page redirect loop detected (perfId=${perfId}). ` +
        `This usually means cookies are expired or were harvested from a different flow. ` +
        `Run the FIFA Shop cookie harvester to get fresh shop cookies.`,
      );
      throw new Error(
        `FIFA_SHOP_PAGE_ERROR: Redirect loop — cookies likely expired or invalid. Shop Harvester'ı yeniden çalıştırın.`,
      );
    }
    throw reqErr;
  }

  if (response.statusCode !== 200) {
    if (response.statusCode === 403) {
      activateCooldown();
    }
    console.error(
      `[FIFA-SHOP] ❌ Metadata page failed: HTTP ${response.statusCode} (perfId=${perfId})`,
    );
    throw new Error(
      `FIFA_SHOP_PAGE_ERROR: Sayfa ${response.statusCode} döndürdü (perfId=${perfId})`,
    );
  }

  const body = response.body;

  // Extract productId from: product_description_header product_{id}
  const productMatch = body.match(/product_description_header\s+product_(\d+)/);
  if (!productMatch) {
    console.error(
      `[FIFA-SHOP] ❌ Metadata parse failed: productId not found in page HTML (perfId=${perfId})`,
    );
    throw new Error(
      "FIFA_SHOP_PARSE_ERROR: productId sayfada bulunamadı. Oturum süresi dolmuş olabilir.",
    );
  }
  const productId = productMatch[1];

  // Extract metadata from schema.org JSON-LD (most reliable source)
  let eventName = null;
  let eventDate = null;
  let eventLocation = null;

  const ldJsonMatch = body.match(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/);
  if (ldJsonMatch) {
    try {
      const schema = JSON.parse(ldJsonMatch[1]);

      if (schema.name) {
        eventName = schema.name;
      }

      if (schema.startDate) {
        const d = new Date(schema.startDate);
        const day = String(d.getUTCDate()).padStart(2, "0");
        const month = String(d.getUTCMonth() + 1).padStart(2, "0");
        const year = d.getUTCFullYear();
        const hours = String(d.getUTCHours()).padStart(2, "0");
        const mins = String(d.getUTCMinutes()).padStart(2, "0");
        eventDate = `${day}.${month}.${year} - ${hours}:${mins}`;
      }

      if (schema.location?.name) {
        eventLocation = schema.location.name;
      }
    } catch {
      // JSON parse failed — fall through to regex fallbacks
    }
  }

  // Fallback: og:title extraction
  if (!eventName) {
    const ogMatch = body.match(
      /<meta\s+property="og:title"\s+content="([^"]+)"/,
    );
    if (ogMatch) {
      const ogTitle = ogMatch[1];
      if (/\bvs\.?\b/i.test(ogTitle)) {
        eventName = ogTitle;
      } else {
        console.log(
          `[FIFA-SHOP] ℹ️ og:title doesn't contain team info, skipping as eventName: "${ogTitle}"`,
        );
        if (!eventDate || !eventLocation) {
          const ogParts = ogTitle.split("|").map((s) => s.trim());
          if (ogParts.length >= 2) {
            if (!eventLocation && ogParts[0]) {
              eventLocation = ogParts[0];
            }
            if (!eventDate && ogParts[1]) {
              eventDate = ogParts[1];
            }
          }
        }
      }
    }
  }

  // Fallback: team name extraction from HTML spans
  if (!eventName) {
    const hostMatch = body.match(
      /<span class="team host">\s*([^<]+?)\s*(?:<img)/s,
    );
    const opposingMatch = body.match(
      /class="team opposing">[\s\S]*?<img[^>]*>\s*([\s\S]*?)\s*<\/span>/,
    );
    if (hostMatch && opposingMatch) {
      const home = hostMatch[1].trim();
      const away = opposingMatch[1].trim();
      if (home && away) {
        eventName = `${home} vs ${away}`;
      }
    }
  }

  const metadata = { productId, eventName, eventDate, eventLocation };
  shopMetadataCache.set(perfId, metadata);

  console.log(
    `[FIFA-SHOP] ✅ Metadata fetched: productId=${productId} eventName="${eventName || "?"}" eventDate="${eventDate || "?"}"`,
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
 * Checks ticket availability on FIFA WC26 Shop via the seatmap availability API.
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
  const baseUrl = "https://fwc26-shop-usd.tickets.fifa.com";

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

  // ── Phase: Load and validate cookies ──
  console.log(`[FIFA-SHOP] 🔄 Phase: Loading cookies for shop`);
  let cookieString;
  try {
    cookieString = await loadFifaShopCookies();
  } catch (err) {
    console.error(`[FIFA-SHOP] ❌ Cookie/session error: ${err.message}`);
    return {
      success: false,
      errorMessage: err.message,
      errorCategory: "AUTH_ERROR",
      retryable: true,
      latencyMs: Date.now() - start,
    };
  }

  try {
    // ── Phase: Rate limit check ──
    const rateLimitResult = await waitForRateLimit();
    if (rateLimitResult.skip) {
      return {
        success: false,
        errorMessage: rateLimitResult.skipReason,
        errorCategory: "COOLDOWN_SKIP",
        retryable: true,
        _fifaShopCooldownSkipped: true,
        latencyMs: Date.now() - start,
      };
    }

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
        `[FIFA-SHOP] ➕ Using DB-cached productId=${productId} — skipping metadata page fetch`,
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
          `[FIFA-SHOP] 🔄 productId=${productId} is cached but eventName is missing/generic ("${dbEventName || "null"}") — fetching metadata page to populate name`,
        );
      }
      const cacheHadEntry = shopMetadataCache.has(perfId);
      const metadata = await fetchShopPageMetadata(perfId, cookieString, baseUrl);
      if (!productId) {
        productId = metadata.productId;
      }
      eventName = metadata.eventName;
      eventDate = metadata.eventDate;

      // Wait 8–15s ONLY after a real HTTP request (not in-memory cache hit)
      if (!cacheHadEntry) {
        const metaGapMs = 8000 + Math.random() * 7000;
        console.log(
          `[FIFA-SHOP] ⏳ Metadata fetched via HTTP — waiting ${(metaGapMs / 1000).toFixed(1)}s before availability API call`,
        );
        await new Promise((r) => setTimeout(r, metaGapMs));
      }
    }

    // ── Phase: Availability API call ──
    console.log(
      `[FIFA-SHOP] 🔄 Phase: Calling availability API (perfId=${perfId} productId=${productId})`,
    );

    // Re-read cookies fresh before availability call (may have been refreshed by harvester)
    let freshCookieString;
    try {
      freshCookieString = await loadFifaShopCookies();
    } catch {
      freshCookieString = cookieString; // fallback to original
    }

    const availUrl =
      `${baseUrl}/tnwr/v1/secure/seatmap/availability` +
      `?perfId=${perfId}&productId=${productId}` +
      `&isSeasonTicketMode=false&advantageId=&withPriceRange=true` +
      `&ppid=&reservationIdx=&crossSellId=&baseOperationIdsString=`;

    const availResponse = await gotScraping({
      url: availUrl,
      headers: {
        ...buildHeaders(freshCookieString, perfId, baseUrl),
        Accept: "application/json, text/plain, */*",
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
      },
      headerGeneratorOptions: {
        browsers: [{ name: "chrome", minVersion: 148, maxVersion: 148 }],
        operatingSystems: ["macos"],
      },
      timeout: { request: 15000 },
    });

    if (availResponse.statusCode !== 200) {
      if (availResponse.statusCode === 403) {
        activateCooldown();
        console.warn(
          `[FIFA-SHOP] ⚠️ Availability API 403 — SOFT TEMPORARY block (no cooldown, will retry next tick). ` +
          `${shopConsecutive403Count} consecutive 403s so far.`,
        );
        return {
          success: false,
          errorMessage: `FIFA_SHOP_AVAIL_403: Availability API temporarily blocked (403) — ${shopConsecutive403Count} consecutive`,
          errorCategory: "FIFA_SHOP_TEMP_403",
          httpStatus: 403,
          retryable: true,
          _fifaShopAvail403: true,
          latencyMs: Date.now() - start,
          _extractedProductId: productId,
        };
      }
      console.error(
        `[FIFA-SHOP] ❌ Availability API failed: HTTP ${availResponse.statusCode}`,
      );
      return {
        success: false,
        errorMessage: `FIFA_SHOP_AVAIL_ERROR: Availability API ${availResponse.statusCode} döndürdü`,
        errorCategory: "HTTP_ERROR",
        httpStatus: availResponse.statusCode,
        retryable: true,
        latencyMs: Date.now() - start,
        _extractedProductId: productId,
      };
    }

    let data;
    try {
      data = JSON.parse(availResponse.body);
    } catch {
      console.error(
        `[FIFA-SHOP] ❌ Availability API response is not valid JSON`,
      );
      return {
        success: false,
        errorMessage: "FIFA_SHOP_PARSE_ERROR: Availability API JSON parse edilemedi",
        errorCategory: "PARSING_ERROR",
        retryable: false,
        latencyMs: Date.now() - start,
        _extractedProductId: productId,
      };
    }

    // ── Phase: Process priceRangeCategories ──
    resetCooldownEscalation();

    // Evaluate categories using the shop-specific helper
    const evalResult = evaluateFIFAShopCategories(data, {
      section,
      minSeats,
      maxPrice,
    });

    const latencyMs = Date.now() - start;

    console.log(
      `[FIFA-SHOP] ✅ Availability API success: available=${evalResult.isAvailable} price=${evalResult.foundPrice} ` +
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
    // Only clear cache on page-level errors
    if (
      err.message.includes("FIFA_SHOP_PAGE_ERROR") ||
      err.message.includes("FIFA_SHOP_PARSE_ERROR")
    ) {
      shopMetadataCache.delete(perfId);
    }

    console.error(`[FIFA-SHOP] ❌ Unexpected error: ${err.message}`);

    return {
      success: false,
      errorMessage: err.message,
      errorCategory: err.message.startsWith("FIFA_SHOP_")
        ? "SCRAPING_ERROR"
        : "UNKNOWN",
      retryable: true,
      latencyMs: Date.now() - start,
    };
  }
}
