import test from "node:test";
import assert from "node:assert/strict";
import { collectOffsetPages } from "../../src/pricing/sites/common.js";

/** StubHub benzeri sahte API: `pageCap`'ten fazlasını vermez (gerçekte 750, 2026-12-07) */
function fakeApi(total, pageCap) {
  const calls = [];
  const all = Array.from({ length: total }, (_, i) => ({ id: i }));
  const fetchPage = async (start) => {
    calls.push(start);
    return { items: all.slice(start, start + pageCap), total };
  };
  return { calls, fetchPage };
}

test("sayfa sınırı istenen sayıdan küçükse kalanlar sonraki sayfadan okunur (954 ilan, 750'lik sayfa)", async () => {
  const { calls, fetchPage } = fakeApi(954, 750);
  const items = await collectOffsetPages(fetchPage, { limit: 5000 });
  assert.equal(items.length, 954);
  assert.deepEqual(calls, [0, 750]);
  assert.equal(new Set(items.map((i) => i.id)).size, 954);
});

test("tek sayfaya sığıyorsa tek istek", async () => {
  const { calls, fetchPage } = fakeApi(300, 750);
  const items = await collectOffsetPages(fetchPage, { limit: 5000 });
  assert.equal(items.length, 300);
  assert.deepEqual(calls, [0]);
});

test("boş etkinlikte tek istek, sonuç boş", async () => {
  const { calls, fetchPage } = fakeApi(0, 750);
  assert.deepEqual(await collectOffsetPages(fetchPage, { limit: 5000 }), []);
  assert.deepEqual(calls, [0]);
});

test("güvenlik sınırında durur", async () => {
  const { calls, fetchPage } = fakeApi(10000, 750);
  const items = await collectOffsetPages(fetchPage, { limit: 2000 });
  assert.deepEqual(calls, [0, 750, 1500]);
  assert.equal(items.length, 2250);
});

test("toplam gerçekte gelenden büyük görünse de boş sayfada durur", async () => {
  const calls = [];
  const fetchPage = async (start) => {
    calls.push(start);
    return { items: start === 0 ? [{ id: 1 }, { id: 2 }] : [], total: 100 };
  };
  assert.equal((await collectOffsetPages(fetchPage)).length, 2);
  assert.deepEqual(calls, [0, 2]);
});
