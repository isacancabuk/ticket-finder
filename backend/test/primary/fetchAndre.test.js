import test from "node:test";
import assert from "node:assert/strict";
import { fetchANDRE } from "../../src/primary/fetchers/fetch-andre.js";
import { normalizePaylogicResponse } from "../../src/primary/utils/andreTelemetryProvider.js";

// Paylogic yanıtının şekli (_sharedData ile HTTP yapılmaz)
const sec = (id) => ({ href: `https://shopping-api.paylogic.com/sections/${id}` });
const prod = (id) => [{ href: `https://shopping-api.paylogic.com/products/${id}` }];
const seat = (s, row, pos, p, avail = true) => ({
  is_available: avail,
  position: pos,
  row: { name: row },
  _links: { "shop:section": sec(s), "shop:product": prod(p) },
});

const shared = {
  eventName: "Test",
  sectionMap: { s2: { code: "2" }, sq1: { code: "Q1" }, sq2: { code: "Q2" } },
  productMap: { cheap: { price: 8000 }, mid: { price: 12000 }, vip: { price: 25000 } },
  seats: [
    // Section 2, sıra 1: 4 ardışık koltuk, ilk ikisi ucuz, son ikisi pahalı
    seat("s2", "1", 1, "cheap"), seat("s2", "1", 2, "cheap"), seat("s2", "1", 3, "vip"), seat("s2", "1", 4, "vip"),
    // Q2: dağınık koltuklar (2'li yok)
    seat("sq2", "5", 1, "mid"), seat("sq2", "5", 3, "mid"), seat("sq2", "6", 7, "mid"),
    // Q1: satılmış
    seat("sq1", "1", 1, "mid", false), seat("sq1", "1", 2, "mid", false),
  ],
};

const run = (opts) => fetchANDRE({ eventId: "test", _sharedData: shared, ...opts });

test("pahalı koltuklarla aynı dizideki ucuz 2'li bulunur", async () => {
  const r = await run({ section: "2", minSeats: 2, maxPrice: 10000 });
  assert.equal(r.isAvailable, true);
  assert.equal(r.priceExceeded, false);
  assert.equal(r.foundPrice, 8000);
  assert.equal(r.foundSection, "2");
});

test("2'li pencere fiyatı penceredeki en pahalı koltuktur", async () => {
  // Ucuz çift yoksa (maxPrice < 80€) en ucuz 2'li 80€'dur, fiyat aşımı olarak döner
  const r = await run({ section: "2", minSeats: 2, maxPrice: 5000 });
  assert.equal(r.isAvailable, false);
  assert.equal(r.priceExceeded, true);
  assert.equal(r.foundPrice, 8000);
});

test("3'lü pencere ucuz ve pahalı koltuğu birlikte içerirse pahalı fiyat geçerlidir", async () => {
  const r = await run({ section: "2", minSeats: 3, maxPrice: 10000 });
  assert.equal(r.isAvailable, false);
  assert.equal(r.priceExceeded, true);
  assert.equal(r.foundPrice, 25000);
});

test("bütçeyi aşan section bulunan bölüm listesine girmez", async () => {
  const r = await run({ section: null, minSeats: 1, maxPrice: 10000 });
  assert.equal(r.isAvailable, true);
  assert.equal(r.foundSection, "2");
});

test("dağınık koltuklar 2'li sayılmaz, satılmış section bulunmaz", async () => {
  const q2 = await run({ section: "Q2", minSeats: 2, maxPrice: null });
  assert.equal(q2.isAvailable, false);
  assert.equal(q2.priceExceeded, false);
  assert.equal(q2.foundPrice, null);
  const q1 = await run({ section: "Q1", minSeats: 1, maxPrice: null });
  assert.equal(q1.isAvailable, false);
  assert.equal(q1.foundSection, null);
});

test("placesCount filtreden bağımsız toplam satılık koltuktur", async () => {
  const r = await run({ section: "Q1", minSeats: 1, maxPrice: null });
  assert.equal(r.placesCount, 7);
});

test("boşluk içeren bölüm kodları (ör. '202 NOORD, SECTION E') virgüle göre eşleşir", async () => {
  const spacedShared = {
    eventName: "Amsterdam Test",
    eventDate: "2027-01-09",
    sectionMap: {
      sn: { code: "202 NOORD" },
      se: { code: "SECTION E" },
    },
    productMap: { mid: { price: 10900 }, vip: { price: 16900 } },
    seats: [
      seat("sn", "1", 1, "mid"),
      seat("sn", "1", 2, "mid"),
      seat("se", "3", 1, "vip"),
    ],
  };

  const single = await fetchANDRE({
    eventId: "amst",
    section: "202 NOORD",
    minSeats: 2,
    maxPrice: 12000,
    _sharedData: spacedShared,
  });
  assert.equal(single.isAvailable, true);
  assert.equal(single.foundSection, "202 NOORD");
  assert.equal(single.foundPrice, 10900);
  assert.equal(single.eventDate, "2027-01-09");

  const multi = await fetchANDRE({
    eventId: "amst",
    section: "202 NOORD, SECTION E",
    minSeats: 1,
    maxPrice: 20000,
    _sharedData: spacedShared,
  });
  assert.equal(multi.isAvailable, true);
  assert.equal(multi.foundSection, "202 NOORD, SECTION E");
});

test("normalizePaylogicResponse: 200 JSON gövdesini parse eder", () => {
  const out = normalizePaylogicResponse({
    statusCode: 200,
    headers: { "content-type": "application/hal+json" },
    body: '{"jwt_token":"abc.123"}',
  });
  assert.equal(out.status, 200);
  assert.deepEqual(out.data, { jwt_token: "abc.123" });
});

test("normalizePaylogicResponse: 403 Akamai HTML yanıtında err.response fırlatır", () => {
  const html = "<HTML><HEAD><TITLE>Access Denied</TITLE></HEAD><BODY>Access Denied</BODY></HTML>";
  assert.throws(
    () =>
      normalizePaylogicResponse({
        statusCode: 403,
        headers: { "content-type": "text/html" },
        body: html,
      }),
    (err) => err.response?.status === 403 && err.response?.data === html,
  );
});

test("normalizePaylogicResponse: 404 JSON gövdesini err.response.data içinde taşır", () => {
  assert.throws(
    () =>
      normalizePaylogicResponse({
        statusCode: 404,
        headers: { "content-type": "application/json" },
        body: '{"type":"NOT_FOUND"}',
      }),
    (err) => err.response?.status === 404 && err.response?.data?.type === "NOT_FOUND",
  );
});
