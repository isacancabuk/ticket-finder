/**
 * Shared helper functions for the TicketOne (Eventim IT) integration.
 *
 * Centralizes repeated logic used across:
 *   - fetch-ticketone.js (fetcher)
 *   - fetchTicketOneManifestSections.js (manifest sections)
 *   - ticketoneTokenProvider.js (token provider)
 */

// ── Section Matching ──────────────────────────────────────────────────

/**
 * Escapes special regex characters in a string.
 */
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Harf/rakam dışı karakterlerden böler: "Settore 139" → ["SETTORE", "139"], "BLOCCO B12" → ["BLOCCO", "B12"]. */
function tokenize(str) {
  return String(str || "")
    .toUpperCase()
    .split(/[^0-9A-Z]+/)
    .filter(Boolean);
}

/** `needle` token'ları `haystack` içinde aynı sırayla ve bitişik olarak geçiyor mu? */
function containsTokenRun(haystack, needle) {
  if (needle.length === 0 || needle.length > haystack.length) return false;
  for (let i = 0; i <= haystack.length - needle.length; i++) {
    let ok = true;
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

/**
 * Matches user section input against block names or category names.
 * Supports comma-separated multi-section queries.
 *
 * Uses strict matching rules to prevent false positives:
 * - Exact match always works
 * - Word-boundary substring matching only when both sides are >= 3 chars
 * - Numeric/alphanumeric matching only when the shorter token has enough
 *   specificity (>= 2 chars for pure-numeric, >= 3 chars for alphanumeric)
 *
 * @param {string} blockOrCategoryName - Block or category name to test
 * @param {string|null} targetSection - Comma-separated section filter (null = match all)
 * @returns {boolean}
 */
export function matchesSection(blockOrCategoryName, targetSection) {
  if (!targetSection) return true;
  if (!blockOrCategoryName) return false;

  const normalizedBlock = blockOrCategoryName.toUpperCase().trim();
  const targets = targetSection
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);

  return targets.some((t) => {
    // 1. Exact match — always works
    if (normalizedBlock === t) return true;

    // 2. Word-boundary matching (bi-directional)
    //    Only when both sides are >= 3 chars to prevent single-letter
    //    blocks (R, O, D) from matching inside "GOLD CIRCLE RED" etc.
    if (normalizedBlock.length >= 3 && t.length >= 3) {
      const blockRegex = new RegExp(`\\b${escapeRegex(normalizedBlock)}\\b`);
      const targetRegex = new RegExp(`\\b${escapeRegex(t)}\\b`);
      if (blockRegex.test(t) || targetRegex.test(normalizedBlock)) return true;
    }

    // 3. Bütün-token eşleşmesi (bölüm numaraları için):
    //    "139" ↔ "Settore 139", "B12" ↔ "BLOCCO B12" eşleşir;
    //    "12" ↔ "Settore 112" ve "B1" ↔ "B12" EŞLEŞMEZ (eskiden alt dizgi araması yüzünden eşleşiyordu).
    const blockTokens = tokenize(normalizedBlock);
    const targetTokens = tokenize(t);
    if (blockTokens.length > 0 && targetTokens.length > 0) {
      // Boşluksuz yazım: "SETTORE139" ↔ "Settore 139"
      if (blockTokens.join("") === targetTokens.join("")) return true;

      const [shorter, longer] =
        blockTokens.length <= targetTokens.length ? [blockTokens, targetTokens] : [targetTokens, blockTokens];
      const compact = shorter.join("");
      // Tek harf / tek rakam gibi çok kısa girdiler yalnızca birebir eşleşir (kural 1)
      const specificEnough = /\d/.test(compact) ? compact.length >= 2 : compact.length >= 3;
      if (specificEnough && containsTokenRun(longer, shorter)) return true;
    }

    return false;
  });
}

// ── Lite Mode Evaluator ───────────────────────────────────────────────

/**
 * Evaluates ticket availability using only page-level price category data.
 * Used as a fallback when SeatMapHandler / mapping / availability APIs fail.
 *
 * This is the single source of truth for lite mode evaluation — previously
 * duplicated 5 times across fetch-ticketone.js.
 *
 * @param {object} params
 * @param {Array} params.categories - Price categories from token harvest
 * @param {string|null} params.section - Comma-separated section filter
 * @param {number|null} params.maxPrice - Max price in eurocents (null = no limit)
 * @param {string} params.eventName - Event display name
 * @param {number} params.startTime - Performance timer start (Date.now())
 * @returns {object} Standardized availability result with success: true
 */
export function evaluateLiteMode({ categories = [], section, minSeats = 1, maxPrice, eventName, startTime }) {
  let isAvailable = false;
  let foundPrice = null;
  let priceExceeded = false;
  const foundSectionsSet = new Set();

  // Filter categories by section name if specified
  const matchingCategories = section
    ? categories.filter((pc) => matchesSection(pc.name, section))
    : categories;

  // Lite mode'da koltuk verisi yoktur; yan yana koltuk doğrulanamaz. Yalnızca sayfanın bildirdiği
  // adet sınırı uygulanır: kategori tek seferde minSeats kadar bilet sattırmıyorsa eşleşmez.
  const allowsQuantity = (pc) => !pc.maxAmount || (minSeats || 1) <= pc.maxAmount;
  // Fiyatı okunamayan kategori 0 € sayılmaz: maxPrice varsa değerlendirilemez ve atlanır.
  const priceKnown = (pc) => pc.priceCents > 0;

  const sellable = matchingCategories.filter((pc) => pc.available && allowsQuantity(pc));

  // Find available categories within budget
  const availableInBudget = sellable.filter(
    (pc) => (priceKnown(pc) ? !maxPrice || pc.priceCents <= maxPrice : !maxPrice)
  );
  const availableOverBudget = sellable.filter(
    (pc) => priceKnown(pc) && maxPrice && pc.priceCents > maxPrice
  );

  if (availableInBudget.length > 0) {
    isAvailable = true;
    const priced = availableInBudget.filter(priceKnown);
    if (priced.length > 0) {
      let cheapest = priced[0];
      for (const pc of priced) {
        if (pc.priceCents < cheapest.priceCents) cheapest = pc;
      }
      foundPrice = cheapest.priceCents;
      for (const pc of priced) {
        if (pc.priceCents === foundPrice) foundSectionsSet.add(pc.name);
      }
    } else {
      // Satışta ama fiyatı okunamadı: fiyatsız bildir
      for (const pc of availableInBudget) foundSectionsSet.add(pc.name);
    }
  } else if (availableOverBudget.length > 0) {
    priceExceeded = true;
    let cheapest = availableOverBudget[0];
    for (const pc of availableOverBudget) {
      if (pc.priceCents < cheapest.priceCents) cheapest = pc;
    }
    foundPrice = cheapest.priceCents;
    for (const pc of availableOverBudget) {
      if (pc.priceCents === foundPrice) foundSectionsSet.add(pc.name);
    }
  }

  const latencyMs = Date.now() - startTime;
  const foundSection =
    foundSectionsSet.size > 0 ? Array.from(foundSectionsSet).join(", ") : null;
  const anyCategoryAvailable = categories.some((pc) => pc.available);

  console.log(
    `[SCRAPER-TICKETONE] 📋 Lite result: available=${isAvailable}, price=${foundPrice}, exceeded=${priceExceeded}, ` +
      `section="${foundSection}", availCategories=${matchingCategories.filter((c) => c.available).length}/${categories.length}, latency=${latencyMs}ms`
  );

  return {
    success: true,
    isAvailable,
    foundPrice,
    priceExceeded,
    foundSection,
    placesCount: anyCategoryAvailable ? null : 0, // null when open GA/fast-booking (unknown exact count); 0 when sold out
    eventName,
    latencyMs,
    liteMode: true,
  };
}

// ── Eventim Seatmap v7 URL & Header Builders ──────────────────────────

function resolveEventimUrl(url, server) {
  if (!url) return null;
  return url.startsWith("http") ? url : `${server}${url}`;
}

function appendSeatPlanGroup(url, seatPlanGroup) {
  if (!url || !seatPlanGroup) return url;
  if (/[?&]seatPlanGroup=/.test(url)) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}seatPlanGroup=${encodeURIComponent(seatPlanGroup)}`;
}

/**
 * Builds the Eventim Seatmap v7 API URLs (seatmap, mapping, availability).
 * Handles package events by appending `seatPlanGroup` to all three URLs.
 */
export function buildEventimV7Urls(opts) {
  const server = opts.server || "https://public-api.eventim.com";
  const cType = opts.cType || "web";
  const cId = opts.cId;
  const evId = opts.evId;

  const mappingUrl = appendSeatPlanGroup(
    resolveEventimUrl(opts.mappingUrl, server),
    opts.seatPlanGroup,
  );
  const availabilityUrl = appendSeatPlanGroup(
    resolveEventimUrl(opts.availabilityUrl, server),
    opts.seatPlanGroup,
  );

  let seatmapUrl;
  if (mappingUrl && mappingUrl.includes("/seatmap/api/public/mapping/")) {
    const rawSeatmap = mappingUrl.replace(
      "/seatmap/api/public/mapping/",
      "/seatmap/api/public/seatmap/",
    );
    if (/[?&]generateTiles=/.test(rawSeatmap)) {
      seatmapUrl = rawSeatmap;
    } else {
      const qIdx = rawSeatmap.indexOf("?");
      seatmapUrl =
        qIdx !== -1
          ? `${rawSeatmap.slice(0, qIdx + 1)}generateTiles=false&${rawSeatmap.slice(qIdx + 1)}`
          : `${rawSeatmap}?generateTiles=false`;
    }
  } else {
    const base = `${server}/seatmap/api/public/seatmap/${cType}-${cId}-${evId}?generateTiles=false${opts.additionalRequestParams || ""}&a_holds=1&a_rowRules=1`;
    seatmapUrl = appendSeatPlanGroup(base, opts.seatPlanGroup);
  }

  return { seatmapUrl, mappingUrl, availabilityUrl };
}

/**
 * Standard request headers for Eventim Seatmap API v7.
 */
export function EVENTIM_V7_HEADERS(userAgent, origin, referer) {
  return {
    "User-Agent": userAgent,
    Accept: "application/json",
    "x-version": "7.0.1",
    Origin: origin,
    Referer: referer,
  };
}

// ── SeatMapHandler URL Builder ────────────────────────────────────────

/**
 * Builds the SeatMapHandler API URL from seatmap options.
 * Single source of truth — previously duplicated 4+ times.
 *
 * @param {object} opts - seatmapOptions from token harvest
 * @param {number|string} [areaId=0] - Area ID (0 = overview, specific value = block detail)
 * @returns {string} Full SeatMapHandler URL
 */
export function buildSeatMapUrl(opts, areaId = 0) {
  return (
    `${opts.server}/seatmap/api/SeatMapHandler` +
    `?smcVersion=v6.1&version=v6.2.11` +
    `&cType=${opts.cType}&cId=${opts.cId}` +
    `&evId=${opts.evId}` +
    `&a_holds=1&a_rowRules=1` +
    opts.additionalRequestParams +
    (opts.seatPlanGroup ? `&seatPlanGroup=${opts.seatPlanGroup}` : "") +
    `&fun=json&areaId=${areaId}`
  );
}
