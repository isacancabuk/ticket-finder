import test from "node:test";
import assert from "node:assert/strict";
import axios from "axios";
import { parseTicketmasterUrl } from "../../src/primary/utils/parseTicketmasterUrl.js";
import {
  parseAndreUrl,
  pickTixCode,
  resolveAndreSale,
  _resetAndreShortLinkCache,
} from "../../src/primary/utils/andreShortLink.js";
import { fetchANDRE, _resetAndreWaitingListCache } from "../../src/primary/fetchers/fetch-andre.js";
import { fetchANDREManifestSections } from "../../src/primary/manifests/fetchANDREManifestSections.js";
import { _setPaylogicHttpClient } from "../../src/primary/utils/andreTelemetryProvider.js";

const SALE_ON = "5cbbfaa7c28e4023a8b6508d14332b58"; // MECC 18-12-2026 (satışta)
const SALE_WAIT = "1c182ba5122f45ce87efbe85b99e3cc6"; // Vrijthof 08-07-2027 (waiting list)

// tix.andrerieu.com kısa link sayfası (2026-11-30 canlı yanıtın sadeleştirilmişi)
const tixPage = (target) =>
  `<!DOCTYPE html><html><head><meta charset="UTF-8" /><meta http-equiv="refresh" content="0;url=${target}" />` +
  `<title>Redirecting to ${target}</title></head><body>Redirecting to <a href="${target}">${target}</a>.</body></html>`;

/**
 * axios + gotScraping (Paylogic) mock: routes = { "<url içinde geçen parça>": (config) => data | { status, data } }
 * Eşleşmeyen istek hata fırlatır (beklenmeyen ağ çağrısı testi bozar).
 */
function mockHttp(t, routes) {
  const original = axios.defaults.adapter;
  const calls = [];

  const dispatchRoute = (url, reqInfo) => {
    calls.push(url);
    const key = Object.keys(routes).find((k) => url.includes(k));
    if (!key) throw new Error(`unexpected ${url}`);
    let out = routes[key](reqInfo);
    if (!(out && typeof out === "object" && "status" in out && "data" in out)) out = { status: 200, data: out };
    return out;
  };

  axios.defaults.adapter = async (config) => {
    const out = dispatchRoute(config.url, config);
    const response = { status: out.status, statusText: "", headers: {}, config, data: out.data, request: {} };
    if (out.status >= 400) {
      const err = new Error(`Request failed with status code ${out.status}`);
      err.response = response;
      err.config = config;
      throw err;
    }
    return response;
  };

  _setPaylogicHttpClient(async ({ url, headers }) => {
    const out = dispatchRoute(url, { url, headers });
    return { statusCode: out.status, headers: {}, body: out.data };
  });

  t.after(() => {
    axios.defaults.adapter = original;
    _setPaylogicHttpClient(null);
  });
  return calls;
}

const telemetry = () => ({ success: true, telemetry: "tel", userAgent: "UA", issuedAt: Date.now() });

test.beforeEach(() => {
  _resetAndreShortLinkCache();
  _resetAndreWaitingListCache();
});

/* ── Link ayrıştırma ─────────────────────────────────────────────── */

test("tix kısa linki, etkinlik sayfası ve doğrudan mağaza linkleri kabul edilir", () => {
  const tix = parseTicketmasterUrl("https://tix.andrerieu.com/Vrijthof_08-07-2027");
  assert.equal(tix.domain, "ANDRE");
  assert.equal(tix.eventId, "tix:Vrijthof_08-07-2027");
  assert.equal(tix.eventName, "Andre Rieu – Vrijthof 08-07-2027");

  const tour = parseTicketmasterUrl("https://www.andrerieu.com/en/tour/maastricht-july-8th-2027-the-netherlands");
  assert.equal(tour.eventId, "tour:en/maastricht-july-8th-2027-the-netherlands");
  assert.equal(tour.eventName, "Andre Rieu – Maastricht July 8th 2027 The Netherlands");

  assert.equal(parseTicketmasterUrl(`https://officialtickets.andrerieu.com/${SALE_ON}/tickets`).eventId, SALE_ON);
  assert.equal(parseTicketmasterUrl(`https://tickets.andrerieu.com/${SALE_WAIT}/waiting-list`).eventId, SALE_WAIT);
});

test("geçersiz Andre linkleri reddedilir", () => {
  assert.throws(() => parseTicketmasterUrl("https://www.andrerieu.com/en/tour"), /Invalid Andre Rieu link/);
  assert.throws(() => parseTicketmasterUrl("https://officialtickets.andrerieu.com/abc/tickets"), /Invalid Andre Rieu link/);
  assert.equal(parseAndreUrl("https://example.com/x"), null);
});

test("etkinlik sayfasında tarihli kısa link banner linkine tercih edilir", () => {
  const html =
    '<a href="https://tix.andrerieu.com/NM_Vrijthof2027"></a>' +
    '<a href="https://tix.andrerieu.com/Vrijthof_08-07-2027">Waiting list</a>' +
    '<a href="https://tix.andrerieu.com/NM_Vrijthof2027"></a>';
  assert.equal(pickTixCode(html), "Vrijthof_08-07-2027");
  assert.equal(pickTixCode("<p>link yok</p>"), null);
});

/* ── Çözümleme ───────────────────────────────────────────────────── */

test("kısa link satıştaki mağazaya, waiting list'e veya başka yere çözülür", async (t) => {
  mockHttp(t, {
    "tix.andrerieu.com/MECC_18-12-2026": () => tixPage(`https://officialtickets.andrerieu.com/${SALE_ON}`),
    "tix.andrerieu.com/Vrijthof_08-07-2027": () => tixPage(`https://tickets.andrerieu.com/${SALE_WAIT}`),
    "tix.andrerieu.com/Stuttgart_13-01-2027": () =>
      tixPage("https://www.eventim.de/noapp/event/andre-rieu-tour-2027-21440893/?affiliate=ADB&amp;utm_source=ADB"),
  });
  assert.equal((await resolveAndreSale("tix:MECC_18-12-2026")).saleId, SALE_ON);
  assert.equal((await resolveAndreSale("tix:Vrijthof_08-07-2027")).saleId, SALE_WAIT);
  const other = await resolveAndreSale("tix:Stuttgart_13-01-2027");
  assert.equal(other.saleId, null);
  assert.match(other.target, /eventim\.de/);
});

test("etkinlik sayfası → kısa link → satış zinciri çözülür", async (t) => {
  mockHttp(t, {
    "andrerieu.com/en/tour/maastricht-christmas": () =>
      '<a href="https://tix.andrerieu.com/MECC_18-12-2026">Buy tickets</a>',
    "tix.andrerieu.com/MECC_18-12-2026": () => tixPage(`https://officialtickets.andrerieu.com/${SALE_ON}`),
  });
  const r = await resolveAndreSale("tour:en/maastricht-christmas-with-andre-december-18th-2026-netherlands");
  assert.equal(r.saleId, SALE_ON);
  assert.equal(r.tixCode, "MECC_18-12-2026");
});

test("sonuç önbelleklenir; satış id'si değişince yeni satış takip edilir", async (t) => {
  let target = `https://tickets.andrerieu.com/${SALE_WAIT}`;
  const calls = mockHttp(t, { "tix.andrerieu.com/": () => tixPage(target) });

  assert.equal((await resolveAndreSale("tix:Vrijthof_08-07-2027")).saleId, SALE_WAIT);
  assert.equal((await resolveAndreSale("tix:Vrijthof_08-07-2027")).cached, true);
  assert.equal(calls.length, 1);

  // Satış açıldı: kısa link artık officialtickets'a gidiyor
  target = `https://officialtickets.andrerieu.com/${SALE_ON}`;
  assert.equal((await resolveAndreSale("tix:Vrijthof_08-07-2027", { force: true })).saleId, SALE_ON);
});

test("ağ hatasında önceki sonuç kullanılır; önceki sonuç yoksa hata fırlatılır", async (t) => {
  let fail = false;
  mockHttp(t, {
    "tix.andrerieu.com/": () => {
      if (fail) throw new Error("socket hang up");
      return tixPage(`https://officialtickets.andrerieu.com/${SALE_ON}`);
    },
  });
  await resolveAndreSale("tix:MECC_18-12-2026");
  fail = true;
  assert.equal((await resolveAndreSale("tix:MECC_18-12-2026", { force: true })).saleId, SALE_ON);
  await assert.rejects(resolveAndreSale("tix:Baska_01-01-2027"), /kısa link çözülemedi/);
});

/* ── Fetcher / manifest ─────────────────────────────────────────── */

test("satış yoksa fetcher Paylogic'e gitmeden bulunamadı döner (paylaşılan boş veriyle)", async (t) => {
  const calls = mockHttp(t, { "tix.andrerieu.com/": () => tixPage("http://andrerieu.com") });
  const r = await fetchANDRE({ eventId: "tix:Amsterdam_08-01-2027", section: null, minSeats: 2, maxPrice: null });
  assert.equal(r.success, true);
  assert.equal(r.isAvailable, false);
  assert.equal(r.priceExceeded, false);
  assert.equal(r.saleState, "NO_SALE");
  assert.deepEqual(r._sharedPayload.seats, []);
  assert.ok(calls.every((u) => !u.includes("paylogic")));
});

test("waiting list satışı storefront/seating çağrılmadan bulunamadı döner ve önbelleğe alınır", async (t) => {
  const calls = mockHttp(t, {
    "tix.andrerieu.com/": () => tixPage(`https://tickets.andrerieu.com/${SALE_WAIT}`),
    "/api/telemetry": telemetry,
    [`/sales/${SALE_WAIT}`]: () => ({ uid: SALE_WAIT, jwt_token: "jwt", requires_approval: true }),
  });
  const r = await fetchANDRE({ eventId: "tix:Vrijthof_08-07-2027", section: "A2", minSeats: 2, maxPrice: 20000 });
  assert.equal(r.isAvailable, false);
  assert.equal(r.saleState, "WAITING_LIST");
  assert.ok(calls.every((u) => !u.includes("/storefront")));

  const before = calls.length;
  const again = await fetchANDRE({ eventId: "tix:Vrijthof_08-07-2027", section: null, minSeats: 1, maxPrice: null });
  assert.equal(again.saleState, "WAITING_LIST");
  assert.equal(calls.length, before); // ikinci çalışmada HTTP yok
});

test("kısa link satışa döndüğünde fetcher çözülen satış id'siyle koltukları değerlendirir", async (t) => {
  const P = "https://shopping-api.paylogic.com";
  const calls = mockHttp(t, {
    "tix.andrerieu.com/": () => tixPage(`https://officialtickets.andrerieu.com/${SALE_ON}`),
    "/api/telemetry": telemetry,
    "/storefront/seating": () => ({
      _embedded: {
        "shop:seat": [1, 2].map((pos) => ({
          is_available: true,
          position: pos,
          row: { name: "5" },
          _links: { "shop:section": { href: `${P}/sections/sec2` }, "shop:product": [{ href: `${P}/products/prod1` }] },
        })),
      },
    }),
    "/storefront?": () => ({
      categories: [{ items: [{ product: `${P}/products/prod1`, unit_price: { amount: "95.00" }, is_sold_out: false }] }],
      _embedded: {
        "shop:product": [{ _links: { self: { href: `${P}/products/prod1` } }, name: { en: "Rank 1" } }],
        "shop:section": [{ _links: { self: { href: `${P}/sections/sec2` } }, code: "2", name: "Section 2" }],
        "shop:event": { title: { en: "Christmas with André 2026" }, event_start: "2026-12-18T18:30:00Z" },
      },
    }),
    [`/sales/${SALE_ON}`]: () => ({ uid: SALE_ON, jwt_token: "jwt", requires_approval: false }),
  });
  const r = await fetchANDRE({ eventId: "tix:MECC_18-12-2026", section: "2", minSeats: 2, maxPrice: 10000 });
  assert.equal(r.success, true);
  assert.equal(r.isAvailable, true);
  assert.equal(r.foundPrice, 9500);
  assert.equal(r.foundSection, "2");
  assert.equal(r.eventName, "Christmas with André 2026");
  assert.ok(calls.some((u) => u.includes(`/sales/${SALE_ON}`)));
});

test("manifest: satış yoksa ve waiting list'te açıklayıcı hata döner", async (t) => {
  mockHttp(t, {
    "tix.andrerieu.com/Amsterdam": () => tixPage("http://andrerieu.com"),
    "tix.andrerieu.com/Vrijthof": () => tixPage(`https://tickets.andrerieu.com/${SALE_WAIT}`),
    "/api/telemetry": telemetry,
    [`/sales/${SALE_WAIT}`]: () => ({ uid: SALE_WAIT, jwt_token: "jwt", requires_approval: true }),
  });
  const none = await fetchANDREManifestSections({ eventId: "tix:Amsterdam_08-01-2027" });
  assert.equal(none.success, false);
  assert.match(none.error, /satışta değil/);
  const wait = await fetchANDREManifestSections({ eventId: "tix:Vrijthof_08-07-2027" });
  assert.equal(wait.success, false);
  assert.match(wait.error, /waiting list/);
});
