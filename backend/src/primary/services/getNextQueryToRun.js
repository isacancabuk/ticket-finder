import prisma from "../../prisma.js";
import { isFrEventCoolingDown } from "../utils/frProxyClient.js";
import {
  syncTicketOneHarvesterState,
  getTicketOneGlobalCooldownSec,
  isTicketOneEventCoolingDown,
} from "../utils/ticketoneTokenProvider.js";
import {
  syncEventimHarvesterState,
  getEventimPortalCooldownSec,
  isEventimEventCoolingDown,
} from "../utils/eventimTokenProvider.js";
import { getEventimPortalInfo } from "../utils/seeticketsParser.js";

/**
 * Tracks the domain of the last selected query so the scheduler can
 * avoid picking the same domain back-to-back when alternatives exist.
 * Resets to null on server restart (acceptable — first tick uses oldest-first).
 */
let lastSelectedDomain = null;

/** Shared filter: exclude STOPPED and PURCHASED queries. */
const ELIGIBLE_WHERE = {
  status: { notIn: ["STOPPED", "PURCHASED"] },
};

/** Shared ordering: oldest-checked first, new queries first. */
const OLDEST_FIRST = [
  { lastCheckedAt: { sort: "asc", nulls: "first" } },
  { createdAt: "asc" },
];

/** Number of candidates to fetch for priority-weighted scoring. */
const CANDIDATE_POOL_SIZE = 50;

/**
 * Computes a priority-weighted staleness score for a query.
 *
 * Formula: score = secondsSinceLastCheck × (1 + priority²)
 *
 * Quadratic scaling ensures high-priority queries get a dramatic advantage:
 *   - Priority 0:  multiplier = 1×   (baseline)
 *   - Priority 3:  multiplier = 10×
 *   - Priority 5:  multiplier = 26×  (default)
 *   - Priority 7:  multiplier = 50×
 *   - Priority 10: multiplier = 101× (p10 is ~3.9× faster than p5)
 *
 * Time always dominates eventually (anti-starvation guarantee):
 * a p=0 query waiting 101 seconds outscores a p=10 query at 1 second.
 *
 * @param {object} query - Query record with lastCheckedAt and priority fields
 * @returns {number} Weighted staleness score
 */
function computePriorityScore(query) {
  const now = Date.now();
  const lastChecked = query.lastCheckedAt
    ? new Date(query.lastCheckedAt).getTime()
    : 0; // never-checked queries get maximum staleness
  const secondsSinceLastCheck = (now - lastChecked) / 1000;
  const priority = query.priority ?? 5;
  return secondsSinceLastCheck * (1 + priority * priority);
}

/**
 * Selects the highest-scoring query from a pool of candidates.
 *
 * @param {Array} candidates - Array of query records
 * @returns {object|null} The highest-scoring query, or null if empty
 */
function selectByPriorityScore(candidates) {
  if (!candidates || candidates.length === 0) return null;
  let best = candidates[0];
  let bestScore = computePriorityScore(best);

  for (let i = 1; i < candidates.length; i++) {
    const score = computePriorityScore(candidates[i]);
    if (score > bestScore) {
      best = candidates[i];
      bestScore = score;
    }
  }
  return best;
}

/**
 * Returns the next query that should be checked by the scheduler.
 *
 * Selection logic:
 *   0. Never-checked queries are prioritised first (lastCheckedAt IS NULL).
 *   1. Fetch top candidates ordered by lastCheckedAt ASC (stale-first).
 *   2. Apply priority-weighted scoring to select the best candidate.
 *   3. Domain diversity: prefer queries from a different domain than last time.
 *
 * @returns {Promise<import("@prisma/client").Query | null>}
 */
export async function getNextQueryToRun() {
  // Phase 0: prioritise queries that have NEVER been checked yet
  const neverChecked = await prisma.query.findFirst({
    where: {
      ...ELIGIBLE_WHERE,
      lastCheckedAt: null,
    },
    orderBy: { createdAt: "asc" },
  });

  if (neverChecked) {
    lastSelectedDomain = neverChecked.domain;
    return neverChecked;
  }

  // Phase 1: try to pick from a different domain than last time (diversity)
  if (lastSelectedDomain) {
    const candidates = await prisma.query.findMany({
      where: {
        ...ELIGIBLE_WHERE,
        domain: { not: lastSelectedDomain },
      },
      orderBy: OLDEST_FIRST,
      take: CANDIDATE_POOL_SIZE,
    });

    const preferred = selectByPriorityScore(candidates);
    if (preferred) {
      lastSelectedDomain = preferred.domain;
      return preferred;
    }
  }

  // Phase 2: fallback — all eligible queries from any domain
  const candidates = await prisma.query.findMany({
    where: ELIGIBLE_WHERE,
    orderBy: OLDEST_FIRST,
    take: CANDIDATE_POOL_SIZE,
  });

  const fallback = selectByPriorityScore(candidates);
  if (fallback) {
    lastSelectedDomain = fallback.domain;
  }

  return fallback;
}

/**
 * Returns the next UK query that should be checked.
 * Used by the dedicated UK scheduler lane.
 *
 * @returns {Promise<import("@prisma/client").Query | null>}
 */
export async function getNextUKQueryToRun() {
  // Prioritise never-checked queries
  const neverChecked = await prisma.query.findFirst({
    where: {
      ...ELIGIBLE_WHERE,
      domain: "UK",
      site: { notIn: ["FANSALE", "EVENTIM"] },
      lastCheckedAt: null,
    },
    orderBy: { createdAt: "asc" },
  });

  if (neverChecked) return neverChecked;

  const candidates = await prisma.query.findMany({
    where: {
      ...ELIGIBLE_WHERE,
      domain: "UK",
      site: { notIn: ["FANSALE", "EVENTIM"] },
    },
    orderBy: OLDEST_FIRST,
    take: CANDIDATE_POOL_SIZE,
  });

  return selectByPriorityScore(candidates);
}

/**
 * Returns the next non-UK query (PL, BE, SE, CH, AT, DK, CZ, AE, FI, SG, ANDRE, HU, or FEVER) that should be checked.
 * Used by the dedicated non-UK scheduler lane.
 * NOTE: DE, ES, NL now have dedicated lanes. IT queries are also excluded.
 *
 * @returns {Promise<import("@prisma/client").Query | null>}
 */
export async function getNextNonUKQueryToRun() {
  // Prioritise never-checked queries
  const neverChecked = await prisma.query.findFirst({
    where: {
      ...ELIGIBLE_WHERE,
      domain: { in: ["PL", "BE", "SE", "CH", "AT", "DK", "CZ", "AE", "FI", "SG", "ANDRE", "HU", "FEVER"] },
      site: { notIn: ["FANSALE", "EVENTIM"] },
      lastCheckedAt: null,
    },
    orderBy: { createdAt: "asc" },
  });

  if (neverChecked) return neverChecked;

  const candidates = await prisma.query.findMany({
    where: {
      ...ELIGIBLE_WHERE,
      domain: { in: ["PL", "BE", "SE", "CH", "AT", "DK", "CZ", "AE", "FI", "SG", "ANDRE", "HU", "FEVER"] },
      site: { notIn: ["FANSALE", "EVENTIM"] },
    },
    orderBy: OLDEST_FIRST,
    take: CANDIDATE_POOL_SIZE,
  });

  return selectByPriorityScore(candidates);
}

/**
 * Returns the next DE query that should be checked.
 * Used by the dedicated DE scheduler lane.
 *
 * @returns {Promise<import("@prisma/client").Query | null>}
 */
export async function getNextDEQueryToRun() {
  const neverChecked = await prisma.query.findFirst({
    where: {
      ...ELIGIBLE_WHERE,
      domain: "DE",
      site: { notIn: ["FANSALE", "EVENTIM"] },
      lastCheckedAt: null,
    },
    orderBy: { createdAt: "asc" },
  });

  if (neverChecked) return neverChecked;

  const candidates = await prisma.query.findMany({
    where: {
      ...ELIGIBLE_WHERE,
      domain: "DE",
      site: { notIn: ["FANSALE", "EVENTIM"] },
    },
    orderBy: OLDEST_FIRST,
    take: CANDIDATE_POOL_SIZE,
  });

  return selectByPriorityScore(candidates);
}

/**
 * Returns the next ES query that should be checked.
 * Used by the dedicated ES scheduler lane.
 *
 * @returns {Promise<import("@prisma/client").Query | null>}
 */
export async function getNextESQueryToRun() {
  const neverChecked = await prisma.query.findFirst({
    where: {
      ...ELIGIBLE_WHERE,
      domain: "ES",
      site: { notIn: ["FANSALE", "EVENTIM"] },
      lastCheckedAt: null,
    },
    orderBy: { createdAt: "asc" },
  });

  if (neverChecked) return neverChecked;

  const candidates = await prisma.query.findMany({
    where: {
      ...ELIGIBLE_WHERE,
      domain: "ES",
      site: { notIn: ["FANSALE", "EVENTIM"] },
    },
    orderBy: OLDEST_FIRST,
    take: CANDIDATE_POOL_SIZE,
  });

  return selectByPriorityScore(candidates);
}

/**
 * Returns the next NL query that should be checked.
 * Used by the dedicated NL scheduler lane.
 *
 * @returns {Promise<import("@prisma/client").Query | null>}
 */
export async function getNextNLQueryToRun() {
  const neverChecked = await prisma.query.findFirst({
    where: {
      ...ELIGIBLE_WHERE,
      domain: "NL",
      site: { notIn: ["FANSALE", "EVENTIM"] },
      lastCheckedAt: null,
    },
    orderBy: { createdAt: "asc" },
  });

  if (neverChecked) return neverChecked;

  const candidates = await prisma.query.findMany({
    where: {
      ...ELIGIBLE_WHERE,
      domain: "NL",
      site: { notIn: ["FANSALE", "EVENTIM"] },
    },
    orderBy: OLDEST_FIRST,
    take: CANDIDATE_POOL_SIZE,
  });

  return selectByPriorityScore(candidates);
}

/**
 * Returns the next FR query that should be checked.
 * Used by the dedicated FR scheduler lane.
 *
 * @returns {Promise<import("@prisma/client").Query | null>}
 */
export async function getNextFRQueryToRun() {
  // Prioritise never-checked queries (soğuma süresinde olmayanlar)
  const neverCheckedList = await prisma.query.findMany({
    where: {
      ...ELIGIBLE_WHERE,
      domain: "FR",
      lastCheckedAt: null,
    },
    orderBy: { createdAt: "asc" },
    take: CANDIDATE_POOL_SIZE,
  });

  const eligibleNeverChecked = neverCheckedList.find((q) => !isFrEventCoolingDown(q.eventId));
  if (eligibleNeverChecked) return eligibleNeverChecked;

  const candidates = await prisma.query.findMany({
    where: {
      ...ELIGIBLE_WHERE,
      domain: "FR",
    },
    orderBy: OLDEST_FIRST,
    take: CANDIDATE_POOL_SIZE,
  });

  const nonCooling = candidates.filter((q) => !isFrEventCoolingDown(q.eventId));
  if (nonCooling.length === 0) {
    // Tüm FR etkinlikleri şu an blok soğuma süresinde — gereksiz proxy/DB yükü yaratma
    return null;
  }

  return selectByPriorityScore(nonCooling);
}

/**
 * Returns the next MX or AU (quickpicks) query that should be checked.
 * Used by the dedicated MX scheduler lane.
 *
 * @returns {Promise<import("@prisma/client").Query | null>}
 */
export async function getNextMXQueryToRun() {
  // Prioritise never-checked queries
  const neverChecked = await prisma.query.findFirst({
    where: {
      ...ELIGIBLE_WHERE,
      domain: { in: ["MX", "AU"] },
      lastCheckedAt: null,
    },
    orderBy: { createdAt: "asc" },
  });

  if (neverChecked) return neverChecked;

  const candidates = await prisma.query.findMany({
    where: {
      ...ELIGIBLE_WHERE,
      domain: { in: ["MX", "AU"] },
    },
    orderBy: OLDEST_FIRST,
    take: CANDIDATE_POOL_SIZE,
  });

  return selectByPriorityScore(candidates);
}

/**
 * Returns the next FIFA query that should be checked.
 * Used by the dedicated FIFA scheduler lane.
 *
 * @returns {Promise<import("@prisma/client").Query | null>}
 */
export async function getNextFIFAQueryToRun() {
  // Prioritise never-checked queries
  const neverChecked = await prisma.query.findFirst({
    where: {
      ...ELIGIBLE_WHERE,
      domain: "FIFA",
      lastCheckedAt: null,
    },
    orderBy: { createdAt: "asc" },
  });

  if (neverChecked) return neverChecked;

  const candidates = await prisma.query.findMany({
    where: {
      ...ELIGIBLE_WHERE,
      domain: "FIFA",
    },
    orderBy: OLDEST_FIRST,
    take: CANDIDATE_POOL_SIZE,
  });

  return selectByPriorityScore(candidates);
}

/**
 * Returns the next Fansale query that should be checked.
 * Used by the dedicated Fansale scheduler lane.
 *
 * @returns {Promise<import("@prisma/client").Query | null>}
 */
export async function getNextFansaleQueryToRun() {
  // Prioritise never-checked queries
  const neverChecked = await prisma.query.findFirst({
    where: {
      ...ELIGIBLE_WHERE,
      site: "FANSALE",
      lastCheckedAt: null,
    },
    orderBy: { createdAt: "asc" },
  });

  if (neverChecked) return neverChecked;

  const candidates = await prisma.query.findMany({
    where: {
      ...ELIGIBLE_WHERE,
      site: "FANSALE",
    },
    orderBy: OLDEST_FIRST,
    take: CANDIDATE_POOL_SIZE,
  });

  return selectByPriorityScore(candidates);
}

/**
 * Returns the next FIFA Shop query that should be checked.
 * Used by the dedicated FIFA Shop scheduler lane.
 * Completely isolated from resale FIFA queries (domain: "FIFA").
 *
 * @returns {Promise<import("@prisma/client").Query | null>}
 */
export async function getNextFIFAShopQueryToRun() {
  // Prioritise never-checked queries
  const neverChecked = await prisma.query.findFirst({
    where: {
      ...ELIGIBLE_WHERE,
      domain: "FIFA_SHOP",
      lastCheckedAt: null,
    },
    orderBy: { createdAt: "asc" },
  });

  if (neverChecked) return neverChecked;

  const candidates = await prisma.query.findMany({
    where: {
      ...ELIGIBLE_WHERE,
      domain: "FIFA_SHOP",
    },
    orderBy: OLDEST_FIRST,
    take: CANDIDATE_POOL_SIZE,
  });

  return selectByPriorityScore(candidates);
}

/**
 * Returns the next Stade de France query that should be checked.
 * Used by the dedicated Stade de France scheduler lane.
 *
 * @returns {Promise<import("@prisma/client").Query | null>}
 */
export async function getNextStDefranceQueryToRun() {
  // Prioritise never-checked queries
  const neverChecked = await prisma.query.findFirst({
    where: {
      ...ELIGIBLE_WHERE,
      domain: "STDEFRANCE",
      lastCheckedAt: null,
    },
    orderBy: { createdAt: "asc" },
  });

  if (neverChecked) return neverChecked;

  const candidates = await prisma.query.findMany({
    where: {
      ...ELIGIBLE_WHERE,
      domain: "STDEFRANCE",
    },
    orderBy: OLDEST_FIRST,
    take: CANDIDATE_POOL_SIZE,
  });

  return selectByPriorityScore(candidates);
}

export async function getNextITQueryToRun() {
  await syncTicketOneHarvesterState();
  const excludedSites =
    getTicketOneGlobalCooldownSec() > 0 ? ["FANSALE", "TICKETONE"] : ["FANSALE"];
  const isCoolingTicketOne = (q) =>
    q.site === "TICKETONE" && isTicketOneEventCoolingDown(q.eventId);

  const neverCheckedPool = await prisma.query.findMany({
    where: {
      ...ELIGIBLE_WHERE,
      domain: "IT",
      site: { notIn: excludedSites },
      lastCheckedAt: null,
    },
    orderBy: { createdAt: "asc" },
    take: CANDIDATE_POOL_SIZE,
  });

  const eligibleNeverChecked = neverCheckedPool.find((q) => !isCoolingTicketOne(q));
  if (eligibleNeverChecked) return eligibleNeverChecked;

  const candidates = await prisma.query.findMany({
    where: {
      ...ELIGIBLE_WHERE,
      domain: "IT",
      site: { notIn: excludedSites },
    },
    orderBy: OLDEST_FIRST,
    take: CANDIDATE_POOL_SIZE,
  });

  const nonCooling = candidates.filter((q) => !isCoolingTicketOne(q));
  if (nonCooling.length === 0) return null;

  return selectByPriorityScore(nonCooling);
}

/**
 * Eventim (eventim.de ve diğer Eventim portalları) sorgularını seçer.
 *
 * @returns {Promise<import("@prisma/client").Query | null>}
 */
export async function getNextEventimQueryToRun() {
  await syncEventimHarvesterState();
  const resolvePortal = (q) =>
    q.eventUrl
      ? getEventimPortalInfo(q.eventUrl).portal
      : q.domain === "UK"
        ? "UK"
        : "DE";
  const isCoolingEventim = (q) => {
    const portalKey = resolvePortal(q);
    return (
      getEventimPortalCooldownSec(portalKey) > 0 ||
      isEventimEventCoolingDown(portalKey, q.eventId)
    );
  };

  const neverCheckedPool = await prisma.query.findMany({
    where: {
      ...ELIGIBLE_WHERE,
      site: "EVENTIM",
      lastCheckedAt: null,
    },
    orderBy: { createdAt: "asc" },
    take: CANDIDATE_POOL_SIZE,
  });

  const eligibleNeverChecked = neverCheckedPool.find((q) => !isCoolingEventim(q));
  if (eligibleNeverChecked) return eligibleNeverChecked;

  const candidates = await prisma.query.findMany({
    where: {
      ...ELIGIBLE_WHERE,
      site: "EVENTIM",
    },
    orderBy: OLDEST_FIRST,
    take: CANDIDATE_POOL_SIZE,
  });

  const nonCooling = candidates.filter((q) => !isCoolingEventim(q));
  if (nonCooling.length === 0) return null;

  return selectByPriorityScore(nonCooling);
}

