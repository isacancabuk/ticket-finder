import test from "node:test";
import assert from "node:assert/strict";
import axios from "axios";
import { parseTicketmasterUrl } from "../../src/primary/utils/parseTicketmasterUrl.js";
import { DOMAIN_CURRENCY, formatPriceByCurrency } from "../../src/primary/utils/currencyConfig.js";
import { matchesSection } from "../../src/primary/utils/auSectionMapper.js";
import { fetchAU } from "../../src/primary/fetchers/fetch-au.js";
import { fetchMX } from "../../src/primary/fetchers/fetch-mx.js";
import { fetchAUManifestSections } from "../../src/primary/manifests/fetchAUManifestSections.js";
import { fetchPrimaryManifestSections } from "../../src/primary/manifests/fetchPrimaryManifestSections.js";
import { isSupportedPrimaryUrl } from "../../src/pricing/sites/ticketmaster.js";

const AU_URL = "https://www.ticketmaster.com.au/guns-n-roses-world-tour-2026-townsville-02-12-2026/event/250065036F1C0E53";

/* ── URL / config ─────────────────────────────────────────────────── */

test("AU linki kabul edilir: domain AU, eventId hex", () => {
  const p = parseTicketmasterUrl(AU_URL);
  assert.equal(p.site, "TICKETMASTER");
  assert.equal(p.domain, "AU");
  assert.equal(p.eventId, "250065036F1C0E53");
});

test("AU para birimi AUD, ilan fiyatlandırmada destekleniyor", () => {
  assert.equal(DOMAIN_CURRENCY.AU, "AUD");
  assert.equal(formatPriceByCurrency(5500, "AUD"), "A$55.00");
  assert.equal(isSupportedPrimaryUrl(AU_URL), true);
});

/* ── Bölüm eşleştirme ─────────────────────────────────────────────── */

test("AU eşleştirme: tam kod ve harf ekli alt bölümler; rakamla devam eden kodlar değil", () => {
  assert.equal(matchesSection("223", "223"), true);
  assert.equal(matchesSection("115A", "115a"), true);
  assert.equal(matchesSection("115A", "115"), true);
  assert.equal(matchesSection("102B", "102"), true);
  assert.equal(matchesSection("120", "12"), false);
  assert.equal(matchesSection("PS18", "PS1"), false);
  assert.equal(matchesSection("FRNTGA", "FRNTGA"), true);
  assert.equal(matchesSection("223", "22"), false);
});

/* ── Fetcher (axios mock) ─────────────────────────────────────────── */

function mockQuickpicks(t, { host, manifestHost, picks, total, manifestSections }) {
  const calls = [];
  const original = axios.defaults.adapter;
  axios.defaults.adapter = async (config) => {
    calls.push({ url: config.url, cookie: config.headers?.Cookie ?? config.headers?.get?.("Cookie") });
    const reply = (data) => ({ status: 200, statusText: "", headers: {}, config, data });
    if (config.url.startsWith(`https://${manifestHost}/sdk/static/manifest/v1/`)) return reply({ manifestSections });
    if (config.url.startsWith(`https://${host}/api/quickpicks/`)) return reply({ total, picks });
    throw Object.assign(new Error(`unexpected ${config.url}`), { config });
  };
  t.after(() => { axios.defaults.adapter = original; });
  return calls;
}

const auManifest = [
  { name: "115A" }, { name: "115B" }, { name: "223" }, { name: "224" },
  { name: "FRNTGA", ga: true }, { name: "REARGA", ga: true }, { name: "PS18", ga: true },
];
const auPicks = [
  { id: "a", type: "seat", section: "115A", row: "K", seatFrom: "1", originalPrice: 55 },
  { id: "b", type: "general-seating", section: "PS18", originalPrice: 75 },
  { id: "c", type: "seat", section: "223", row: "EE", seatFrom: "3", originalPrice: 75 },
  { id: "d", type: "seat", section: "115B", row: "T", seatFrom: "8", originalPrice: 80 },
];

test("fetchAU: AU host'larına gider, oturmalı sorguda qty=minSeats, en ucuz alt bölümü bulur", async (t) => {
  const calls = mockQuickpicks(t, { host: "www.ticketmaster.com.au", manifestHost: "pubapi.ticketmaster.com", picks: auPicks, total: auPicks.length, manifestSections: auManifest });
  const r = await fetchAU({ eventId: "250065036F1C0E53", sectionsToCheck: ["115"], minSeats: 2, maxPrice: 6000 });
  assert.equal(r.success, true);
  assert.equal(r.isAvailable, true);
  assert.equal(r.foundPrice, 5500);
  assert.deepEqual(r.foundSections, ["115"]);
  assert.equal(r.placesCount, 4);
  const qp = calls.find((c) => c.url.includes("/api/quickpicks/"));
  assert.match(qp.url, /^https:\/\/www\.ticketmaster\.com\.au\/api\/quickpicks\/250065036F1C0E53\/list\?/);
  assert.match(qp.url, /qty=2/);
  assert.ok(calls.some((c) => c.url === "https://pubapi.ticketmaster.com/sdk/static/manifest/v1/250065036F1C0E53"));
});

test("fetchAU: GA tribün (PS18) floor-only sorguda qty=1 ile aranır; fiyat aşımı raporlanır", async (t) => {
  const calls = mockQuickpicks(t, { host: "www.ticketmaster.com.au", manifestHost: "pubapi.ticketmaster.com", picks: auPicks, total: auPicks.length, manifestSections: auManifest });
  const r = await fetchAU({ eventId: "250065036F1C0E53", sectionsToCheck: ["PS18"], minSeats: 2, maxPrice: 5000 });
  assert.equal(r.isAvailable, false);
  assert.equal(r.priceExceeded, true);
  assert.equal(r.foundPrice, 7500);
  assert.match(calls.find((c) => c.url.includes("/api/quickpicks/")).url, /qty=1/);
});

test("fetchMX ortak modüle taşındıktan sonra MX host'ları ve eşleştirmesiyle çalışmaya devam eder", async (t) => {
  const mxPicks = [
    { id: "x", section: "D 32U", originalPrice: 1200 },
    { id: "y", section: "CANGRA", originalPrice: 900 },
  ];
  const calls = mockQuickpicks(t, {
    host: "www.ticketmaster.com.mx",
    manifestHost: "pubapi.ticketmaster.com.mx",
    picks: mxPicks,
    total: mxPicks.length,
    manifestSections: [{ name: "D 32U" }, { name: "CANGRA", ga: true }],
  });
  const seated = await fetchMX({ eventId: "14006549B9C6C87F", sectionsToCheck: ["D 32"], minSeats: 2, maxPrice: null });
  assert.equal(seated.foundPrice, 120000);
  assert.deepEqual(seated.foundSections, ["D 32"]);
  const floor = await fetchMX({ eventId: "14006549B9C6C87F", sectionsToCheck: ["Cancha General"], minSeats: 2, maxPrice: null });
  assert.equal(floor.foundPrice, 90000);
  assert.ok(calls.every((c) => c.url.includes("ticketmaster.com.mx")));
});

/* ── Manifest ─────────────────────────────────────────────────────── */

test("AU manifest: kodlar quickpicks bölümleriyle aynı, GA'lar isFloor, ayakta alanlar okunur adlı", async (t) => {
  mockQuickpicks(t, { host: "www.ticketmaster.com.au", manifestHost: "pubapi.ticketmaster.com", picks: [], total: 0, manifestSections: auManifest });
  const r = await fetchAUManifestSections({ eventId: "250065036F1C0E53" });
  assert.equal(r.success, true);
  const byCode = Object.fromEntries(r.sections.map((s) => [s.code, s]));
  assert.equal(byCode.FRNTGA.name, "Front General Admission (Standing)");
  assert.equal(byCode.FRNTGA.isFloor, true);
  assert.equal(byCode.PS18.isFloor, true);
  assert.equal(byCode["115A"].isFloor, undefined);
  assert.equal(r.sections.length, auManifest.length);
});

test("manifest yönlendiricisi AU linkini AU servisine gönderir", async (t) => {
  const calls = mockQuickpicks(t, { host: "www.ticketmaster.com.au", manifestHost: "pubapi.ticketmaster.com", picks: [], total: 0, manifestSections: auManifest });
  const r = await fetchPrimaryManifestSections({ url: AU_URL });
  assert.equal(r.success, true);
  assert.ok(calls.some((c) => c.url.includes("/manifest/v1/250065036F1C0E53")));
});

test("AU manifest: quickpicks açıklamaları okunur ad olarak eklenir (bilet tipli GA etkinliği)", async (t) => {
  // Calvin Harris Brisbane biçimi: manifest yalnızca kod verir, quickpicks açıklama verir
  mockQuickpicks(t, {
    host: "www.ticketmaster.com.au",
    manifestHost: "pubapi.ticketmaster.com",
    manifestSections: [
      { name: "FRNT", ga: true }, { name: "LNGE", ga: true }, { name: "REL1", ga: true }, { name: "REL2", ga: true }, { name: "VIP", ga: true },
      { name: "115A" },
    ],
    picks: [
      { id: "1", type: "general-seating", section: "REL1", originalPrice: 193.57, description: "General Admission" },
      { id: "2", type: "general-seating", section: "FRNT", originalPrice: 254.74, description: "Stage Front General Admission" },
      { id: "3", type: "seat", section: "115A", originalPrice: 55, description: "Reserved Seating - Grandstand North" },
    ],
    total: 3,
  });
  const r = await fetchAUManifestSections({ eventId: "1300652FAD854D9E" });
  const byCode = Object.fromEntries(r.sections.map((s) => [s.code, s.name]));
  assert.equal(byCode.REL1, "General Admission");
  assert.equal(byCode.FRNT, "Stage Front General Admission");
  assert.equal(byCode["115A"], "115A · Reserved Seating - Grandstand North");
  assert.equal(byCode.VIP, "VIP"); // satışta değil → kod
  assert.equal(byCode.LNGE, "LNGE");
});

test("AU manifest: quickpicks başarısızsa seçici kodlarla çalışır", async (t) => {
  const original = axios.defaults.adapter;
  axios.defaults.adapter = async (config) => {
    if (config.url.includes("/api/quickpicks/")) {
      throw Object.assign(new Error("Request failed with status code 403"), { config, response: { status: 403, data: { response: "dynamic_block" } } });
    }
    return { status: 200, statusText: "", headers: {}, config, data: { manifestSections: [{ name: "REL1", ga: true }, { name: "FRNTGA", ga: true }] } };
  };
  t.after(() => { axios.defaults.adapter = original; });
  const r = await fetchAUManifestSections({ eventId: "1300652FAD854D9E" });
  assert.equal(r.success, true);
  const byCode = Object.fromEntries(r.sections.map((s) => [s.code, s.name]));
  assert.equal(byCode.REL1, "REL1");
  assert.equal(byCode.FRNTGA, "Front General Admission (Standing)");
});
