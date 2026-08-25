/**
 * Determines whether to notify based on the query result.
 *
 * @param {object} result - Result from runQuery() or runQueryGroup()
 * @returns {{shouldNotify: boolean, reason: string|null}}
 */
export function buildNotificationDecision(result) {
  if (result.errorCategory) {
    return { shouldNotify: false, reason: "HAS_ERROR" };
  }

  // Price exceeded is not actionable — do not notify
  if (result.priceExceeded) {
    return { shouldNotify: false, reason: "PRICE_EXCEEDED" };
  }

  if (!result.currentIsAvailable) {
    return { shouldNotify: false, reason: null };
  }

  // Case 1: First time tickets become available (previously unavailable -> now available)
  if (result.previousIsAvailable === false && result.currentIsAvailable === true) {
    return { shouldNotify: true, reason: "BECAME_AVAILABLE" };
  }

  // Case 2: Already available, but new/different section(s) outside previous found sections appeared
  if (result.previousIsAvailable === true && result.currentIsAvailable === true) {
    const prevSections = parseSectionTokens(
      result.previousFoundSection ?? result.previousQuery?.foundSection
    );
    const currSections = parseSectionTokens(
      result.currentFoundSection ?? result.updatedQuery?.foundSection ?? result.foundSection
    );

    // If current check found named sections and at least one is NOT in the previous found sections:
    if (currSections.size > 0) {
      const hasNewSection = [...currSections].some((sec) => !prevSections.has(sec));
      if (hasNewSection) {
        return { shouldNotify: true, reason: "NEW_SECTIONS_FOUND" };
      }
    }
  }

  return { shouldNotify: false, reason: null };
}

/**
 * Parses a comma-separated section string into a normalized Set of section names (uppercase, trimmed).
 *
 * @param {string|null|undefined} sectionStr
 * @returns {Set<string>}
 */
export function parseSectionTokens(sectionStr) {
  if (!sectionStr || typeof sectionStr !== "string") {
    return new Set();
  }
  return new Set(
    sectionStr
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter((s) => s.length > 0)
  );
}

