import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateRow, aggregateListing, newAlertConditions, suggestedPrice, isConditionNotified, opportunitySitesOf } from "../../src/pricing/core/decision.js";
import { STATUS } from "../../src/pricing/core/constants.js";
import { groupTotal, perTicket } from "../../src/pricing/core/priceCalc.js";

// Fiyatlar EUR cent; örnekler §10 Karar 4 (konser, Golden Circle, 2'li; Viagogo M = 1.000 €)
const EUR = (v) => v * 100;
const src = (M, N = 5) => ({ marketReference: M == null ? null : EUR(M), count: N });
const row = (L, source, targets = {}) =>
  evaluateRow({
    listingPrice: EUR(L),
    source,
    targets: Object.fromEntries(Object.entries(targets).map(([k, v]) => [k, v == null ? null : EUR(v)])),
    sourceSite: "viagogo",
  });

test("§10 örnek FİYAT ARTTIR: L 1.600, M 1.000 → 1.600 < 1.750", () => {
  const r = row(1600, src(1000), { gigsberg: 1400, stubhub: 1500 });
  assert.equal(r.status, STATUS.PRICE_UP);
  assert.deepEqual(r.conditions, [STATUS.PRICE_UP]);
  assert.equal(r.decisionSite, "viagogo");
});

test("§10 örnek AZ BİLET VAR: L 1.900, M 1.050 (2 market listing) → fiyat normal ama N < 3", () => {
  const r = row(1900, src(1050, 2), { gigsberg: 1500 });
  assert.equal(r.status, STATUS.LOW_STOCK);
  assert.deepEqual(r.conditions, [STATUS.LOW_STOCK]);
  assert.equal(r.decisionSite, "viagogo");
});

test("§10 örnek FIRSAT VAR: Gigsberg 1.900 > 1.750; listing normal olsa da FIRSAT VAR önde", () => {
  const r = row(2000, src(1000), { gigsberg: 1900, stubhub: 1600, vivid: 1700 });
  assert.equal(r.status, STATUS.OPPORTUNITY);
  assert.deepEqual(r.conditions, [STATUS.OPPORTUNITY]);
  assert.equal(r.decisionSite, "gigsberg");
});

test("§10 örnek FİYAT AZALT: L 2.400 > 2.250", () => {
  const r = row(2400, src(1000), { gigsberg: 1500, stubhub: 1600 });
  assert.equal(r.status, STATUS.PRICE_DOWN);
  assert.equal(r.decisionSite, "viagogo");
});

test("§10 örnek NORMAL: 1.750 ≤ 2.000 ≤ 2.250, hiçbir target 1.750'yi geçmiyor", () => {
  const r = row(2000, src(1000), { gigsberg: 1500, stubhub: 1600, vivid: 1700 });
  assert.equal(r.status, STATUS.NORMAL);
  assert.deepEqual(r.conditions, []);
  assert.equal(r.decisionSite, null);
});

test("§10 Karar 1: sınır değerler NORMAL (L = 1.750 ve L = 2.250)", () => {
  assert.equal(row(1750, src(1000)).status, STATUS.NORMAL);
  assert.equal(row(2250, src(1000)).status, STATUS.NORMAL);
  assert.equal(row(1749.99, src(1000)).status, STATUS.PRICE_UP);
  assert.equal(row(2250.01, src(1000)).status, STATUS.PRICE_DOWN);
});

test("§10: FIRSAT VAR sınırı da kesin büyüklük (T = 1.750 fırsat değil)", () => {
  assert.equal(row(2000, src(1000), { gigsberg: 1750 }).status, STATUS.NORMAL);
});

test("§10 Karar 2: N = 0 → yalnızca AZ BİLET VAR; fiyat koşulları ve FIRSAT VAR hesaplanmaz", () => {
  const r = row(100, src(null, 0), { gigsberg: 99999 });
  assert.deepEqual(r.conditions, [STATUS.LOW_STOCK]);
});

test("§10 Karar 2: N 1–2 → fiyat koşulları da hesaplanır, ayrıca AZ BİLET VAR", () => {
  const r = row(1000, src(1000, 2), { gigsberg: 5000 });
  assert.deepEqual(r.conditions, [STATUS.PRICE_UP, STATUS.LOW_STOCK, STATUS.OPPORTUNITY]);
  assert.equal(r.status, STATUS.PRICE_UP);
});

test("§10 Karar 2: source site hata verdi ya da henüz check yok → NORMAL, koşul yok", () => {
  const r = row(100, null, { gigsberg: 99999 });
  assert.equal(r.status, STATUS.NORMAL);
  assert.deepEqual(r.conditions, []);
});

test("§10 Karar 2: fiyatı olmayan target site FIRSAT VAR'a katılmaz; birden fazlaysa en pahalısı vurgulanır", () => {
  const r = row(2000, src(1000), { gigsberg: null, ticombo: 1800, tixstock: 2100 });
  assert.equal(r.decisionSite, "tixstock");
});

test("§10 Karar 6 örneği: üç satırlı listing → kart FİYAT ARTTIR, Golden Circle 4'lü vurgulu, AZ BİLET VAR rozet", () => {
  const gc2 = { rowId: "gc", order: 0, quantity: 2, ...row(2000, src(1000)) };
  const gc4 = { rowId: "gc", order: 0, quantity: 4, ...row(3000, src(2000)) };
  const lt2 = { rowId: "lt", order: 1, quantity: 2, ...row(1500, src(800, 2)) };
  assert.equal(gc2.status, STATUS.NORMAL);
  assert.equal(gc4.status, STATUS.PRICE_UP);
  assert.equal(lt2.status, STATUS.LOW_STOCK);

  const card = aggregateListing([gc2, gc4, lt2]);
  assert.equal(card.status, STATUS.PRICE_UP);
  assert.deepEqual(card.decision, { rowId: "gc", quantity: 4, site: "viagogo" });
  assert.deepEqual(card.badges, [STATUS.LOW_STOCK]);
});

test("§10 Karar 6: eşitlikte category sırası, aynı category'de 2'li önce", () => {
  const a4 = { rowId: "a", order: 0, quantity: 4, status: STATUS.PRICE_UP, conditions: [STATUS.PRICE_UP], decisionSite: "viagogo" };
  const a2 = { rowId: "a", order: 0, quantity: 2, status: STATUS.PRICE_UP, conditions: [STATUS.PRICE_UP], decisionSite: "viagogo" };
  const b2 = { rowId: "b", order: 1, quantity: 2, status: STATUS.PRICE_UP, conditions: [STATUS.PRICE_UP], decisionSite: "viagogo" };
  assert.deepEqual(aggregateListing([b2, a4, a2]).decision, { rowId: "a", quantity: 2, site: "viagogo" });
});

test("§9 Karar 5: rozetlerde kartın status'ü ve NORMAL yok; satırdaki diğer koşullar dahil", () => {
  const r1 = { rowId: "a", order: 0, quantity: 2, status: STATUS.PRICE_UP, conditions: [STATUS.PRICE_UP, STATUS.OPPORTUNITY], decisionSite: "viagogo" };
  const r2 = { rowId: "b", order: 1, quantity: 2, status: STATUS.NORMAL, conditions: [], decisionSite: null };
  assert.deepEqual(aggregateListing([r1, r2]).badges, [STATUS.OPPORTUNITY]);
});

test("tüm satırlar NORMAL → kart NORMAL, vurgu yok", () => {
  const r = { rowId: "a", order: 0, quantity: 2, status: STATUS.NORMAL, conditions: [], decisionSite: null };
  assert.deepEqual(aggregateListing([r]), { status: STATUS.NORMAL, badges: [], decision: null });
});

test("§10 Karar 8: yalnızca yeni oluşan bildirim koşulları", () => {
  assert.deepEqual(newAlertConditions([STATUS.LOW_STOCK], [STATUS.PRICE_UP, STATUS.LOW_STOCK]), [STATUS.PRICE_UP]);
  assert.deepEqual(newAlertConditions([STATUS.PRICE_UP], [STATUS.PRICE_UP]), []);
  assert.deepEqual(newAlertConditions([], []), []);
});

test("§11 Karar 2–3: durdurunca koşullar temizlenir → devam ettirince geçerli koşullar yeniden bildirilir", () => {
  assert.deepEqual(newAlertConditions([], [STATUS.OPPORTUNITY]), [STATUS.OPPORTUNITY]);
});

test("§10 Karar 9: önerilen fiyat M × 2, aralık 1.750 – 2.250", () => {
  assert.deepEqual(suggestedPrice(EUR(1000)), { suggested: EUR(2000), range: [EUR(1750), EUR(2250)] });
  assert.equal(suggestedPrice(null), null);
});

test("isConditionNotified: zil kapalıysa hiçbiri, açıksa yalnızca kapatılmamış koşullar (§13 Karar 2)", () => {
  const listing = { telegramNotify: true, telegramMutedConditions: [STATUS.PRICE_DOWN] };
  assert.equal(isConditionNotified(listing, STATUS.PRICE_UP), true);
  assert.equal(isConditionNotified(listing, STATUS.PRICE_DOWN), false);
  assert.equal(isConditionNotified({ ...listing, telegramNotify: false }, STATUS.PRICE_UP), false);
});

test("opportunitySitesOf: önce sınırı geçen en pahalı site, sonra ilanı olmayan siteler", () => {
  const targets = { gigsberg: EUR(1800), vivid: null, ticombo: EUR(1900), tixstock: EUR(1000) };
  assert.deepEqual(opportunitySitesOf(EUR(1000), targets), ["ticombo", "vivid"]);
  assert.deepEqual(opportunitySitesOf(EUR(2000), targets), ["vivid"]);
  assert.deepEqual(opportunitySitesOf(EUR(2000), { gigsberg: EUR(1800) }), []);
});

test("FIRSAT VAR: fiyatı olmayan target (ilan yok) koşulu üretir; source fiyatı yoksa üretmez", () => {
  const r = row(2000, src(1000), { vivid: null, gigsberg: 1000 });
  assert.ok(r.conditions.includes(STATUS.OPPORTUNITY));
  assert.equal(r.decisionSite, "vivid");
  assert.ok(!row(100, src(null, 0), { vivid: null }).conditions.includes(STATUS.OPPORTUNITY));
  assert.ok(!row(100, null, { vivid: null }).conditions.includes(STATUS.OPPORTUNITY));
});

const stock = (P, M = 1000, L = 2000) =>
  evaluateRow({ listingPrice: EUR(L), source: src(M), primaryPrice: P == null ? null : EUR(P), sourceSite: "viagogo" });

test("STOK YAPILABİLİR: P × 2 < M; sınır değer sayılmaz, Primary fiyatı yoksa üretilmez", () => {
  const r = stock(499);
  assert.deepEqual(r.conditions, [STATUS.STOCKABLE]);
  assert.equal(r.status, STATUS.STOCKABLE);
  assert.equal(r.decisionSite, "ticketmaster");
  assert.deepEqual(stock(500).conditions, []);
  assert.deepEqual(stock(null).conditions, []);
});

test("STOK YAPILABİLİR sırası: FIRSAT VAR'dan sonra, FİYAT AZALT'tan önce", () => {
  const down = evaluateRow({ listingPrice: EUR(3000), source: src(1000), primaryPrice: EUR(400), sourceSite: "viagogo" });
  assert.deepEqual(down.conditions, [STATUS.STOCKABLE, STATUS.PRICE_DOWN]);
  const opp = evaluateRow({ listingPrice: EUR(2000), source: src(1000), targets: { vivid: null }, primaryPrice: EUR(400), sourceSite: "viagogo" });
  assert.deepEqual(opp.conditions, [STATUS.OPPORTUNITY, STATUS.STOCKABLE]);
});

test("Each ilan fiyatı: grup toplamına çevrilip karşılaştırılır; oran each karşılaştırmasıyla aynı (2026-11-07)", () => {
  // 2'li: L = 300 € each, M = 300 € toplam (150 € each) → aralık 262,5 – 337,5 € each → NORMAL
  const each = (L, M, q) =>
    evaluateRow({ listingPrice: groupTotal(EUR(L), q), source: src(M), sourceSite: "viagogo" }).status;
  assert.equal(each(300, 300, 2), STATUS.NORMAL);
  assert.equal(each(250, 300, 2), STATUS.PRICE_UP);
  assert.equal(each(350, 300, 2), STATUS.PRICE_DOWN);
  // 4'lü: M = 800 € toplam (200 € each) → aralık 350 – 450 € each
  assert.equal(each(400, 800, 4), STATUS.NORMAL);
  assert.equal(each(340, 800, 4), STATUS.PRICE_UP);
});

test("perTicket: grup toplamı → bilet başı; fiyat yoksa null", () => {
  assert.equal(perTicket(EUR(590), 2), EUR(295));
  assert.equal(perTicket(EUR(1566), 4), 39150);
  assert.equal(perTicket(null, 2), null);
});

/* ── Referans aralığı ve seçilebilir kaynak (source-site.md §5–6, 2026-11-18) ── */

const ranged = (L, source, targets, range, extra = {}) =>
  evaluateRow({
    listingPrice: EUR(L),
    source,
    targets: Object.fromEntries(Object.entries(targets).map(([k, v]) => [k, v == null ? null : EUR(v)])),
    sourceSite: "viagogo",
    range,
    ...extra,
  });

test("Referans aralığı 50–100: M 1.000 → normal 1.500 – 2.000", () => {
  const range = { low: 50, high: 100 };
  assert.equal(ranged(1500, src(1000), {}, range).status, STATUS.NORMAL);
  assert.equal(ranged(2000, src(1000), {}, range).status, STATUS.NORMAL);
  assert.equal(ranged(1499, src(1000), {}, range).status, STATUS.PRICE_UP);
  assert.equal(ranged(2001, src(1000), {}, range).status, STATUS.PRICE_DOWN);
});

test("FIRSAT VAR sınırı referans aralığının alt ucunu izler", () => {
  // 50–100 → sınır 1.500: Gigsberg 1.600 fırsat; varsayılan 75–125'te (sınır 1.750) değil
  assert.deepEqual(ranged(1800, src(1000), { gigsberg: 1600 }, { low: 50, high: 100 }).conditions, [STATUS.OPPORTUNITY]);
  assert.deepEqual(ranged(2000, src(1000), { gigsberg: 1600 }, { low: 75, high: 125 }).conditions, []);
  assert.deepEqual(opportunitySitesOf(EUR(1000), { gigsberg: EUR(1600) }, { low: 50, high: 100 }), ["gigsberg"]);
});

test("STOK YAPILABİLİR sınırı referans aralığından bağımsız (P × 2 < M)", () => {
  const r = ranged(2000, src(1000), {}, { low: 10, high: 300 }, { primaryPrice: EUR(400) });
  assert.deepEqual(r.conditions, [STATUS.STOCKABLE]);
});

test("Kaynak Primary ise STOK YAPILABİLİR yok", () => {
  const r = ranged(2000, src(1000), {}, { low: 75, high: 125 }, { primaryPrice: EUR(400), sourceSite: "ticketmaster" });
  assert.deepEqual(r.conditions, []);
});

test("Önerilen fiyat referans aralığının ortası", () => {
  assert.deepEqual(suggestedPrice(EUR(1000), { low: 50, high: 100 }), { suggested: EUR(1750), range: [EUR(1500), EUR(2000)] });
  assert.deepEqual(suggestedPrice(EUR(1000), { low: 75, high: 125 }), suggestedPrice(EUR(1000)));
});
