import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createQueueProxyGuard, evaluateSessionRefreshNeed, planGlobalBlockSessionRefresh } from "../../src/primary/utils/queueProxyGuard.js";
import { createFrCache } from "../../src/primary/utils/frCache.js";

test("QueueProxyGuard: applies per-event cooldown on first block and AIMD gap increase", () => {
  let now = 1_000_000;
  const guard = createQueueProxyGuard({
    now: () => now,
    baseGapMs: 8000,
    maxGapMs: 25000,
    eventCooldownBaseMs: 30_000,
    globalDistinctThreshold: 2,
    globalCooldownBaseMs: 180_000,
  });

  const a1 = guard.acquire("idmanif:646616");
  assert.equal(a1.blocked, false);
  assert.equal(a1.isProbe, false);

  const b1 = guard.recordBlock("idmanif:646616");
  assert.equal(b1.eventStreak, 1);
  assert.equal(b1.retryInSec, 30);
  assert.equal(b1.globalTriggered, false);
  assert.equal(guard.getCurrentGapMs(), 12000);

  // Aynı etkinlik hemen cooldown'da olmalı (artık streak=1'de 0s değil)
  const a2 = guard.acquire("idmanif:646616");
  assert.equal(a2.blocked, true);
  assert.equal(a2.result.globalCooldown, false);
  assert.equal(a2.result.retryInSec, 30);

  // Farklı bir etkinlik henüz global blok açılmadığı için geçebilir
  const aOther = guard.acquire("idmanif:664145");
  assert.equal(aOther.blocked, false);
});

test("QueueProxyGuard: opens global circuit breaker on 2 distinct blocked events, tests 2nd distinct event in half-open before re-locking, and recovers", () => {
  let now = 2_000_000;
  const guard = createQueueProxyGuard({
    now: () => now,
    baseGapMs: 8000,
    maxGapMs: 25000,
    globalDistinctThreshold: 2,
    globalCooldownBaseMs: 180_000,
    globalCooldownMaxMs: 900_000,
    probeEventCooldownMs: 900_000,
    halfOpenDistinctFailThreshold: 2,
    alertAfterGlobalStrikes: 2,
    alertThrottleMs: 1_800_000,
  });

  // 1. etkinlik bloklanır → henüz global değil
  const b1 = guard.recordBlock("idmanif:646616");
  assert.equal(b1.globalTriggered, false);

  // 2. farklı etkinlik bloklanır → GLOBAL DEVRE KESİCİ AÇILIR (3 dk)
  now += 5000;
  const b2 = guard.recordBlock("idmanif:664145");
  assert.equal(b2.globalTriggered, true);
  assert.equal(b2.globalStreak, 1);
  assert.equal(b2.globalRetryInSec, 180);
  assert.equal(b2.shouldAlert, false);

  // Global pause aktifken 3. bir etkinlik dahi engellenir
  const a3 = guard.acquire("idmanif:658313");
  assert.equal(a3.blocked, true);
  assert.equal(a3.result.globalCooldown, true);
  assert.equal(a3.result.retryInSec, 180);

  // 3 dk dolunca half-open: global bloğu tetikleyen 664145 hâlâ +60s etkinlik soğumasında
  now += 180_000;
  const blockedSame = guard.acquire("idmanif:664145");
  assert.equal(blockedSame.blocked, true);
  assert.equal(blockedSame.result.globalCooldown, false);

  // Farklı etkinlik (658313) probe #1 olarak alınır
  const probe1 = guard.acquire("idmanif:658313");
  assert.equal(probe1.blocked, false);
  assert.equal(probe1.isProbe, true);

  // Probe uçarken eşzamanlı ikinci istek reddedilir
  const concurrent = guard.acquire("idmanif:676558");
  assert.equal(concurrent.blocked, true);
  assert.equal(concurrent.result.globalCooldown, true);

  // Probe #1 (658313) bloklanırsa → hemen global kilit KAPANMAZ; 658313 15 dk soğumaya alınır, 2. farklı etkinlik beklenir
  const probeFail1 = guard.recordBlock("idmanif:658313", true);
  assert.equal(probeFail1.globalTriggered, false);
  assert.equal(probeFail1.probeNeedsAnotherEvent, true);
  assert.equal(probeFail1.retryInSec, 900);

  // 658313 hemen tekrar probe olamaz
  const retrySame = guard.acquire("idmanif:658313");
  assert.equal(retrySame.blocked, true);
  assert.equal(retrySame.result.globalCooldown, false);

  // Farklı 2. etkinlik (676558) probe #2 olarak alınır ve o da bloklanırsa → global streak #2 (6 dk)
  const probe2 = guard.acquire("idmanif:676558");
  assert.equal(probe2.blocked, false);
  assert.equal(probe2.isProbe, true);

  const probeFail2 = guard.recordBlock("idmanif:676558", true);
  assert.equal(probeFail2.globalTriggered, true);
  assert.equal(probeFail2.globalStreak, 2);
  assert.equal(probeFail2.globalRetryInSec, 360);
  assert.equal(probeFail2.shouldAlert, true);

  // 6 dk sonra yeni farklı bir etkinlik (658509) başarılı olursa global blok kalkar ama 658313 kendi soğumasında kalır
  now += 360_000;
  const probe3 = guard.acquire("idmanif:658509");
  assert.equal(probe3.blocked, false);
  assert.equal(probe3.isProbe, true);

  const rec = guard.recordSuccess("idmanif:658509", true);
  assert.equal(rec.recoveredFromGlobal, true);
  assert.equal(rec.shouldSendRecoveryAlert, true);
  assert.equal(guard.isGlobalBlocked(), false);
  assert.equal(guard.getGlobalStreak(), 0);
  // 658313 hâlâ kendi 15 dk'lık etkinlik soğumasında olmalı (6 dk geçti, 9 dk kaldı)
  const stillCooling = guard.acquire("idmanif:658313");
  assert.equal(stillCooling.blocked, true);
  assert.equal(stillCooling.result.globalCooldown, false);
});

test("QueueProxyGuard: single blocked event during half-open does not block healthy sibling events", () => {
  let now = 2_500_000;
  const guard = createQueueProxyGuard({
    now: () => now,
    globalDistinctThreshold: 2,
    globalCooldownBaseMs: 180_000,
    probeEventCooldownMs: 900_000,
  });

  guard.recordBlock("idmanif:100");
  guard.recordBlock("idmanif:200");
  assert.equal(guard.isGlobalBlocked(), true);

  // Global süre dolunca 658313 probe #1 olarak 403 alır
  now += 180_000;
  const p1 = guard.acquire("idmanif:658313");
  assert.equal(p1.isProbe, true);
  const f1 = guard.recordBlock("idmanif:658313", true);
  assert.equal(f1.globalTriggered, false);
  assert.equal(f1.probeNeedsAnotherEvent, true);

  // Sağlıklı başka bir etkinlik (664145) probe #2 olarak 200 döner → global blok hemen kalkar!
  const p2 = guard.acquire("idmanif:664145");
  assert.equal(p2.blocked, false);
  assert.equal(p2.isProbe, true);
  const ok = guard.recordSuccess("idmanif:664145", true);
  assert.equal(ok.recoveredFromGlobal, true);
  assert.equal(guard.getGlobalStreak(), 0);
});

test("QueueProxyGuard: AIMD gradually reduces gap back to baseGapMs after consecutive successes", () => {
  let now = 3_000_000;
  const guard = createQueueProxyGuard({
    now: () => now,
    baseGapMs: 8000,
    maxGapMs: 25000,
    gapDecreaseStepMs: 1000,
    successesPerDecrease: 3,
  });

  guard.recordBlock("idmanif:1");
  assert.equal(guard.getCurrentGapMs(), 12000);

  // 3 başarılı istek → 11000ms
  guard.recordSuccess("idmanif:2");
  guard.recordSuccess("idmanif:2");
  assert.equal(guard.getCurrentGapMs(), 12000);
  guard.recordSuccess("idmanif:2");
  assert.equal(guard.getCurrentGapMs(), 11000);

  // 9 başarılı istek daha → taban 8000ms'ye döner, altına inmez
  for (let i = 0; i < 12; i++) guard.recordSuccess("idmanif:2");
  assert.equal(guard.getCurrentGapMs(), 8000);
});

test("frCache: persists metadata/seances/skippedParts across restart, excludes seatsMap, throttles resale checks", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "frcache-test-"));
  const storeFile = path.join(tmpDir, "fr-cache-state.json");
  let now = 5_000_000;

  try {
    const c1 = createFrCache({ storeFile, now: () => now, saveDebounceMs: 0 });
    c1.setSeance("658313", "4353952", [{ idseanc: "4353952", hasPlacesDispo: true, resaleAvailable: false }]);
    c1.setPriceMap("4353952", { "01": 89.5 }, { "01": "CATEGORIE 1" });
    c1.markPartSkipped("4353952", "lot", 400, 30 * 60 * 1000);
    c1.markResaleChecked("4353952", false);
    c1.setSeatsMap("4353952", { normalizedSeats: [{ seatId: "s1" }], absoluteTotalPlaces: 1 });
    c1.flushSync();

    // Yeni instance (nodemon restart simülasyonu)
    const c2 = createFrCache({ storeFile, now: () => now, saveDebounceMs: 0 });
    assert.equal(c2.getSeance("658313")?.idseanc, "4353952");
    assert.deepEqual(c2.getPriceMap("4353952"), { "01": 89.5 });
    assert.equal(c2.isPartSkipped("4353952", "lot"), true);
    // Canlı koltuk planı diske yazılmamalı
    assert.equal(c2.getSeatsMap("4353952"), null);

    // resaleAvailable=false → 10 dk dolmadan yeniden kontrol etme
    assert.equal(c2.shouldCheckResale("4353952", false), false);
    // resaleAvailable=true → her zaman kontrol et
    assert.equal(c2.shouldCheckResale("4353952", true), true);
    // 5 dk sonra unknown resale tekrar kontrol edilir ama explicit false hâlâ bekler
    now += 5 * 60 * 1000;
    assert.equal(c2.shouldCheckResale("4353952", undefined), true);
    assert.equal(c2.shouldCheckResale("4353952", false), false);
    // 10 dk dolunca explicit false da kontrol edilir
    now += 5 * 60 * 1000;
    assert.equal(c2.shouldCheckResale("4353952", false), true);

    // Boş liste-seance (No séances found) 5 dk cache'lenir ve restart'ta korunur
    c2.setEmptySeance("646616");
    c2.flushSync();
    const c3 = createFrCache({ storeFile, now: () => now, saveDebounceMs: 0 });
    assert.equal(c3.isEmptySeance("646616"), true);
    now += 5 * 60 * 1000;
    assert.equal(c3.isEmptySeance("646616"), false);

    // Non-empty seance kaydedilince emptySeance temizlenir
    c3.setEmptySeance("646616");
    assert.equal(c3.isEmptySeance("646616"), true);
    c3.setSeance("646616", "9999", [{ idseanc: "9999", hasPlacesDispo: true }]);
    assert.equal(c3.isEmptySeance("646616"), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("evaluateSessionRefreshNeed: triggers on HTTP 500, missing tmpt, or expired tmpt (>=300m)", () => {
  assert.equal(evaluateSessionRefreshNeed({ status: 500, tmpt: { hasTmpt: true, ageMin: 10 } }).needed, true);
  assert.equal(evaluateSessionRefreshNeed({ status: 200, tmpt: { hasTmpt: false, ageMin: null } }).needed, true);
  assert.equal(evaluateSessionRefreshNeed({ status: 200, tmpt: { hasTmpt: true, ageMin: 305 } }).needed, true);
  assert.equal(evaluateSessionRefreshNeed({ status: 200, tmpt: { hasTmpt: true, ageMin: 120 } }).needed, false);
});

test("planGlobalBlockSessionRefresh: silent on streak #1 if fresh, refreshes pre-probe on expired or streak #2, throttles streak #3+", () => {
  // 1) Seri #1 + taze tmpt → sessiz bekle (refresh planlama)
  const s1Fresh = planGlobalBlockSessionRefresh({
    globalStreak: 1,
    globalRetryInSec: 180,
    tmpt: { hasTmpt: true, ageMin: 60 },
    msSinceLastReset: Infinity,
  });
  assert.equal(s1Fresh.shouldSchedule, false);

  // 2) Seri #1 + yaşlı tmpt → probe'dan 20s önce yenile
  const s1Expired = planGlobalBlockSessionRefresh({
    globalStreak: 1,
    globalRetryInSec: 180,
    tmpt: { hasTmpt: true, ageMin: 310 },
    msSinceLastReset: Infinity,
  });
  assert.equal(s1Expired.shouldSchedule, true);
  assert.equal(s1Expired.forceClear, true);
  assert.equal(s1Expired.delayMs, 160_000);

  // 3) Seri #2 + taze tmpt → probe'dan 20s önce tek seferlik yenile
  const s2Fresh = planGlobalBlockSessionRefresh({
    globalStreak: 2,
    globalRetryInSec: 360,
    tmpt: { hasTmpt: true, ageMin: 60 },
    msSinceLastReset: Infinity,
  });
  assert.equal(s2Fresh.shouldSchedule, true);
  assert.equal(s2Fresh.forceClear, true);
  assert.equal(s2Fresh.delayMs, 340_000);

  // 4) Seri #3+ → 30 dk geçmeden tekrar yenilemez, 30 dk geçince yeniler
  const s3Throttled = planGlobalBlockSessionRefresh({
    globalStreak: 3,
    globalRetryInSec: 720,
    tmpt: { hasTmpt: true, ageMin: 60 },
    msSinceLastReset: 10 * 60 * 1000,
  });
  assert.equal(s3Throttled.shouldSchedule, false);

  const s3Ready = planGlobalBlockSessionRefresh({
    globalStreak: 3,
    globalRetryInSec: 720,
    tmpt: { hasTmpt: true, ageMin: 60 },
    msSinceLastReset: 31 * 60 * 1000,
  });
  assert.equal(s3Ready.shouldSchedule, true);
  assert.equal(s3Ready.delayMs, 700_000);

  // 5) tmpt tamamen yoksa (tmpt yok) → 3 dk sonra tekrar denemeye izin ver (15 dk beklemez)
  const missingSoon = planGlobalBlockSessionRefresh({
    globalStreak: 1,
    globalRetryInSec: 180,
    tmpt: { hasTmpt: false, ageMin: null },
    msSinceLastReset: 4 * 60 * 1000,
  });
  assert.equal(missingSoon.shouldSchedule, true);
  assert.equal(missingSoon.forceClear, true);
});
