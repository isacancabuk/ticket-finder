import { gotScraping } from "got-scraping";
import { readFile } from "fs/promises";

const MAX_COOKIE_AGE_MS = 5 * 60 * 1000; // 5 dakika

// Stade de France base URL
const STDEFRANCE_BASE_URL = "https://billets.stadefrance.com";

// Cookie file path
const COOKIE_FILE = "stdefrance-cookies.json";

// Rate limiting
const MIN_REQUEST_INTERVAL_MS = 15000; // İstekler arası minimum 15 saniye
let consecutive403Count = 0;
let lastRequestTime = 0;

// Metadata keys written by the harvester — must never appear in Cookie header
const COOKIE_METADATA_KEYS = new Set(["_harvestedAt"]);

// Cache: aynı productId için metadata tekrar çekilmesin
const metadataCache = new Map();

/**
 * Enforces minimum 15s between requests.
 */
async function waitForRateLimit() {
  const now = Date.now();
  const elapsed = now - lastRequestTime;
  if (elapsed < MIN_REQUEST_INTERVAL_MS) {
    const waitMs = MIN_REQUEST_INTERVAL_MS - elapsed;
    console.log(
      `[SdF] ⏳ Rate limit: waiting ${(waitMs / 1000).toFixed(1)}s before next request`,
    );
    await new Promise((r) => setTimeout(r, waitMs));
  }

  lastRequestTime = Date.now();
  return { skip: false };
}

function activateCooldown() {
  consecutive403Count++;
  console.warn(
    `[SdF] ⚠️ 403 detected (${consecutive403Count} consecutive) — NO cooldown (aggressive mode)`,
  );
}

function resetCooldownEscalation() {
  if (consecutive403Count > 0) {
    console.log(
      `[SdF] ✅ Successful response — resetting consecutive 403 counter (was ${consecutive403Count})`,
    );
    consecutive403Count = 0;
  }
}

/**
 * Validates that the cookie map contains all critical cookies
 * required for a working Stade de France session.
 */
function validateCookies(cookieMap) {
  const missing = [];

  if (!cookieMap.datadome) missing.push("datadome");
  if (!cookieMap.STX_SESSION && !cookieMap.PKP_ID) missing.push("STX_SESSION/PKP_ID");
  if (!cookieMap.CACHE_PKP_TOKEN) missing.push("CACHE_PKP_TOKEN");

  // Check for AcpAT-* cookie (Stade de France uses AcpAT-v3-q-SESDF)
  const hasAuth = Object.keys(cookieMap).some(
    (k) => k.startsWith("AcpAT"),
  );
  if (!hasAuth) missing.push("AcpAT-*");

  return { valid: missing.length === 0, missing };
}

/**
 * Reads cookies from stdefrance-cookies.json.
 * Returns them as a Cookie header string.
 */
async function loadCookies() {
  let raw;
  try {
    raw = await readFile(COOKIE_FILE, "utf-8");
  } catch {
    throw new Error(
      `SDF_COOKIE_MISSING: ${COOKIE_FILE} dosyası bulunamadı. Lütfen stdefrance harvester'ı çalıştırın.`,
    );
  }

  let allCookies;
  try {
    allCookies = JSON.parse(raw);
  } catch (parseErr) {
    throw new Error(
      `SDF_COOKIE_CORRUPTED: ${COOKIE_FILE} parse edilemedi (${parseErr.message}).`,
    );
  }

  const cookies = allCookies.stdefrance;
  if (!cookies || typeof cookies !== "object") {
    throw new Error(
      `SDF_COOKIE_MISSING: "stdefrance" key'i için çerez bulunamadı.`,
    );
  }

  // Age check
  const age = Date.now() - (cookies._harvestedAt || 0);
  if (age > MAX_COOKIE_AGE_MS) {
    const ageMin = Math.round(age / 60000);
    const maxMin = MAX_COOKIE_AGE_MS / 60000;
    console.error(
      `\n${'═'.repeat(70)}`,
    );
    console.error(
      `[SdF] 💀 FATAL: Cookie'ler ${ageMin} dakikadır refresh edilmedi (max ${maxMin} dk).`,
    );
    console.error(
      `[SdF] 💀 Harvester çalışmıyor olabilir. Process sonlandırılıyor...`,
    );
    console.error(
      `${'═'.repeat(70)}\n`,
    );
    process.exit(1);
  }

  // Validate critical cookies
  const { valid, missing } = validateCookies(cookies);
  if (!valid) {
    console.error(
      `[SdF] ❌ Cookie validation failed — missing: ${missing.join(", ")}`,
    );
    throw new Error(
      `SDF_COOKIE_INCOMPLETE: Session eksik — missing: ${missing.join(", ")}. Harvester çalışıyor mu kontrol edin.`,
    );
  }

  // Build cookie string
  return Object.entries(cookies)
    .filter(([k]) => !COOKIE_METADATA_KEYS.has(k) && !k.startsWith("_"))
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

/**
 * Common headers for Stade de France requests.
 */
function buildHeaders(cookieString) {
  return {
    Cookie: cookieString,
    "User-Agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36",
    Accept: "application/json, text/plain, */*",
    "Accept-Encoding": "gzip, deflate, br",
    "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8,tr;q=0.7",
    Referer: STDEFRANCE_BASE_URL + "/",
    Origin: STDEFRANCE_BASE_URL,
    "X-Secutix-Host": "billets.stadefrance.com",
    "Sec-Ch-Ua":
      '"Chromium";v="148", "Google Chrome";v="148", "Not/A)Brand";v="99"',
    "Sec-Ch-Ua-Mobile": "?0",
    "Sec-Ch-Ua-Platform": '"macOS"',
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-origin",
  };
}

/**
 * Fetches the HTML page for a given productId and extracts event metadata.
 * Uses JSON-LD and hidden form fields to extract performanceId, eventName, etc.
 */
async function fetchPageMetadata(productId, cookieString) {
  if (metadataCache.has(productId)) {
    const cached = metadataCache.get(productId);
    console.log(
      `[SdF] ✅ Using cached metadata: perfId=${cached.performanceId} eventName="${cached.eventName || "?"}"`,
    );
    return cached;
  }

  console.log(
    `[SdF] 🔄 Phase: Fetching metadata page (productId=${productId})`,
  );

  const pageUrl = `${STDEFRANCE_BASE_URL}/selection/event/date?productId=${productId}`;

  let response;
  try {
    response = await gotScraping({
      url: pageUrl,
      headers: {
        ...buildHeaders(cookieString),
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
      },
      headerGeneratorOptions: {
        browsers: [{ name: "chrome", minVersion: 148, maxVersion: 148 }],
        operatingSystems: ["macos"],
      },
      timeout: { request: 15000 },
      maxRedirects: 3,
      followRedirect: true,
    });
  } catch (reqErr) {
    if (reqErr.message?.includes("Redirected") || reqErr.code === "ERR_TOO_MANY_REDIRECTS") {
      throw new Error(
        "SDF_PAGE_ERROR: Redirect loop — cookies expired. Harvester'ı yeniden çalıştırın.",
      );
    }
    throw reqErr;
  }

  if (response.statusCode !== 200) {
    if (response.statusCode === 403) {
      activateCooldown();
    }
    throw new Error(
      `SDF_PAGE_ERROR: Sayfa ${response.statusCode} döndürdü (productId=${productId})`,
    );
  }

  const body = response.body;

  // Extract performanceId from hidden input
  const perfMatch = body.match(/<input[^>]*id="performanceId"[^>]*value="(\d+)"/);
  const performanceId = perfMatch ? perfMatch[1] : null;

  // Extract metadata from JSON-LD
  let eventName = null;
  let eventDate = null;
  let eventLocation = null;

  const ldJsonMatch = body.match(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/);
  if (ldJsonMatch) {
    try {
      const schema = JSON.parse(ldJsonMatch[1]);
      if (schema.name) eventName = schema.name;
      if (schema.startDate) {
        const d = new Date(schema.startDate);
        const day = String(d.getUTCDate()).padStart(2, "0");
        const month = String(d.getUTCMonth() + 1).padStart(2, "0");
        const year = d.getUTCFullYear();
        const hours = String(d.getUTCHours()).padStart(2, "0");
        const mins = String(d.getUTCMinutes()).padStart(2, "0");
        eventDate = `${day}.${month}.${year} - ${hours}:${mins}`;
      }
      if (schema.location?.name) eventLocation = schema.location.name;
    } catch {
      // JSON parse failed
    }
  }

  const metadata = { performanceId, productId, eventName, eventDate, eventLocation };
  metadataCache.set(productId, metadata);

  console.log(
    `[SdF] ✅ Metadata fetched: perfId=${performanceId} eventName="${eventName || "?"}" eventDate="${eventDate || "?"}"`,
  );

  return metadata;
}

/**
 * Parses a Stade de France section string into individual category names.
 * Stade de France categories: Gold, Category 1, Category 2, Category 3, Catégorie 4, Gold Pitch, Pitch
 *
 * @param {string} sectionStr - Raw section string from DB
 * @returns {string[]} - Array of lowercase category names
 */
function parseSectionString(sectionStr) {
  if (!sectionStr) return [];

  // Try to match known SdF category patterns
  // Supports: "Gold", "Category 1", "Catégorie 4", "Gold Pitch", "Pitch"
  const categoryPattern = /(?:gold\s+pitch|pitch|gold|cat[ée]gor(?:y|ie)\s*\d)/gi;
  const matches = sectionStr.match(categoryPattern);
  if (matches && matches.length > 0) {
    return matches.map((m) => m.trim().toLowerCase());
  }

  // Fallback: split by comma
  return sectionStr
    .split(/,+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
}

/**
 * Counts total available seats for a given category from areaBlocksAvailability.
 * Stade de France is primary (not resale), so uses `availability` field.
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
 * Evaluates Stade de France availability data against query criteria.
 * Supports BOTH category-level matching ("Gold", "Category 1") AND
 * block-level matching ("D1", "E10") — when a block name is given,
 * it searches all categories' blocks arrays and returns availability
 * from the matching block's parent category.
 *
 * @param {object} data - Parsed availability API response
 * @param {object} opts
 * @param {string|null} opts.section - Category or block name(s) to match, null = any category (broad mode)
 * @param {number} opts.minSeats - Minimum available seats required
 * @param {number|null} opts.maxPrice - Max per-ticket price in EUR cents, null = no limit
 * @param {string} [opts.logPrefix="[SdF]"] - Log prefix
 * @returns {{ isAvailable: boolean, foundPrice: number|null, foundSection: string|null, priceExceeded: boolean, placesCount: number }}
 */
export function evaluateStDefranceCategories(data, { section, minSeats = 1, maxPrice, logPrefix = "[SdF]" }) {
  const categories = data.priceRangeCategories || [];
  const isBroadMode = !section;

  // Calculate absolute total available tickets (unfiltered)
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

  // Build target names for matching (case-insensitive)
  const targetNames = isBroadMode
    ? null
    : parseSectionString(section);

  // ── Determine matching mode: category-level vs block-level ──
  // First try category-level matching. If no categories match, fall back to block matching.
  let matchMode = "category"; // "category" or "block"
  let blockTargets = []; // only used in block mode

  if (targetNames && targetNames.length > 0) {
    // Check if any target matches a category name
    const allCatNames = categories.map((c) => (c.name?.en || c.name?.fr || "").toLowerCase());
    const hasCategoryMatch = targetNames.some((t) => allCatNames.includes(t));

    if (!hasCategoryMatch) {
      // No category-level match → switch to block-level matching
      matchMode = "block";
      // For block matching, use the raw comma-split tokens (not parseSectionString which
      // tries to parse "Category N" patterns). Block names are short codes like D1, E10, G2.
      blockTargets = section
        .split(/,+/)
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.length > 0);

      console.log(
        `${logPrefix} 🔍 No category match for "${section}" — switching to BLOCK-level matching (targets: ${blockTargets.join(", ")})`,
      );
    }
  }

  let isAvailable = false;
  let cheapestMatchingPrice = null;
  let priceExceeded = false;
  let cheapestPriceCategories = [];
  let cheapestExceededCategories = [];
  let cheapestExceededPrice = null;

  console.log(
    `${logPrefix} 📋 Processing ${categories.length} categories (mode: ${matchMode}, targets: ${isBroadMode ? "ALL (broad mode)" : (matchMode === "block" ? blockTargets.join(", ") : targetNames.join(", "))})`,
  );

  if (matchMode === "block") {
    // ── Block-level matching ──
    // Search through all categories' blocks to find the target block names
    for (const cat of categories) {
      const catNameEN = cat.name?.en || cat.name?.fr || "";
      const catBlocks = cat.blocks || [];
      const catAreaBlocks = cat.areaBlocksAvailability || {};

      for (const block of catBlocks) {
        const blockNameEN = (block.name?.en || block.name?.fr || "").toLowerCase();
        const blockId = block.id?.toString();

        if (!blockTargets.includes(blockNameEN)) continue;

        // Found a matching block — check its availability
        const blockAvail = blockId ? catAreaBlocks[blockId] : null;
        const blockSeats = blockAvail?.availability ?? 0;

        // Price from parent category (millicents → cents)
        let priceCents = null;
        if (cat.minPrice != null) {
          priceCents = Math.round(cat.minPrice / 1000 * 100);
        }

        // Display name: "D1 (Category 1)"
        const displayBlockName = (block.name?.en || block.name?.fr || blockNameEN).toUpperCase();
        const displayName = `${displayBlockName} (${catNameEN})`;

        console.log(
          `${logPrefix}   📊 Block "${displayBlockName}" in "${catNameEN}": ${blockSeats} seats, price=${priceCents ?? "N/A"} EUR cents (minSeats=${minSeats}, maxPrice=${maxPrice ?? "none"})`,
        );

        if (blockSeats < minSeats) {
          console.log(`${logPrefix}      ↳ skipped (not enough seats in block)`);
          continue;
        }

        if (priceCents == null) {
          console.log(`${logPrefix}      ↳ skipped (no price data)`);
          continue;
        }

        // Check price constraint
        if (!maxPrice || priceCents <= maxPrice) {
          if (cheapestMatchingPrice === null || priceCents < cheapestMatchingPrice) {
            cheapestMatchingPrice = priceCents;
            cheapestPriceCategories = [displayName];
            console.log(`${logPrefix}      ↳ ✅ NEW cheapest available price: ${priceCents} cents ("${displayName}")`);
          } else if (priceCents === cheapestMatchingPrice) {
            cheapestPriceCategories.push(displayName);
            console.log(`${logPrefix}      ↳ ✅ TIED cheapest available price: ${priceCents} cents ("${displayName}")`);
          } else {
            console.log(`${logPrefix}      ↳ available but not cheapest (${priceCents} > ${cheapestMatchingPrice})`);
          }
          isAvailable = true;
        } else {
          if (cheapestExceededPrice === null || priceCents < cheapestExceededPrice) {
            cheapestExceededPrice = priceCents;
            cheapestExceededCategories = [displayName];
          } else if (priceCents === cheapestExceededPrice) {
            cheapestExceededCategories.push(displayName);
          }
          priceExceeded = true;
          console.log(`${logPrefix}      ↳ ⚠️ price exceeded (${priceCents} > maxPrice ${maxPrice})`);
        }
      }
    }
  } else {
    // ── Category-level matching (original logic) ──
    for (const cat of categories) {
      const catNameEN = cat.name?.en || cat.name?.fr || "";

      // Section filtering (case-insensitive)
      if (targetNames) {
        if (!targetNames.includes(catNameEN.toLowerCase())) {
          continue;
        }
      }

      // MinSeats check via areaBlocksAvailability (primary)
      const catAreaBlocks = cat.areaBlocksAvailability || {};
      const totalSeats = countAvailableSeats(cat, catAreaBlocks);

      // Price extraction: Stade de France uses millicents in EUR
      // e.g. minPrice: 216000 → 216000 / 1000 * 100 = 21600 cents (€216.00)
      let priceCents = null;

      if (cat.minPrice != null) {
        priceCents = Math.round(cat.minPrice / 1000 * 100);
      }

      console.log(
        `${logPrefix}   📊 "${catNameEN}": ${totalSeats} seats, price=${priceCents ?? "N/A"} EUR cents (minSeats=${minSeats}, maxPrice=${maxPrice ?? "none"})`,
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

  if (cheapestPriceCategories.length > 1) {
    console.log(
      `${logPrefix} 🔗 ${cheapestPriceCategories.length} items TIED at minimum price ${cheapestMatchingPrice}: ${cheapestPriceCategories.join(", ")}`,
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
 * Checks ticket availability on Stade de France via the SecuTix seatmap/availability API.
 *
 * @param {object} opts
 * @param {string} opts.eventId - productId from URL
 * @param {string|null} opts.section - Category name to match, null = any category
 * @param {number} opts.minSeats - Minimum available seats required
 * @param {number|null} opts.maxPrice - Max per-ticket price in EUR cents, null = no limit
 * @param {string|null} opts.dbEventName - Event name from DB
 * @param {object|null} opts._sharedData - Pre-fetched availability data for grouped execution
 * @returns {Promise<object>}
 */
export async function fetchStDefrance({
  eventId,
  section,
  minSeats = 1,
  maxPrice,
  dbEventName = null,
  _sharedData = null,
}) {
  const start = Date.now();
  const productId = eventId;

  // ── Grouped execution: skip all HTTP calls, just evaluate ──
  if (_sharedData) {
    console.log(
      `[SdF] 🔗 Using shared availability data for evaluation (productId=${productId} section=${section || "ALL"})`,
    );

    const evalResult = evaluateStDefranceCategories(_sharedData.data, {
      section,
      minSeats,
      maxPrice,
    });

    console.log(
      `[SdF] ✅ Shared evaluation: available=${evalResult.isAvailable} price=${evalResult.foundPrice} ` +
      `foundSection="${evalResult.foundSection || "none"}" priceExceeded=${evalResult.priceExceeded} (${Date.now() - start}ms)`,
    );

    return {
      success: true,
      ...evalResult,
      eventName: _sharedData.eventName,
      eventDate: _sharedData.eventDate,
      latencyMs: Date.now() - start,
    };
  }

  // ── Phase: Load and validate cookies ──
  console.log(`[SdF] 🔄 Phase: Loading cookies`);
  let cookieString;
  try {
    cookieString = await loadCookies();
  } catch (err) {
    console.error(`[SdF] ❌ Cookie/session error: ${err.message}`);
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
        _sdfCooldownSkipped: true,
        latencyMs: Date.now() - start,
      };
    }

    // ── Phase: Get performanceId via metadata ──
    let performanceId = null;
    let eventName = null;
    let eventDate = null;

    const GENERIC_EVENT_NAMES = new Set([
      null, undefined, "", "Stade de France Event",
    ]);
    const needsEventName = GENERIC_EVENT_NAMES.has(dbEventName);

    // Always need performanceId for the API call
    const cacheHadEntry = metadataCache.has(productId);
    const metadata = await fetchPageMetadata(productId, cookieString);
    performanceId = metadata.performanceId;
    eventName = metadata.eventName;
    eventDate = metadata.eventDate;

    if (!performanceId) {
      throw new Error(
        `SDF_PARSE_ERROR: performanceId sayfada bulunamadı (productId=${productId}).`,
      );
    }

    // Use DB eventName if we already have it and it's not generic
    if (!needsEventName && dbEventName) {
      eventName = dbEventName;
    }

    // Wait 5-10s after metadata fetch (if it was a real HTTP call)
    if (!cacheHadEntry) {
      const metaGapMs = 5000 + Math.random() * 5000;
      console.log(
        `[SdF] ⏳ Metadata fetched via HTTP — waiting ${(metaGapMs / 1000).toFixed(1)}s before availability API call`,
      );
      await new Promise((r) => setTimeout(r, metaGapMs));
    }

    // ── Phase: Availability API call ──
    console.log(
      `[SdF] 🔄 Phase: Calling availability API (perfId=${performanceId} productId=${productId})`,
    );

    // Re-read cookies fresh before availability call
    let freshCookieString;
    try {
      freshCookieString = await loadCookies();
    } catch {
      freshCookieString = cookieString;
    }

    const availUrl =
      `${STDEFRANCE_BASE_URL}/tnwr/v1/secure/seatmap/availability` +
      `?perfId=${performanceId}&productId=${productId}` +
      `&isSeasonTicketMode=false&advantageId=&withPriceRange=true` +
      `&ppid=&reservationIdx=&crossSellId=&baseOperationIdsString=`;

    const availResponse = await gotScraping({
      url: availUrl,
      headers: buildHeaders(freshCookieString),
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
          `[SdF] ⚠️ Availability API 403 — SOFT TEMPORARY block. ${consecutive403Count} consecutive 403s.`,
        );
        return {
          success: false,
          errorMessage: `SDF_AVAIL_403: Availability API temporarily blocked (403) — ${consecutive403Count} consecutive`,
          errorCategory: "SDF_TEMP_403",
          httpStatus: 403,
          retryable: true,
          _sdfAvail403: true,
          latencyMs: Date.now() - start,
        };
      }
      console.error(
        `[SdF] ❌ Availability API failed: HTTP ${availResponse.statusCode}`,
      );
      return {
        success: false,
        errorMessage: `SDF_AVAIL_ERROR: HTTP ${availResponse.statusCode}`,
        errorCategory: "HTTP_ERROR",
        httpStatus: availResponse.statusCode,
        retryable: true,
        latencyMs: Date.now() - start,
      };
    }

    // Successful response — reset 403 counter
    resetCooldownEscalation();

    // Parse JSON response
    let data;
    try {
      data = JSON.parse(availResponse.body);
    } catch (parseErr) {
      return {
        success: false,
        errorMessage: `SDF_PARSE_ERROR: JSON parse failed: ${parseErr.message}`,
        errorCategory: "PARSING_ERROR",
        retryable: true,
        latencyMs: Date.now() - start,
      };
    }

    // ── Phase: Evaluate categories ──
    const evalResult = evaluateStDefranceCategories(data, {
      section,
      minSeats,
      maxPrice,
    });

    const latencyMs = Date.now() - start;

    console.log(
      `[SdF] ✅ Availability: available=${evalResult.isAvailable} price=${evalResult.foundPrice} ` +
      `foundSection="${evalResult.foundSection || "none"}" priceExceeded=${evalResult.priceExceeded} (${latencyMs}ms)`,
    );

    return {
      success: true,
      ...evalResult,
      eventName,
      eventDate,
      latencyMs,
      // Shared payload for grouped execution
      _sharedPayload: { data, productId, eventName, eventDate },
    };
  } catch (err) {
    // Clear metadata cache on page-level errors
    if (
      err.message.includes("SDF_PAGE_ERROR") ||
      err.message.includes("SDF_PARSE_ERROR")
    ) {
      metadataCache.delete(productId);
    }

    console.error(`[SdF] ❌ Unexpected error: ${err.message}`);

    return {
      success: false,
      errorMessage: err.message,
      errorCategory: err.message.startsWith("SDF_") ? "SCRAPING_ERROR" : "UNKNOWN",
      retryable: true,
      latencyMs: Date.now() - start,
    };
  }
}
