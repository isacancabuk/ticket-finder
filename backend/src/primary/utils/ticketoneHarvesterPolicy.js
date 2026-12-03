export const TICKETONE_HARVESTER_DEFAULTS = Object.freeze({
  minGapMs: 18000,
  maxGapMs: 60000,
  navJitterMs: 4000,
  postNavSettleMs: 2500,
  liteCacheMin: 15,
  globalCooldownBaseMs: 3 * 60 * 1000,
  globalCooldownMaxMs: 15 * 60 * 1000,
  halfOpenDistinctFailThreshold: 1,
  gapDecreaseStepMs: 2000,
  successesPerDecrease: 4,
  originWarmCooldownMs: 30000,
});

function readPositiveNumber(raw, fallback) {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

export function buildTicketOneGuardOptions(env = process.env) {
  return {
    baseGapMs: readPositiveNumber(
      env?.TICKETONE_MIN_GAP_MS,
      TICKETONE_HARVESTER_DEFAULTS.minGapMs,
    ),
    maxGapMs: readPositiveNumber(
      env?.TICKETONE_MAX_GAP_MS,
      TICKETONE_HARVESTER_DEFAULTS.maxGapMs,
    ),
    gapIncreaseFactor: 1.5,
    gapDecreaseStepMs: TICKETONE_HARVESTER_DEFAULTS.gapDecreaseStepMs,
    successesPerDecrease: TICKETONE_HARVESTER_DEFAULTS.successesPerDecrease,
    eventCooldownBaseMs: 120 * 1000,
    eventCooldownMaxMs: 15 * 60 * 1000,
    globalDistinctThreshold: 2,
    globalConsecutiveThreshold: 2,
    globalWindowMs: 5 * 60 * 1000,
    globalCooldownBaseMs: readPositiveNumber(
      env?.TICKETONE_GLOBAL_COOLDOWN_BASE_MS,
      TICKETONE_HARVESTER_DEFAULTS.globalCooldownBaseMs,
    ),
    globalCooldownMaxMs: readPositiveNumber(
      env?.TICKETONE_GLOBAL_COOLDOWN_MAX_MS,
      TICKETONE_HARVESTER_DEFAULTS.globalCooldownMaxMs,
    ),
    probeEventCooldownMs: 15 * 60 * 1000,
    halfOpenDistinctFailThreshold:
      TICKETONE_HARVESTER_DEFAULTS.halfOpenDistinctFailThreshold,
  };
}

export function shouldWarmTicketOneOrigin({
  forceWarm = false,
  isRecoveryProbe = false,
  currentUrl = "",
  currentHtmlBlocked = false,
  lastWarmAt = 0,
  now = Date.now(),
  warmCooldownMs = TICKETONE_HARVESTER_DEFAULTS.originWarmCooldownMs,
} = {}) {
  if (forceWarm) return true;
  if (!String(currentUrl || "").startsWith("https://www.ticketone.it")) {
    return true;
  }
  if (currentHtmlBlocked) return true;
  if (isRecoveryProbe) {
    if (!lastWarmAt || lastWarmAt <= 0) return true;
    return now - lastWarmAt >= warmCooldownMs;
  }
  return false;
}

export function computeRemainingGapMs({
  lastNavigationAt = 0,
  now = Date.now(),
  currentGapMs = TICKETONE_HARVESTER_DEFAULTS.minGapMs,
  jitterMs = 0,
} = {}) {
  if (!lastNavigationAt || lastNavigationAt <= 0) return 0;
  const gap = Math.max(0, Number(currentGapMs) || 0);
  const jitter = Math.max(0, Number(jitterMs) || 0);
  const elapsed = Math.max(0, now - lastNavigationAt);
  return Math.max(0, gap + jitter - elapsed);
}

export function isSecurityBlockHtml(html) {
  if (!html) return false;
  const lower = String(html).toLowerCase();
  if (
    lower.includes("access denied") ||
    lower.includes("error 15") ||
    lower.includes("blocked by our security")
  ) {
    return true;
  }
  if (
    lower.includes("reference #") &&
    lower.includes("edgesuite.net") &&
    !lower.includes("application/configuration")
  ) {
    return true;
  }
  return false;
}
