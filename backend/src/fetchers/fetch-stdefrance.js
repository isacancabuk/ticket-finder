const PROXY_BASE_URL = "http://localhost:3851";

// Cache: aynı productId için metadata tekrar çekilmesin
const metadataCache = new Map();

// Rate limiting
const MIN_REQUEST_INTERVAL_MS = 15000; // İstekler arası minimum 15 saniye
let consecutive403Count = 0;
let lastRequestTime = 0;

/**
 * Returns the cooldown duration based on consecutive 403 count.
 * Escalates to give DataDome time to release the block.
 */
function getCooldownMs() {
  if (consecutive403Count <= 3) return 0;            // İlk 3: bekleme yok
  if (consecutive403Count <= 10) return 2 * 60000;   // 4-10: 2 dakika
  if (consecutive403Count <= 30) return 5 * 60000;   // 11-30: 5 dakika
  return 10 * 60000;                                 // 31+: 10 dakika
}

/**
 * Enforces minimum 15s between requests.
 * Also enforces escalating cooldown after consecutive 403s.
 */
async function waitForRateLimit() {
  // Check escalating cooldown first
  const cooldownMs = getCooldownMs();
  if (cooldownMs > 0) {
    const cooldownEnd = lastRequestTime + cooldownMs;
    const remaining = cooldownEnd - Date.now();
    if (remaining > 0) {
      console.log(
        `[SdF] 🧊 Cooldown: ${(remaining / 1000).toFixed(0)}s kaldı (${consecutive403Count} ardışık 403 — ${(cooldownMs / 60000).toFixed(0)} dk bekleme)`,
      );
      return { skip: true, skipReason: `DataDome cooldown active: ${consecutive403Count} consecutive 403s, ${(remaining / 1000).toFixed(0)}s remaining` };
    }
  }

  // Normal rate limit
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
  const nextCooldown = getCooldownMs();
  if (nextCooldown > 0) {
    console.warn(
      `[SdF] ⚠️ 403 detected (${consecutive403Count} consecutive) — cooldown: ${(nextCooldown / 60000).toFixed(0)} dakika`,
    );
  } else {
    console.warn(
      `[SdF] ⚠️ 403 detected (${consecutive403Count} consecutive) — no cooldown yet`,
    );
  }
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
 * Fetches metadata (performanceId, eventName, etc.) from the Harvester proxy server.
 */
async function fetchPageMetadataViaProxy(productId) {
  if (metadataCache.has(productId)) {
    const cached = metadataCache.get(productId);
    console.log(
      `[SdF] ✅ Using cached metadata: perfId=${cached.performanceId} eventName="${cached.eventName || "?"}"`,
    );
    return cached;
  }

  console.log(
    `[SdF] 🔄 Phase: Fetching metadata via proxy (productId=${productId})`,
  );

  const url = `${PROXY_BASE_URL}/api/metadata?productId=${productId}`;

  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  } catch (err) {
    if (err.cause?.code === "ECONNREFUSED" || err.message.includes("ECONNREFUSED") || err.message.includes("fetch failed")) {
      throw new Error(
        "SDF_PROXY_DOWN: Proxy sunucusuna bağlanılamadı. Stade de France Harvester çalışmıyor olabilir.",
      );
    }
    if (err.name === "TimeoutError") {
      throw new Error("SDF_PROXY_TIMEOUT: Metadata proxy 30s timeout aştı.");
    }
    throw err;
  }

  if (response.status !== 200) {
    let errorBody = {};
    try { errorBody = await response.json(); } catch { /* ignore */ }

    if (response.status === 403) {
      activateCooldown();
      throw new Error("SDF_PAGE_ERROR: Metadata page DataDome tarafından engellendi (403).");
    }
    if (response.status === 503) {
      throw new Error(`SDF_PROXY_NOT_READY: Browser hazır değil: ${errorBody.reason || "unknown"}`);
    }
    if (response.status === 422) {
      throw new Error("SDF_PARSE_ERROR: performanceId sayfada bulunamadı.");
    }
    throw new Error(`SDF_PAGE_ERROR: Metadata proxy HTTP ${response.status} döndürdü`);
  }

  const metadata = await response.json();
  metadataCache.set(productId, metadata);

  console.log(
    `[SdF] ✅ Metadata fetched via proxy: perfId=${metadata.performanceId} eventName="${metadata.eventName || "?"}" eventDate="${metadata.eventDate || "?"}"`,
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

    // ── Phase: Get performanceId via proxy metadata ──
    let performanceId = null;
    let eventName = null;
    let eventDate = null;

    const GENERIC_EVENT_NAMES = new Set([
      null, undefined, "", "Stade de France Event",
    ]);
    const needsEventName = GENERIC_EVENT_NAMES.has(dbEventName);

    const cacheHadEntry = metadataCache.has(productId);
    const metadata = await fetchPageMetadataViaProxy(productId);
    performanceId = metadata.performanceId;
    eventName = metadata.eventName;
    eventDate = metadata.eventDate;

    if (!performanceId) {
      throw new Error(
        `SDF_PARSE_ERROR: performanceId sayfada bulunamadı (productId=${productId}).`,
      );
    }

    if (!needsEventName && dbEventName) {
      eventName = dbEventName;
    }

    // Wait 5-10s after metadata fetch (if it was a real HTTP call via proxy)
    if (!cacheHadEntry) {
      const metaGapMs = 5000 + Math.random() * 5000;
      console.log(
        `[SdF] ⏳ Metadata fetched via HTTP — waiting ${(metaGapMs / 1000).toFixed(1)}s before availability API call`,
      );
      await new Promise((r) => setTimeout(r, metaGapMs));
    }

    // ── Phase: Availability API call via proxy ──
    console.log(
      `[SdF] 🔄 Phase: Calling availability API via proxy (perfId=${performanceId} productId=${productId})`,
    );

    const availUrl = `${PROXY_BASE_URL}/api/availability?perfId=${performanceId}&productId=${productId}`;

    let proxyResult;
    try {
      const resp = await fetch(availUrl, { signal: AbortSignal.timeout(15000) });
      const body = await resp.json().catch(() => ({}));
      proxyResult = { status: resp.status, data: body };
    } catch (err) {
      if (err.cause?.code === "ECONNREFUSED" || err.message.includes("ECONNREFUSED") || err.message.includes("fetch failed")) {
        throw new Error(
          "SDF_PROXY_DOWN: Proxy sunucusuna bağlanılamadı. Stade de France Harvester çalışmıyor olabilir.",
        );
      }
      if (err.name === "TimeoutError") {
        throw new Error("SDF_PROXY_TIMEOUT: Availability proxy 15s timeout aştı.");
      }
      throw err;
    }

    if (proxyResult.status === 403) {
      activateCooldown();
      console.warn(
        `[SdF] ⚠️ Availability API 403 via proxy — SOFT TEMPORARY block. ${consecutive403Count} consecutive 403s.`,
      );
      return {
        success: false,
        errorMessage: `SDF_AVAIL_403: Availability API blocked (403 via proxy) — ${consecutive403Count} consecutive`,
        errorCategory: "SDF_TEMP_403",
        httpStatus: 403,
        retryable: true,
        _sdfAvail403: true,
        latencyMs: Date.now() - start,
      };
    }
    
    if (proxyResult.status === 503) {
      console.warn(`[SdF] ⚠️ Proxy returned 503 — browser not ready: ${proxyResult.data.reason || "unknown"}`);
      return {
        success: false,
        errorMessage: `SDF_PROXY_NOT_READY: ${proxyResult.data.reason || "Browser not on domain"}`,
        errorCategory: "BROWSER_NOT_READY",
        httpStatus: 503,
        retryable: true,
        latencyMs: Date.now() - start,
      };
    }

    if (proxyResult.status !== 200) {
      console.error(`[SdF] ❌ Proxy availability failed: HTTP ${proxyResult.status}`);
      return {
        success: false,
        errorMessage: `SDF_PROXY_ERROR: HTTP ${proxyResult.status}`,
        errorCategory: "HTTP_ERROR",
        httpStatus: proxyResult.status,
        retryable: true,
        latencyMs: Date.now() - start,
      };
    }

    resetCooldownEscalation();

    const data = proxyResult.data;

    if (!data || !data.priceRangeCategories) {
      return {
        success: false,
        errorMessage: `SDF_PARSE_ERROR: Invalid JSON structure returned by proxy`,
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
    if (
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
