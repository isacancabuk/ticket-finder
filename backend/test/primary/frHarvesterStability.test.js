import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createQueueProxyGuard } from "../../src/primary/utils/queueProxyGuard.js";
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

test("QueueProxyGuard: opens global circuit breaker on 2 distinct blocked events, enforces half-open single probe and recovery", () => {
  let now = 2_000_000;
  const guard = createQueueProxyGuard({
    now: () => now,
    baseGapMs: 8000,
    maxGapMs: 25000,
    globalDistinctThreshold: 2,
    globalCooldownBaseMs: 180_000,
    globalCooldownMaxMs: 900_000,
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

  // 3 dk dolunca half-open: yalnızca 1 probe'a izin verilir
  now += 180_000;
  const probe1 = guard.acquire("idmanif:658313");
  assert.equal(probe1.blocked, false);
  assert.equal(probe1.isProbe, true);

  // Probe uçarken eşzamanlı ikinci istek reddedilir
  const concurrent = guard.acquire("idmanif:676558");
  assert.equal(concurrent.blocked, true);
  assert.equal(concurrent.result.globalCooldown, true);

  // Probe de bloklanırsa → global streak #2 (6 dk) ve Telegram uyarısı tetiklenir
  const probeFail = guard.recordBlock("idmanif:658313", true);
  assert.equal(probeFail.globalTriggered, true);
  assert.equal(probeFail.globalStreak, 2);
  assert.equal(probeFail.globalRetryInSec, 360);
  assert.equal(probeFail.shouldAlert, true);

  // 6 dk sonra yeni probe başarılı olursa global blok kalkar ve recovery uyarısı döner
  now += 360_000;
  const probe2 = guard.acquire("idmanif:658313");
  assert.equal(probe2.blocked, false);
  assert.equal(probe2.isProbe, true);

  const rec = guard.recordSuccess("idmanif:658313", true);
  assert.equal(rec.recoveredFromGlobal, true);
  assert.equal(rec.shouldSendRecoveryAlert, true);
  assert.equal(guard.isGlobalBlocked(), false);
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
