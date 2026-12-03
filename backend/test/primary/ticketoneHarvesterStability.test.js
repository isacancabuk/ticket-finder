import test from "node:test";
import assert from "node:assert/strict";
import { createQueueProxyGuard } from "../../src/primary/utils/queueProxyGuard.js";
import {
  TICKETONE_HARVESTER_DEFAULTS,
  buildTicketOneGuardOptions,
  shouldWarmTicketOneOrigin,
  computeRemainingGapMs,
  isSecurityBlockHtml,
} from "../../src/primary/utils/ticketoneHarvesterPolicy.js";

test("TicketOne guard opens global cooldown, escalates immediately after single failed half-open probe, and recovers", () => {
  let now = 5_000_000;
  const opts = buildTicketOneGuardOptions({});
  assert.equal(opts.baseGapMs, TICKETONE_HARVESTER_DEFAULTS.minGapMs);
  assert.equal(opts.maxGapMs, TICKETONE_HARVESTER_DEFAULTS.maxGapMs);
  assert.equal(opts.halfOpenDistinctFailThreshold, 1);

  const guard = createQueueProxyGuard({
    ...opts,
    now: () => now,
  });

  const a1 = guard.acquire("21756945");
  assert.equal(a1.blocked, false);
  assert.equal(a1.isProbe, false);

  const b1 = guard.recordBlock("21756945");
  assert.equal(b1.globalTriggered, false);
  assert.equal(b1.retryInSec, 120);
  assert.equal(guard.getCurrentGapMs(), 27000);

  now += 27_000;
  const a2 = guard.acquire("21630467");
  assert.equal(a2.blocked, false);

  const b2 = guard.recordBlock("21630467");
  assert.equal(b2.globalTriggered, true);
  assert.equal(b2.globalStreak, 1);
  assert.equal(b2.globalRetryInSec, 180);
  assert.equal(b2.retryInSec, 180);

  now += 180_000;
  const probe1 = guard.acquire("22109735");
  assert.equal(probe1.blocked, false);
  assert.equal(probe1.isProbe, true);

  const probeFail = guard.recordBlock("22109735", true);
  assert.equal(probeFail.globalTriggered, true);
  assert.equal(probeFail.probeNeedsAnotherEvent, false);
  assert.equal(probeFail.globalStreak, 2);
  assert.equal(probeFail.globalRetryInSec, 360);

  const immediateOther = guard.acquire("22129953");
  assert.equal(immediateOther.blocked, true);
  assert.equal(immediateOther.result.globalCooldown, true);
  assert.equal(immediateOther.result.retryInSec, 360);

  now += 360_000;
  const probe2 = guard.acquire("22129953");
  assert.equal(probe2.blocked, false);
  assert.equal(probe2.isProbe, true);

  const rec = guard.recordSuccess("22129953", true);
  assert.equal(rec.recoveredFromGlobal, true);
  assert.equal(guard.isGlobalBlocked(), false);

  const gapAfterRecovery = guard.getCurrentGapMs();
  for (let i = 0; i < TICKETONE_HARVESTER_DEFAULTS.successesPerDecrease; i++) {
    now += gapAfterRecovery;
    guard.acquire("21652205");
    guard.recordSuccess("21652205");
  }
  assert.ok(guard.getCurrentGapMs() < gapAfterRecovery);
});

test("shouldWarmTicketOneOrigin avoids redundant re-warming and skips warm on healthy TicketOne pages", () => {
  const now = 10_000_000;

  assert.equal(
    shouldWarmTicketOneOrigin({
      isRecoveryProbe: false,
      currentUrl: "https://www.ticketone.it/event/test-21652205/",
      currentHtmlBlocked: false,
      lastWarmAt: now - 5_000,
      now,
    }),
    false,
  );

  assert.equal(
    shouldWarmTicketOneOrigin({
      isRecoveryProbe: false,
      currentUrl: "about:blank",
      currentHtmlBlocked: false,
      lastWarmAt: now - 5_000,
      now,
    }),
    true,
  );

  assert.equal(
    shouldWarmTicketOneOrigin({
      isRecoveryProbe: false,
      currentUrl: "https://www.ticketone.it/event/test-21652205/",
      currentHtmlBlocked: true,
      lastWarmAt: now - 5_000,
      now,
    }),
    true,
  );

  assert.equal(
    shouldWarmTicketOneOrigin({
      isRecoveryProbe: true,
      currentUrl: "https://www.ticketone.it/event/test-21652205/",
      currentHtmlBlocked: false,
      lastWarmAt: now - 10_000,
      now,
      warmCooldownMs: 30_000,
    }),
    false,
  );

  assert.equal(
    shouldWarmTicketOneOrigin({
      isRecoveryProbe: true,
      currentUrl: "https://www.ticketone.it/event/test-21652205/",
      currentHtmlBlocked: false,
      lastWarmAt: now - 30_000,
      now,
      warmCooldownMs: 30_000,
    }),
    true,
  );
});

test("computeRemainingGapMs enforces full post-navigation gap", () => {
  assert.equal(
    computeRemainingGapMs({
      lastNavigationAt: 0,
      now: 100_000,
      currentGapMs: 18_000,
      jitterMs: 2_000,
    }),
    0,
  );

  assert.equal(
    computeRemainingGapMs({
      lastNavigationAt: 100_000,
      now: 105_000,
      currentGapMs: 18_000,
      jitterMs: 2_000,
    }),
    15_000,
  );

  assert.equal(
    computeRemainingGapMs({
      lastNavigationAt: 100_000,
      now: 125_000,
      currentGapMs: 18_000,
      jitterMs: 2_000,
    }),
    0,
  );
});

test("isSecurityBlockHtml detects Akamai block pages without false positives on valid event HTML", () => {
  assert.equal(
    isSecurityBlockHtml("<html><body><h1>Access Denied</h1>Reference #18.abc.edgesuite.net</body></html>"),
    true,
  );
  assert.equal(
    isSecurityBlockHtml("<html><body>Reference #18.abc.edgesuite.net</body></html>"),
    true,
  );
  assert.equal(
    isSecurityBlockHtml(
      '<html><script type="application/configuration">{"seatmapOptions":{}}</script>Reference # edgesuite.net</html>',
    ),
    false,
  );
  assert.equal(isSecurityBlockHtml(""), false);
});
