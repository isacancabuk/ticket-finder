import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_RULES,
  atTime,
  evaluateComponent,
  evaluateSites,
  humanizeRelativeTimes,
  interpretHarvesterHealth,
  renderDownAlert,
  renderStatusMessage,
} from "../../src/shared/health/healthRules.js";
import { siteOfQuery, summarizePrimaryResults, summarizeSecondaryResult } from "../../src/shared/health/heartbeat.js";
import { getMonitoredGroups } from "../../src/shared/health/components.js";

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const sched = { mode: "uk", label: "UK" };
const harv = { mode: "fr_cookie", label: "TM FR Harvester", harvester: true, healthPort: 3852 };

function hb(over = {}) {
  return {
    mode: "uk",
    pid: 123,
    startedAt: NOW - 60 * MIN,
    lastBeatAt: NOW - 10_000,
    tickRunningSince: null,
    lastOkAt: NOW - MIN,
    lastErrorAt: null,
    lastError: null,
    consecutiveErrors: 0,
    blockedSince: null,
    blockedReason: null,
    exitedAt: null,
    exitCode: null,
    ...over,
  };
}
const alive = { pidAlive: true, health: null };

test("sağlıklı scheduler ✅", () => {
  assert.equal(evaluateComponent(sched, hb(), alive, NOW).status, "ok");
});

test("heartbeat dosyası yoksa ❌", () => {
  assert.equal(evaluateComponent(sched, null, { pidAlive: null }, NOW).status, "down");
});

test("süreç ölü ya da çıkmışsa ❌", () => {
  assert.equal(evaluateComponent(sched, hb(), { pidAlive: false }, NOW).status, "down");
  assert.equal(evaluateComponent(sched, hb({ exitedAt: NOW - MIN, exitCode: 1 }), alive, NOW).status, "down");
});

test("heartbeat eskiyse (donmuş) ❌", () => {
  const r = evaluateComponent(sched, hb({ lastBeatAt: NOW - 5 * MIN }), alive, NOW);
  assert.equal(r.status, "down");
  assert.match(r.reason, /sinyal yok/);
});

test("art arda hatalar ⚠️, uzun süre başarı yoksa ❌ ve son hata yazılır", () => {
  const warn = evaluateComponent(sched, hb({ consecutiveErrors: 4, lastError: "403", lastErrorAt: NOW }), alive, NOW);
  assert.equal(warn.status, "warn");
  const down = evaluateComponent(
    sched,
    hb({ lastOkAt: NOW - 25 * MIN, consecutiveErrors: 40, lastError: "FR_BLOCK 400", lastErrorAt: NOW }),
    alive,
    NOW,
  );
  assert.equal(down.status, "down");
  assert.match(down.reason, /FR_BLOCK 400/);
});

test("bileşene özel downAfterMin uygulanır (FR 45 dk)", () => {
  const fr = { mode: "fr", label: "TM FR Scheduler", downAfterMin: 45 };
  const h = hb({ lastOkAt: NOW - 30 * MIN, blockedSince: NOW - 30 * MIN, blockedReason: "FR global blok" });
  assert.equal(evaluateComponent(fr, h, alive, NOW).status, "warn");
  assert.equal(evaluateComponent(sched, h, alive, NOW).status, "down");
});

test("hiç başarı olmadan başlangıçtan beri süre aşılırsa ❌", () => {
  const r = evaluateComponent(sched, hb({ lastOkAt: null, startedAt: NOW - 30 * MIN }), alive, NOW);
  assert.equal(r.status, "down");
});

test("takılı tick ⚠️", () => {
  const r = evaluateComponent(sched, hb({ tickRunningSince: NOW - 12 * MIN, lastOkAt: NOW - 12 * MIN }), alive, NOW);
  assert.equal(r.status, "warn");
});

test("harvester: yaşıyor + health ok ✅; proxy yanıtsız ⚠️; global blok ⚠️", () => {
  const h = hb({ mode: "fr_cookie", lastOkAt: null, startedAt: NOW - 120 * MIN });
  assert.equal(evaluateComponent(harv, h, { pidAlive: true, health: { reachable: true, data: { status: "ok", browserAlive: true } } }, NOW).status, "ok");
  assert.equal(evaluateComponent(harv, h, { pidAlive: true, health: { reachable: false, error: "ECONNREFUSED" } }, NOW).status, "warn");
  assert.equal(interpretHarvesterHealth({ reachable: true, data: { status: "global_cooldown" } }).status, "warn");
  assert.equal(interpretHarvesterHealth({ reachable: true, data: { status: "blocked", blockedForSec: 30 } }).status, "warn");
  assert.equal(interpretHarvesterHealth({ reachable: true, data: { ok: true, ready: false } }).status, "warn");
});

test("primary sonuç özeti", () => {
  assert.equal(summarizePrimaryResults([{ currentStatus: "FINDING" }]).outcome, "ok");
  assert.equal(summarizePrimaryResults([{ currentStatus: "ERROR", errorCategory: "BLOCK", errorMessage: "403" }]).outcome, "error");
  assert.equal(summarizePrimaryResults([{ currentStatus: "FINDING", errorCategory: "COOLDOWN_SKIP" }]).outcome, "blocked");
  assert.equal(summarizePrimaryResults([{ currentStatus: "ERROR", errorCategory: "CONFIG_ERROR" }]).outcome, "ok");
  assert.equal(summarizePrimaryResults([]).outcome, "error");
  assert.equal(
    summarizePrimaryResults([{ currentStatus: "ERROR", errorCategory: "BLOCK" }, { currentStatus: "FOUND" }]).outcome,
    "ok",
  );
});

test("secondary sonuç özeti", () => {
  assert.equal(summarizeSecondaryResult({ success: true }).outcome, "ok");
  assert.equal(summarizeSecondaryResult({ success: false, errorMessage: "HTTP 403" }).outcome, "error");
  assert.equal(summarizeSecondaryResult({ success: false, errorMessage: "No URL configured for vivid" }).outcome, "ok");
});

test("izlenen gruplar: varsayılan stdefrance yok, HEALTH_EXTRA/IGNORE çalışır", () => {
  const modes = (env) => getMonitoredGroups(env).flatMap((g) => g.components.map((c) => c.mode));
  assert.ok(!modes({}).includes("stdefrance"));
  assert.ok(modes({}).includes("fr_cookie"));
  assert.ok(modes({ HEALTH_EXTRA: "stdefrance" }).includes("stdefrance"));
  assert.ok(!modes({ HEALTH_IGNORE: "fansale" }).includes("fansale"));
});

test("mesaj metinleri", () => {
  const text = renderStatusMessage({
    now: NOW,
    system: [{ label: "API", status: "ok" }, { label: "DB", status: "ok" }],
    groups: [{ label: "Fransa", items: [{ label: "TM FR Harvester", status: "down", reason: "süreç <kapalı>" }] }],
  });
  assert.match(text, /❌ <b>Fransa<\/b>: TM FR Harvester ❌/);
  assert.match(text, /└ TM FR Harvester: süreç &lt;kapalı&gt;/);
  assert.match(text, /Müdahale gerekiyor/);
  assert.match(renderDownAlert([{ groupLabel: "Fransa", label: "TM FR Harvester", reason: "kapalı" }]), /🚨/);
  assert.equal(DEFAULT_RULES.downAfterMin, 20);
});

test("göreli saniyeler gerçek saate çevrilir (doğru Türkçe ekle)", () => {
  const base = Date.UTC(2026, 10, 25, 13, 11, 0); // 13:11 UTC
  assert.equal(
    humanizeRelativeTimes("FR_BLOCK: Global blok bekleme süresi başlatıldı (900s) — 900s sonra tekrar denenecek", base, "UTC"),
    "FR_BLOCK: Global blok bekleme süresi başlatıldı (bitiş 13:26) — 13:26'da tekrar denenecek",
  );
  assert.equal(humanizeRelativeTimes("FR global blok (70s kaldı)", base, "UTC"), "FR global blok (bitiş 13:12)");
  assert.equal(humanizeRelativeTimes("FANSALE_BLOCK — 5 dk sonra tekrar denenecek", base, "UTC"), "FANSALE_BLOCK — 13:16'da tekrar denenecek");
  const at = (h, m) => atTime(Date.UTC(2026, 0, 1, h, m), "UTC");
  assert.equal(at(13, 23), "13:23'te");
  assert.equal(at(13, 20), "13:20'de");
  assert.equal(at(13, 40), "13:40'ta");
  assert.equal(at(13, 0), "13:00'te");
  assert.equal(at(10, 0), "10:00'da");
  assert.equal(at(9, 9), "09:09'da");
});

test("süreç kapandıysa kind=exited, Ctrl+C etiketi", () => {
  const r = evaluateComponent(sched, hb({ exitedAt: NOW - MIN, exitCode: 130 }), alive, NOW);
  assert.equal(r.kind, "exited");
  assert.match(r.reason, /Ctrl\+C/);
  assert.equal(evaluateComponent(sched, null, { pidAlive: null }, NOW).kind, "missing");
});

test("süre metinde yalnızca bir kez yazılır", () => {
  const r = evaluateComponent(sched, hb({ blockedSince: NOW - 21 * MIN, blockedReason: "FR global blok (bitiş 13:26)" }), alive, NOW);
  const text = renderStatusMessage({ now: NOW, system: [], groups: [{ label: "Fransa", items: [{ label: "TM FR Scheduler", ...r }] }] });
  assert.equal((text.match(/süredir/g) || []).length, 1);
  assert.match(text, /21 dk süredir/);
  assert.doesNotMatch(text, /\d+s\b/);
});

test("sabit mesaj: sorunsuz grup sadece OK, sorunluda sadece düşenler", () => {
  const text = renderStatusMessage({
    now: NOW,
    system: [{ label: "API", status: "ok" }, { label: "DB", status: "ok" }],
    groups: [
      { label: "Primary", items: [{ label: "UK", status: "ok" }, { label: "NON-UK", status: "ok" }] },
      {
        label: "Secondary",
        items: [
          { label: "Viagogo", status: "ok" },
          { label: "Vivid", status: "down", reason: "süreç kapalı" },
          { label: "Ticombo", status: "warn", reason: "3 hata" },
        ],
      },
    ],
  });
  assert.match(text, /✅ <b>Primary<\/b>: OK/);
  assert.match(text, /✅ <b>Sistem<\/b>: OK/);
  assert.match(text, /❌ <b>Secondary<\/b>: Vivid ❌ · Ticombo ⚠️/);
  assert.doesNotMatch(text, /Viagogo|UK ✅/);
});

test("site bazlı takip: süreç içinde tek site bozulursa ayrı gösterilir", () => {
  const comp = { mode: "non_uk", label: "NON-UK" };
  const h = hb({
    mode: "non_uk",
    sites: {
      FEVER: { label: "Fever", lastOkAt: NOW - 40 * MIN, lastErrorAt: NOW - MIN, lastError: "HTTP 403", consecutiveErrors: 12, firstErrorAt: NOW - 30 * MIN },
      TM_SG: { label: "TM SG", lastOkAt: NOW - MIN, lastErrorAt: null, consecutiveErrors: 0, firstErrorAt: null },
      TM_PL: { label: "TM PL", lastOkAt: null, lastErrorAt: NOW - MIN, lastError: "x", consecutiveErrors: 3, firstErrorAt: NOW - 3 * MIN },
      TM_AT: { label: "TM AT", lastOkAt: null, lastErrorAt: NOW - 120 * MIN, lastError: "eski", consecutiveErrors: 9, firstErrorAt: NOW - 200 * MIN },
    },
  });
  const items = evaluateSites(comp, h, "ok", NOW);
  const byLabel = Object.fromEntries(items.map((i) => [i.label, i]));
  assert.equal(byLabel["NON-UK › Fever"].status, "down");
  assert.match(byLabel["NON-UK › Fever"].reason, /HTTP 403/);
  assert.equal(byLabel["NON-UK › TM PL"].status, "warn");
  assert.ok(!byLabel["NON-UK › TM SG"]);
  assert.ok(!byLabel["NON-UK › TM AT"], "artık denenmeyen site raporlanmaz");
  assert.deepEqual(evaluateSites(comp, h, "down", NOW), [], "süreç zaten ❌ ise tekrar yazılmaz");
});

test("siteOfQuery etiketleri", () => {
  assert.deepEqual(siteOfQuery({ site: "TICKETMASTER", domain: "SG" }), { key: "TM_SG", label: "TM SG" });
  assert.deepEqual(siteOfQuery({ site: "FEVER", domain: "FEVER" }), { key: "FEVER", label: "Fever" });
  assert.deepEqual(siteOfQuery({ site: "EVENTIM", domain: "DE" }), { key: "EVENTIM_DE", label: "Eventim DE" });
});

test("Eventim/TicketOne harvester: status ok ama global blok aktifse ⚠️", () => {
  const r = interpretHarvesterHealth({ reachable: true, data: { status: "ok", browserAlive: true, globalBlock: { active: true, retryInSec: 600 } } }, NOW);
  assert.equal(r.status, "warn");
  assert.match(r.reason, /global blok aktif \(bitiş/);
});

test("Eventim grubu izleniyor", () => {
  const groups = getMonitoredGroups({});
  const ev = groups.find((g) => g.label === "Eventim");
  assert.deepEqual(ev.components.map((c) => c.mode), ["eventim", "eventim_harvester"]);
});
