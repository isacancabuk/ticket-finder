import test from "node:test";
import assert from "node:assert/strict";
import { createQueueProxyGuard } from "../../src/primary/utils/queueProxyGuard.js";
import {
  EVENTIM_HARVESTER_DEFAULTS,
  buildEventimGuardOptions,
  normalizeEventimPortalKey,
  isEventimLiteTokens,
  shouldWarmEventimOrigin,
  computeRemainingGapMs,
  isEventimSecurityBlockHtml,
} from "../../src/primary/utils/eventimHarvesterPolicy.js";

test("isEventimLiteTokens treats signed resaleWidget v7 seatmaps as full-TTL non-lite tokens", () => {
  assert.equal(
    isEventimLiteTokens({
      engine: "cts",
      portal: "UK",
      liteMode: true,
      seatmapOptions: {
        mappingUrl: "/seatmap/api/public/mapping/web-5-21780843?signature=abc",
        fromResaleWidget: true,
      },
    }),
    false,
  );

  assert.equal(
    isEventimLiteTokens({
      engine: "cts",
      portal: "DE",
      liteMode: true,
      seatmapOptions: null,
    }),
    true,
  );

  assert.equal(
    isEventimLiteTokens({
      engine: "seetickets",
      portal: "SEETICKETS",
      liteMode: true,
    }),
    false,
  );
});

test("Eventim portal guards isolate UK blocks from DE and escalate on single failed half-open probe", () => {
  let now = 8_000_000;
  const opts = buildEventimGuardOptions({});
  assert.equal(opts.baseGapMs, EVENTIM_HARVESTER_DEFAULTS.minGapMs);
  assert.equal(opts.maxGapMs, EVENTIM_HARVESTER_DEFAULTS.maxGapMs);
  assert.equal(opts.halfOpenDistinctFailThreshold, 1);

  const ukGuard = createQueueProxyGuard({ ...opts, now: () => now });
  const deGuard = createQueueProxyGuard({ ...opts, now: () => now });

  // 1. UK:21780843 gets 403 -> enters event cooldown (120s), DE stays unaffected
  const ukB1 = ukGuard.recordBlock("21780843");
  assert.equal(ukB1.globalTriggered, false);
  assert.equal(ukB1.retryInSec, 120);
  assert.equal(ukGuard.acquire("21780843").blocked, true);
  assert.equal(deGuard.acquire("21739388").blocked, false);

  // 2. Second UK event gets 403 -> UK global cooldown (180s) opens, DE STILL passes
  now += 10_000;
  const ukB2 = ukGuard.recordBlock("21537283");
  assert.equal(ukB2.globalTriggered, true);
  assert.equal(ukB2.globalRetryInSec, 180);
  assert.equal(deGuard.acquire("21739388").blocked, false);

  // 3. After 180s UK half-open single probe fails -> escalates directly to 360s
  now += 180_000;
  const probe = ukGuard.acquire("22291579");
  assert.equal(probe.blocked, false);
  assert.equal(probe.isProbe, true);

  const probeFail = ukGuard.recordBlock("22291579", true);
  assert.equal(probeFail.globalTriggered, true);
  assert.equal(probeFail.probeNeedsAnotherEvent, false);
  assert.equal(probeFail.globalStreak, 2);
  assert.equal(probeFail.globalRetryInSec, 360);

  // DE never blocked throughout UK loop
  assert.equal(deGuard.isGlobalBlocked(), false);
  assert.equal(deGuard.acquire("21739388").blocked, false);
});

test("normalizeEventimPortalKey, shouldWarmEventimOrigin, computeRemainingGapMs, and isEventimSecurityBlockHtml", () => {
  assert.equal(normalizeEventimPortalKey("https://www.eventim.co.uk/event/test"), "UK");
  assert.equal(normalizeEventimPortalKey("UK"), "UK");
  assert.equal(normalizeEventimPortalKey("https://tickets.eventim.co.uk/event/test"), "SEETICKETS");
  assert.equal(normalizeEventimPortalKey("https://www.eventim.de/event/test"), "DE");

  const now = 12_000_000;
  assert.equal(
    shouldWarmEventimOrigin({
      isRecoveryProbe: false,
      currentUrl: "https://www.eventim.co.uk/event/test",
      targetOrigin: "https://www.eventim.co.uk",
      currentHtmlBlocked: false,
      lastWarmAt: now - 5_000,
      now,
    }),
    false,
  );
  assert.equal(
    shouldWarmEventimOrigin({
      isRecoveryProbe: true,
      currentUrl: "https://www.eventim.co.uk/event/test",
      targetOrigin: "https://www.eventim.co.uk",
      currentHtmlBlocked: false,
      lastWarmAt: now - 10_000,
      now,
      warmCooldownMs: 30_000,
    }),
    false,
  );
  assert.equal(
    shouldWarmEventimOrigin({
      isRecoveryProbe: true,
      currentUrl: "https://www.eventim.co.uk/event/test",
      targetOrigin: "https://www.eventim.co.uk",
      currentHtmlBlocked: false,
      lastWarmAt: now - 30_000,
      now,
      warmCooldownMs: 30_000,
    }),
    true,
  );

  assert.equal(
    computeRemainingGapMs({
      lastNavigationAt: 100_000,
      now: 105_000,
      currentGapMs: 15_000,
      jitterMs: 2_000,
    }),
    12_000,
  );

  assert.equal(
    isEventimSecurityBlockHtml("<html><body>Access Denied Reference #1.2.3.edgesuite.net</body></html>"),
    true,
  );
  assert.equal(
    isEventimSecurityBlockHtml(
      '<html><script type="application/configuration">{"seatmapOptions":{}}</script>edgesuite.net</html>',
    ),
    false,
  );
});
