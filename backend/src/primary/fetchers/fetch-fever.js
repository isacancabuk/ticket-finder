import { fetchFeverPlanState } from "../utils/feverClient.js";

/**
 * Primary fetcher for Fever (feverup.com).
 * Evaluates fee-inclusive pricing (price + surcharge_per_ticket in cents),
 * zone/category availability, min/max quantity rules, and filter-independent placesCount.
 *
 * @param {object} opts
 * @param {string} opts.eventId
 * @param {string|null} [opts.section]
 * @param {number} [opts.minSeats=1]
 * @param {number|null} [opts.maxPrice=null]
 * @param {string|null} [opts.dbEventName=null]
 * @param {object|null} [opts._sharedData=null]
 * @returns {Promise<object>}
 */
export async function fetchFever({
  eventId,
  section = null,
  minSeats = 1,
  maxPrice = null,
  dbEventName = null,
  _sharedData = null,
}) {
  const start = Date.now();
  try {
    const plan = _sharedData || (await fetchFeverPlanState(eventId));
    const latencyMs = Date.now() - start;

    if (!plan || !plan.ok) {
      return {
        success: false,
        isAvailable: false,
        foundPrice: null,
        priceExceeded: false,
        placesCount: 0,
        foundSection: null,
        eventName: null,
        errorMessage: `${plan?.errorCategory || "UNKNOWN"}: ${plan?.errorMessage || "Fever fetch failed"}`,
        errorCategory: plan?.errorCategory || "UNKNOWN",
        httpStatus: plan?.httpStatus ?? null,
        latencyMs,
      };
    }

    const targets = section
      ? section
          .split(/,+/)
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
      : null;

    const matchingLeaves = targets
      ? plan.leaves.filter((leaf) =>
          targets.some(
            (t) =>
              leaf.sectionCode.toLowerCase() === t ||
              leaf.categoryName.toLowerCase() === t ||
              leaf.legacySectionCode?.toLowerCase() === t ||
              leaf.legacyCategoryName?.toLowerCase() === t ||
              (leaf.tabLabel && leaf.tabLabel.toLowerCase() === t) ||
              leaf.tierLabel.toLowerCase() === t ||
              leaf.sessionId.toLowerCase() === t
          )
        )
      : plan.leaves;

    let warnedSeatMode = false;
    const purchasable = matchingLeaves.filter((leaf) => {
      if (!warnedSeatMode && leaf.seatSelectionMode && leaf.seatSelectionMode !== "none") {
        warnedSeatMode = true;
        console.warn(
          `[SCRAPER-FEVER] ⚠️ event ${eventId} has seat_selection_mode="${leaf.seatSelectionMode}" — Fever SSR exposes zone counts only`
        );
      }
      const stepOk = leaf.stepQuantity <= 1 || minSeats % leaf.stepQuantity === 0;
      return (
        leaf.hasAvailableTickets &&
        leaf.availableTickets >= minSeats &&
        minSeats >= leaf.minNumTickets &&
        minSeats <= leaf.maxNumTickets &&
        stepOk &&
        leaf.totalPriceCents != null
      );
    });

    const withinBudget =
      maxPrice != null
        ? purchasable.filter((l) => l.totalPriceCents <= maxPrice)
        : purchasable;
    const overBudget =
      maxPrice != null
        ? purchasable.filter((l) => l.totalPriceCents > maxPrice)
        : [];

    let isAvailable = false;
    let priceExceeded = false;
    let foundPrice = null;
    let foundSection = null;

    if (withinBudget.length > 0) {
      isAvailable = true;
      priceExceeded = false;
      foundPrice = Math.min(...withinBudget.map((l) => l.totalPriceCents));
      foundSection = [...new Set(withinBudget.map((l) => l.sectionCode))].join(", ");
    } else if (overBudget.length > 0) {
      isAvailable = false;
      priceExceeded = true;
      foundPrice = Math.min(...overBudget.map((l) => l.totalPriceCents));
      foundSection = [...new Set(overBudget.map((l) => l.sectionCode))].join(", ");
    }

    return {
      success: true,
      isAvailable,
      foundPrice,
      priceExceeded,
      placesCount: plan.placesCount,
      foundSection,
      eventName: plan.eventName || dbEventName || "Fever Event",
      eventDate: plan.eventDate || null,
      priceCurrency: plan.priceCurrency || null,
      latencyMs,
      _sharedPayload: plan,
    };
  } catch (err) {
    return {
      success: false,
      isAvailable: false,
      foundPrice: null,
      priceExceeded: false,
      placesCount: 0,
      foundSection: null,
      eventName: null,
      errorMessage: `UNKNOWN: ${err?.message || "Unexpected Fever error"}`,
      errorCategory: "UNKNOWN",
      httpStatus: null,
      latencyMs: Date.now() - start,
    };
  }
}
