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
 * Matches user section input against block names or category names.
 * Supports comma-separated multi-section queries.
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
    if (normalizedBlock === t) return true;
    if (normalizedBlock.includes(t) || t.includes(normalizedBlock)) return true;
    // Numeric matching: "139" matches "Settore 139", "BLOCCO B12" matches "B12"
    const numBlock = normalizedBlock.replace(/[^0-9A-Z]/g, "");
    const numTarget = t.replace(/[^0-9A-Z]/g, "");
    if (numBlock && numTarget && (numBlock.includes(numTarget) || numTarget.includes(numBlock))) {
      return true;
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
