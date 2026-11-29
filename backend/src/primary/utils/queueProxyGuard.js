/**
 * Global circuit breaker, per-event cooldown, and AIMD adaptive pacing state machine
 * for queueProxyHarvester (Ticketmaster FR vb.).
 *
 * Saf durum makinesi olarak ayrılmıştır; tarayıcı açmadan birim testleriyle doğrulanabilir.
 */

export function createQueueProxyGuard(opts = {}) {
  const nowFn = opts.now || (() => Date.now());

  const baseGapMs = opts.baseGapMs ?? 8000;
  const maxGapMs = opts.maxGapMs ?? 25000;
  const gapIncreaseFactor = opts.gapIncreaseFactor ?? 1.5;
  const gapDecreaseStepMs = opts.gapDecreaseStepMs ?? 1000;
  const successesPerDecrease = opts.successesPerDecrease ?? 3;

  const eventCooldownBaseMs = opts.eventCooldownBaseMs ?? 30 * 1000;
  const eventCooldownMaxMs = opts.eventCooldownMaxMs ?? 5 * 60 * 1000;

  const globalDistinctThreshold = opts.globalDistinctThreshold ?? 2;
  const globalConsecutiveThreshold = opts.globalConsecutiveThreshold ?? 3;
  const globalWindowMs = opts.globalWindowMs ?? 3 * 60 * 1000;
  const globalCooldownBaseMs = opts.globalCooldownBaseMs ?? 3 * 60 * 1000;
  const globalCooldownMaxMs = opts.globalCooldownMaxMs ?? 15 * 60 * 1000;
  const probeRetrySec = opts.probeRetrySec ?? 15;
  const halfOpenDistinctFailThreshold = opts.halfOpenDistinctFailThreshold ?? 2;
  const probeEventCooldownMs = opts.probeEventCooldownMs ?? 15 * 60 * 1000;

  const alertAfterGlobalStrikes = opts.alertAfterGlobalStrikes ?? 2;
  const alertThrottleMs = opts.alertThrottleMs ?? 30 * 60 * 1000;

  const recentWindowSize = opts.recentWindowSize ?? 50;

  /** @type {Map<string, { until: number, streak: number }>} */
  const eventBlocks = new Map();
  /** @type {Map<string, number>} eventKey -> lastBlockAt */
  const recentBlockedEvents = new Map();
  /** @type {Set<string>} Mevcut half-open turunda 403 alan benzersiz etkinlikler */
  const halfOpenFailedEvents = new Set();
  /** @type {Array<"ok"|"block"|"other">} */
  const recentOutcomes = [];

  let currentGapMs = baseGapMs;
  let consecutiveOk = 0;
  let consecutiveBlocks = 0;

  let globalStreak = 0;
  let globalUntil = 0;
  let probeInFlight = false;

  let lastAlertSentAt = 0;
  let alertActive = false;

  function pushOutcome(outcome) {
    recentOutcomes.push(outcome);
    if (recentOutcomes.length > recentWindowSize) recentOutcomes.shift();
  }

  function pruneRecentBlockedEvents(now) {
    for (const [k, ts] of recentBlockedEvents) {
      if (now - ts > globalWindowMs) recentBlockedEvents.delete(k);
    }
  }

  /**
   * İstek gönderilmeden önce cooldown / global circuit breaker kontrolü.
   * Global pause bitmişse half-open modda yalnızca TEK bir probe isteğine izin verir.
   *
   * @param {string} eventKey
   * @returns {{ blocked: boolean, isProbe?: boolean, result?: object }}
   */
  function acquire(eventKey) {
    const now = nowFn();

    // 1. Global devre kesici açık mı?
    if (globalUntil > now) {
      const retryInSec = Math.max(1, Math.ceil((globalUntil - now) / 1000));
      return {
        blocked: true,
        result: {
          kind: "block",
          status: 403,
          cooldown: true,
          globalCooldown: true,
          retryInSec,
          message: `Global blok bekleme süresi aktif (${retryInSec}s)`,
        },
      };
    }

    // 2. Global bekleme süresi doldu → half-open (farklı etkinliklerle tek tek probe)
    if (globalStreak > 0) {
      if (probeInFlight) {
        return {
          blocked: true,
          result: {
            kind: "block",
            status: 403,
            cooldown: true,
            globalCooldown: true,
            retryInSec: probeRetrySec,
            message: `Global blok toparlanma testi (probe) sürüyor (${probeRetrySec}s)`,
          },
        };
      }
      // Az önce 403 alıp etkinlik soğumasına girmiş aynı etkinlikle tekrar probe yapma
      const eb = eventBlocks.get(eventKey);
      if (eb && now < eb.until) {
        const retryInSec = Math.max(1, Math.ceil((eb.until - now) / 1000));
        return {
          blocked: true,
          result: {
            kind: "block",
            status: 403,
            cooldown: true,
            globalCooldown: false,
            retryInSec,
            message: `Blok bekleme süresi aktif (${retryInSec}s)`,
          },
        };
      }
      probeInFlight = true;
      return { blocked: false, isProbe: true };
    }

    // 3. Etkinlik bazlı cooldown
    const eb = eventBlocks.get(eventKey);
    if (eb && now < eb.until) {
      const retryInSec = Math.max(1, Math.ceil((eb.until - now) / 1000));
      return {
        blocked: true,
        result: {
          kind: "block",
          status: 403,
          cooldown: true,
          globalCooldown: false,
          retryInSec,
          message: `Blok bekleme süresi aktif (${retryInSec}s)`,
        },
      };
    }

    return { blocked: false, isProbe: false };
  }

  /**
   * Probe isteği ağ/timeout/kuyruk gibi blok-dışı bir sonuçla biterse kilidi serbest bırakır.
   */
  function releaseProbeIfNeeded(isProbe) {
    if (isProbe) probeInFlight = false;
  }

  /**
   * Başarılı (2xx) API yanıtı işlenir.
   *
   * @param {string} eventKey
   * @param {boolean} [isProbe=false]
   * @returns {{ recoveredFromGlobal: boolean, shouldSendRecoveryAlert: boolean, gapMs: number }}
   */
  function recordSuccess(eventKey, isProbe = false) {
    const now = nowFn();
    if (isProbe) probeInFlight = false;

    const wasGlobal = globalStreak > 0;
    eventBlocks.delete(eventKey);
    recentBlockedEvents.delete(eventKey);
    consecutiveBlocks = 0;
    consecutiveOk++;
    pushOutcome("ok");

    if (wasGlobal) {
      globalStreak = 0;
      globalUntil = 0;
      recentBlockedEvents.clear();
      halfOpenFailedEvents.clear();
      // Toparlanma sonrası ani yüklenmeyi önlemek için baseGap'ten biraz yüksek tut
      currentGapMs = Math.min(maxGapMs, Math.max(baseGapMs, Math.round(currentGapMs * 0.75)));
    } else if (consecutiveOk % successesPerDecrease === 0) {
      currentGapMs = Math.max(baseGapMs, currentGapMs - gapDecreaseStepMs);
    }

    let shouldSendRecoveryAlert = false;
    if (wasGlobal && alertActive) {
      alertActive = false;
      shouldSendRecoveryAlert = true;
    }

    // Süresi dolmuş eski etkinlik blok kayıtlarını temizle
    for (const [k, v] of eventBlocks) {
      if (v.until <= now && k !== eventKey) eventBlocks.delete(k);
    }

    return {
      recoveredFromGlobal: wasGlobal,
      shouldSendRecoveryAlert,
      gapMs: currentGapMs,
    };
  }

  /**
   * 403 / 429 / {"response":"block"} yanıtı işlenir.
   *
   * @param {string} eventKey
   * @param {boolean} [isProbe=false]
   * @returns {{
   *   key: string,
   *   eventStreak: number,
   *   retryInSec: number,
   *   globalTriggered: boolean,
   *   globalStreak: number,
   *   globalRetryInSec: number,
   *   shouldAlert: boolean,
   *   gapMs: number
   * }}
   */
  function recordBlock(eventKey, isProbe = false) {
    const now = nowFn();
    if (isProbe) probeInFlight = false;

    consecutiveOk = 0;
    consecutiveBlocks++;
    pushOutcome("block");

    // AIMD multiplicative increase
    currentGapMs = Math.min(maxGapMs, Math.max(baseGapMs, Math.round(currentGapMs * gapIncreaseFactor)));

    // Etkinlik bazlı cooldown — ilk blokta bile cooldown uygulanır (30s → 60s → 120s → 240s → 300s)
    // Probe başarısız olduysa o etkinlik uzun soğumaya alınır ki bir sonraki probe farklı etkinlikten seçilsin
    const prev = eventBlocks.get(eventKey);
    const eventStreak = prev ? prev.streak + 1 : 1;
    const baseEventCooldownMs = Math.min(eventCooldownBaseMs * 2 ** (eventStreak - 1), eventCooldownMaxMs);
    const eventCooldownMs = isProbe ? Math.max(baseEventCooldownMs, probeEventCooldownMs) : baseEventCooldownMs;
    eventBlocks.set(eventKey, { until: now + eventCooldownMs, streak: eventStreak });

    let shouldEscalateGlobal = false;
    let probeNeedsAnotherEvent = false;

    if (isProbe) {
      halfOpenFailedEvents.add(eventKey);
      if (halfOpenFailedEvents.size >= halfOpenDistinctFailThreshold) {
        shouldEscalateGlobal = true;
      } else {
        // Tek bir etkinliğin 403 vermesi tüm sistemi kilitlemesin: farklı bir etkinlik daha test edilsin
        probeNeedsAnotherEvent = true;
      }
    } else {
      pruneRecentBlockedEvents(now);
      recentBlockedEvents.set(eventKey, now);
      shouldEscalateGlobal =
        recentBlockedEvents.size >= globalDistinctThreshold ||
        consecutiveBlocks >= globalConsecutiveThreshold;
    }

    let globalTriggered = false;
    let globalRetryInSec = 0;
    let shouldAlert = false;

    if (shouldEscalateGlobal) {
      globalStreak++;
      const globalCooldownMs = Math.min(globalCooldownBaseMs * 2 ** (globalStreak - 1), globalCooldownMaxMs);
      globalUntil = now + globalCooldownMs;
      globalRetryInSec = Math.ceil(globalCooldownMs / 1000);
      globalTriggered = true;
      recentBlockedEvents.clear();
      halfOpenFailedEvents.clear();
      consecutiveBlocks = 0;

      // Global bloğu tetikleyen etkinlik, global süre bitiminden sonra da +60s soğumada kalsın
      // ki bir sonraki half-open probe mutlaka başka bir etkinlikle başlasın
      const curEvent = eventBlocks.get(eventKey);
      const minEventUntil = globalUntil + 60 * 1000;
      if (!curEvent || curEvent.until < minEventUntil) {
        eventBlocks.set(eventKey, { until: minEventUntil, streak: eventStreak });
      }

      if (globalStreak >= alertAfterGlobalStrikes && now - lastAlertSentAt >= alertThrottleMs) {
        lastAlertSentAt = now;
        alertActive = true;
        shouldAlert = true;
      }
    }

    const retryInSec = globalTriggered ? globalRetryInSec : Math.ceil(eventCooldownMs / 1000);

    return {
      key: eventKey,
      eventStreak,
      retryInSec,
      globalTriggered,
      probeNeedsAnotherEvent,
      globalStreak,
      globalRetryInSec,
      shouldAlert,
      gapMs: currentGapMs,
    };
  }

  /**
   * Blok-dışı HTTP / network / queue sonuçlarında sadece istatistik penceresini günceller.
   */
  function recordOther(isProbe = false) {
    if (isProbe) probeInFlight = false;
    pushOutcome("other");
  }

  function isGlobalBlocked() {
    return globalUntil > nowFn() || probeInFlight;
  }

  function getGlobalStreak() {
    return globalStreak;
  }

  function getCurrentGapMs() {
    return currentGapMs;
  }

  function activeEventBlocks() {
    const now = nowFn();
    const out = [];
    for (const [key, b] of eventBlocks) {
      if (now < b.until) {
        out.push({ key, streak: b.streak, retryInSec: Math.ceil((b.until - now) / 1000) });
      }
    }
    return out;
  }

  function getSnapshot() {
    const now = nowFn();
    const globalActive = globalUntil > now;
    const recentBlocks = recentOutcomes.filter((x) => x === "block").length;
    const recentOk = recentOutcomes.filter((x) => x === "ok").length;
    return {
      globalBlock: {
        active: globalActive,
        streak: globalStreak,
        retryInSec: globalActive ? Math.ceil((globalUntil - now) / 1000) : 0,
        untilIso: globalActive ? new Date(globalUntil).toISOString() : null,
        probeInFlight,
      },
      pacing: {
        baseGapMs,
        currentGapMs,
        maxGapMs,
        consecutiveOk,
      },
      recent: {
        windowSize: recentOutcomes.length,
        ok: recentOk,
        block: recentBlocks,
        blockPct: recentOutcomes.length > 0 ? Math.round((recentBlocks / recentOutcomes.length) * 100) : 0,
      },
      blockedEvents: activeEventBlocks(),
    };
  }

  return {
    acquire,
    releaseProbeIfNeeded,
    recordSuccess,
    recordBlock,
    recordOther,
    isGlobalBlocked,
    getGlobalStreak,
    getCurrentGapMs,
    activeEventBlocks,
    getSnapshot,
  };
}

/**
 * Oturum çerezlerinin temizlenip yenilenmesi gerekip gerekmediğine karar verir.
 * - Ana sayfa HTTP >= 500 döndüyse (bayat/bozuk oturum çerezleri SSR 500 tetikleyebilir)
 * - tmpt çerezi yoksa veya ömrü maxAgeMin (varsayılan 300 dk = 5 saat) sınırını geçtiyse
 *
 * @param {{ status?: number|null, tmpt?: { hasTmpt?: boolean, ageMin?: number|null }|null, maxAgeMin?: number }} params
 * @returns {{ needed: boolean, reason: string|null }}
 */
export function evaluateSessionRefreshNeed({ status = null, tmpt = null, maxAgeMin = 300 } = {}) {
  if (typeof status === "number" && status >= 500) {
    return { needed: true, reason: `HTTP ${status}` };
  }
  if (!tmpt || !tmpt.hasTmpt) {
    return { needed: true, reason: "tmpt yok" };
  }
  if (tmpt.ageMin != null && tmpt.ageMin >= maxAgeMin) {
    return { needed: true, reason: `tmpt yaşlı (${tmpt.ageMin}dk >= ${maxAgeMin}dk)` };
  }
  return { needed: false, reason: null };
}

/**
 * Global blok sırasında kademeli oturum yenileme planı:
 * - tmpt eksik/yaşlıysa → son sıfırlamadan en az 15 dk geçtiyse probe öncesi yenile
 * - tmpt tazeyse ve global seri #1 ise → sessiz bekle (yenileme yok)
 * - tmpt tazeyse ve global seri >= #2 ise → seri #2 için 15 dk, seri #3+ için 30 dk aralıkla
 *   probe'dan `leadBeforeProbeSec` sn önce tek seferlik oturum yenilemesi planla
 */
export function planGlobalBlockSessionRefresh({
  globalStreak = 0,
  globalRetryInSec = 0,
  tmpt = null,
  maxAgeMin = 300,
  msSinceLastReset = Infinity,
  expiredResetIntervalMs = 15 * 60 * 1000,
  missingTmptResetIntervalMs = 3 * 60 * 1000,
  repeatResetIntervalMs = 30 * 60 * 1000,
  leadBeforeProbeSec = 20,
} = {}) {
  const need = evaluateSessionRefreshNeed({ status: null, tmpt, maxAgeMin });
  const delayMs = Math.max(0, (Math.max(0, globalRetryInSec) - leadBeforeProbeSec) * 1000);

  if (need.needed) {
    const minInterval = !tmpt || !tmpt.hasTmpt ? missingTmptResetIntervalMs : expiredResetIntervalMs;
    if (msSinceLastReset < minInterval) {
      return { shouldSchedule: false, forceClear: false, delayMs: 0, reason: "son yenileme çok yeni" };
    }
    return { shouldSchedule: true, forceClear: true, delayMs, reason: need.reason };
  }

  if (globalStreak < 2) {
    return {
      shouldSchedule: false,
      forceClear: false,
      delayMs: 0,
      reason: "global seri #1 + taze tmpt (sessiz bekleme)",
    };
  }

  const minInterval = globalStreak === 2 ? expiredResetIntervalMs : repeatResetIntervalMs;
  if (msSinceLastReset < minInterval) {
    return { shouldSchedule: false, forceClear: false, delayMs: 0, reason: "son yenileme çok yeni" };
  }

  return {
    shouldSchedule: true,
    forceClear: true,
    delayMs,
    reason: `global seri #${globalStreak} (probe öncesi tazeleme)`,
  };
}
