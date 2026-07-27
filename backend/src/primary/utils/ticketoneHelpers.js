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

    // 3. Numeric/alphanumeric matching for section numbers:
    //    "139" vs "Settore 139", "BLOCCO B12" vs "B12"
    //    Only when the shorter token has enough specificity to avoid
    //    single-digit blocks (e.g. "3") matching inside "343"
    const numBlock = normalizedBlock.replace(/[^0-9A-Z]/g, "");
    const numTarget = t.replace(/[^0-9A-Z]/g, "");
    if (numBlock && numTarget) {
      const shorter = numBlock.length <= numTarget.length ? numBlock : numTarget;
      const longer = numBlock.length <= numTarget.length ? numTarget : numBlock;
      const isPureNumeric = /^\d+$/.test(shorter);
      const minLen = isPureNumeric ? 2 : 3;
      if (shorter.length >= minLen && longer.includes(shorter)) return true;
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
export function evaluateLiteMode({ categories = [], section, maxPrice, eventName, startTime }) {
  let isAvailable = false;
  let foundPrice = null;
  let priceExceeded = false;
  const foundSectionsSet = new Set();

  // Filter categories by section name if specified
  const matchingCategories = section
    ? categories.filter((pc) => matchesSection(pc.name, section))
    : categories;

  // Find available categories within budget
  const availableInBudget = matchingCategories.filter(
    (pc) => pc.available && (!maxPrice || pc.priceCents <= maxPrice)
  );
  const availableOverBudget = matchingCategories.filter(
    (pc) => pc.available && maxPrice && pc.priceCents > maxPrice
  );

  if (availableInBudget.length > 0) {
    isAvailable = true;
    let cheapest = availableInBudget[0];
    for (const pc of availableInBudget) {
      if (pc.priceCents < cheapest.priceCents) cheapest = pc;
    }
    foundPrice = cheapest.priceCents;
    for (const pc of availableInBudget) {
      if (pc.priceCents === foundPrice) foundSectionsSet.add(pc.name);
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
    placesCount: null, // no seat-level data in lite mode
    eventName,
    latencyMs,
    liteMode: true,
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
