import prisma from "../../prisma.js";

/**
 * Number of candidates to fetch for priority-weighted scoring.
 */
const CANDIDATE_POOL_SIZE = 50;

/**
 * Maps site identifiers to the DB fields they use for URL and section.
 *
 * ┌──────────┬─────────────────────┬──────────────────┐
 * │ Site     │ URL Field           │ Section Field    │
 * ├──────────┼─────────────────────┼──────────────────┤
 * │ viagogo  │ eventUrl            │ section          │
 * │ stubhub  │ stubhubEventUrl     │ stubhubSection   │
 * │ (yeni)   │ <site>EventUrl      │ <site>Section    │
 * └──────────┴─────────────────────┴──────────────────┘
 *
 * Yeni site eklerken buraya bir satır eklemek yeterli.
 */
export const SITE_FIELDS = {
  viagogo:  { urlField: "eventUrl",         sectionField: "section",        priceField: "viagogoPrice",  currencyField: "viagogoCurrency",  foundSectionField: "viagogoFoundSection",  placesCountField: "viagogoPlacesCount",  totalPlacesCountField: "viagogoTotalPlacesCount",  errorField: "viagogoError" },
  stubhub:  { urlField: "stubhubEventUrl",  sectionField: "stubhubSection", priceField: "stubhubPrice",  currencyField: "stubhubCurrency",  foundSectionField: "stubhubFoundSection",  placesCountField: "stubhubPlacesCount",  totalPlacesCountField: "stubhubTotalPlacesCount",  errorField: "stubhubError" },
  gigsberg: { urlField: "gigsbergEventUrl", sectionField: "gigsbergSection",priceField: "gigsbergPrice", currencyField: "gigsbergCurrency", foundSectionField: "gigsbergFoundSection", placesCountField: "gigsbergPlacesCount", totalPlacesCountField: "gigsbergTotalPlacesCount", errorField: "gigsbergError" },
  vivid:    { urlField: "vividEventUrl",    sectionField: "vividSection",   priceField: "vividPrice",    currencyField: "vividCurrency",    foundSectionField: "vividFoundSection",    placesCountField: "vividPlacesCount",    totalPlacesCountField: "vividTotalPlacesCount",    errorField: "vividError" },
  ticombo:  { urlField: "ticomboEventUrl",  sectionField: "ticomboSection", priceField: "ticomboPrice",  currencyField: "ticomboCurrency",  foundSectionField: "ticomboFoundSection",  placesCountField: "ticomboPlacesCount",  totalPlacesCountField: "ticomboTotalPlacesCount",  errorField: "ticomboError" },
  tixstock: { urlField: "tixstockEventUrl", sectionField: "tixstockSection", priceField: "tixstockPrice",  currencyField: "tixstockCurrency",  foundSectionField: "tixstockFoundSection",  placesCountField: "tixstockPlacesCount",  totalPlacesCountField: "tixstockTotalPlacesCount",  errorField: "tixstockError" },
};

/**
 * Computes a priority-weighted staleness score for a secondary query,
 * relative to when a SPECIFIC SITE last checked it.
 *
 * Formula: score = secondsSinceLastSiteCheck × (1 + priority²)
 */
function computeSiteScore(query, lastSiteCheck) {
  const now = Date.now();
  const lastChecked = lastSiteCheck ? new Date(lastSiteCheck).getTime() : 0;
  const secondsSinceLastCheck = (now - lastChecked) / 1000;
  const priority = query.priority ?? 5;
  return secondsSinceLastCheck * (1 + priority * priority);
}

/**
 * Returns the next SecondaryQuery to run for a given site.
 *
 * Each site has its OWN scheduling cycle — when Viagogo checks a query,
 * it doesn't affect when StubHub should check the same query.
 *
 * Queries are filtered by the site's URL field being non-empty,
 * so each site only processes queries that have a matching URL.
 *
 * @param {string} site - Site identifier ("viagogo", "stubhub", etc.)
 * @returns {Promise<object|null>} The highest-scoring query, or null
 */
export async function getNextSecondaryQueryForSite(site) {
  const siteConfig = SITE_FIELDS[site];
  if (!siteConfig) {
    console.warn(`[secondary-scheduler] Unknown site: ${site}`);
    return null;
  }

  // Build URL filter — only fetch queries where this site's URL field is populated
  const urlFieldFilter = {
    [siteConfig.urlField]: { not: { in: ["", null] } },
  };

  // Viagogo uses eventUrl which is String (not nullable), others are String? (nullable)
  // For viagogo: eventUrl != ""
  // For stubhub: stubhubEventUrl != null AND stubhubEventUrl != ""
  const whereClause = {
    isActive: true,
    status: { notIn: ["STOPPED", "PURCHASED"] },
  };

  if (site === "viagogo") {
    whereClause.eventUrl = { not: "" };
  } else {
    // Nullable String: must be both not null AND not empty
    whereClause.AND = [
      { [siteConfig.urlField]: { not: null } },
      { [siteConfig.urlField]: { not: "" } },
    ];
  }

  // Phase 0: Prioritise queries that have NEVER been checked by this site yet
  const neverChecked = await prisma.secondaryQuery.findFirst({
    where: {
      ...whereClause,
      results: {
        none: { site },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  if (neverChecked) {
    return neverChecked;
  }

  // Phase 1: Fetch all eligible queries for this site with their latest check result
  const candidates = await prisma.secondaryQuery.findMany({
    where: whereClause,
    include: {
      results: {
        where: { site },
        orderBy: { checkedAt: "desc" },
        take: 1,
        select: { checkedAt: true },
      },
    },
  });

  if (candidates.length === 0) return null;

  // Score each candidate based on when THIS SITE last checked it
  let best = null;
  let bestScore = -1;

  for (const q of candidates) {
    const lastSiteCheck = q.results?.[0]?.checkedAt || null;
    const score = computeSiteScore(q, lastSiteCheck);

    if (score > bestScore) {
      best = q;
      bestScore = score;
    }
  }

  // Clean up the included results before returning
  if (best) {
    delete best.results;
  }

  return best;
}

/* ======================================================================
 * Site-specific convenience exports
 * ====================================================================== */

export async function getNextViagogoQuery() {
  return getNextSecondaryQueryForSite("viagogo");
}

export async function getNextStubHubQuery() {
  return getNextSecondaryQueryForSite("stubhub");
}

export async function getNextGigsbergQuery() {
  return getNextSecondaryQueryForSite("gigsberg");
}

// Legacy: backwards compatible — defaults to viagogo
export async function getNextSecondaryQuery() {
  return getNextSecondaryQueryForSite("viagogo");
}
