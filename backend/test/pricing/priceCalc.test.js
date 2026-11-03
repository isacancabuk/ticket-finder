import { test } from "node:test";
import assert from "node:assert/strict";
import { marketReference, siteMinPrice, groupTotal, outlierBounds } from "../../src/pricing/core/priceCalc.js";

const L = (...prices) => prices.map((price) => ({ price }));

test("§5 örnek 1: 400, 420, 450, 900, 1.200 → M = 450, 1.200 elenir, 900 sınırda kalır", () => {
  const r = marketReference(L(400, 420, 450, 900, 1200), []);
  assert.equal(r.bounds.median, 450);
  assert.deepEqual(r.pool.map((l) => l.price), [400, 420, 450, 900]);
  assert.equal(r.value, Math.round((400 + 420 + 450 + 900) / 4));
});

test("§5 örnek 2: 120, 400, 420, 450, 480 → M = 420, 120 elenir (< 210)", () => {
  const r = marketReference(L(120, 400, 420, 450, 480), []);
  assert.equal(r.bounds.median, 420);
  assert.deepEqual(r.pool.map((l) => l.price), [400, 420, 450, 480]);
  assert.equal(r.value, Math.round((400 + 420 + 450 + 480) / 4));
});

test("§10 örnek: en ucuz 5 market listing 950, 980, 1.000, 1.020, 1.050 → M = 1.000", () => {
  assert.equal(marketReference(L(1050, 950, 1020, 980, 1000), []).value, 1000);
});

test("§4 Karar 2: en fazla 5 section market listing alınır", () => {
  const r = marketReference(L(100, 101, 102, 103, 104, 105, 106), []);
  assert.deepEqual(r.pool.map((l) => l.price), [100, 101, 102, 103, 104]);
});

test("§4 Karar 2: 2 section market listing → en ucuz 1 category-only ile 3'e tamamlanır", () => {
  const r = marketReference(L(1000, 1100), L(1200, 950, 5000));
  assert.deepEqual(r.pool.map((l) => l.price), [1000, 1100, 950]);
});

test("§4 Karar 2: 3 ve üzeri section market listing varsa category-only eklenmez", () => {
  const r = marketReference(L(1000, 1010, 1020, 1030), L(900));
  assert.deepEqual(r.pool.map((l) => l.price), [1000, 1010, 1020, 1030]);
});

test("§5 Karar 6.3: tamamlamada category-only'ler de aynı sınırlar içinde olmalı", () => {
  // M = 1.050 (iki section'ın medyanı) → sınır 525 – 2.100; 400 ve 3.000 alınmaz
  const r = marketReference(L(1000, 1100), L(400, 3000, 1500));
  assert.deepEqual(r.pool.map((l) => l.price), [1000, 1100, 1500]);
});

test("§5 Karar 6.4: hiç section market listing yoksa aynı işlem category-only'lerde", () => {
  const r = marketReference([], L(200, 900, 950, 1000, 1050, 1100, 5000));
  assert.equal(r.bounds.median, 1000);
  assert.deepEqual(r.pool.map((l) => l.price), [900, 950, 1000, 1050, 1100]);
});

test("§10 Karar 2: market listing yoksa M yok", () => {
  assert.deepEqual(marketReference([], []), { value: null, pool: [], bounds: null });
});

test("medyan çift sayıda iki ortanın ortalaması; yalnızca ilk 10'a bakılır", () => {
  assert.equal(outlierBounds(L(100, 200)).median, 150);
  assert.equal(outlierBounds(L(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 1000, 1000, 1000)).median, 5.5);
});

test("§4 Karar 3: site min price section'lıların en ucuzu, yoksa category-only'lerin en ucuzu", () => {
  assert.equal(siteMinPrice(L(1500, 1400), L(900)).value, 1400);
  assert.equal(siteMinPrice([], L(900, 800)).value, 800);
  assert.equal(siteMinPrice([], []).value, null);
});

test("§2 Karar 1: grup toplamı = bilet fiyatı × adet", () => {
  assert.equal(groupTotal(50000, 2), 100000);
  assert.equal(groupTotal(50000, 4), 200000);
  assert.equal(groupTotal(null, 2), null);
});
