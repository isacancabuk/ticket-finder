import test from "node:test";
import assert from "node:assert/strict";
import axios from "axios";
import { parseTicketmasterUrl } from "../../src/primary/utils/parseTicketmasterUrl.js";
import {
  evaluateAvailability,
  buildOffersMap,
  calculatePlacesCount,
} from "../../src/primary/services/evaluateAvailability.js";
import { EU_MAP_DOMAINS, EU_DOMAIN_CONFIG } from "../../src/primary/services/runQuery.js";
import { DOMAIN_CURRENCY, formatPriceByCurrency } from "../../src/primary/utils/currencyConfig.js";
import { fetchDKManifestSections } from "../../src/primary/manifests/fetchDKManifestSections.js";
import { fetchPrimaryManifestSections } from "../../src/primary/manifests/fetchPrimaryManifestSections.js";
import { buildManifestTree } from "../../src/pricing/buildManifestTree.js";

const DK_URL = "https://www.ticketmaster.dk/event/bryan-adams-roll-with-the-punches-billetter/1439148528";

/* ── URL / config ─────────────────────────────────────────────────── */

test("DK linki kabul edilir: domain DK, eventId sayısal", () => {
  const p = parseTicketmasterUrl(DK_URL);
  assert.equal(p.site, "TICKETMASTER");
  assert.equal(p.domain, "DK");
  assert.equal(p.eventId, "1439148528");
  assert.equal(p.eventSlug, "bryan-adams-roll-with-the-punches-billetter");
});

test("DK, EU harita domain'i olarak DKK ve kendi availability host'uyla tanımlı", () => {
  assert.ok(EU_MAP_DOMAINS.includes("DK"));
  assert.equal(DOMAIN_CURRENCY.DK, "DKK");
  assert.equal(formatPriceByCurrency(53130, "DKK"), "DKK 531.30");
  const c = EU_DOMAIN_CONFIG.DK;
  assert.equal(c.baseUrl, "https://availability.ticketmaster.dk/api/v2/TM_DK/availability");
  assert.equal(c.priceDomain, "dk");
  assert.equal(c.enablePrefixMatch, true);
  assert.equal(c.exactSuffixMatch, true);
});

/* ── Eşleştirme: anahtarlar "<kat>-<bölüm>", bölüm kodları katlar arasında tekrar etmez ── */

// Canlı yanıttaki biçim (Royal Arena): "1-104", "3-309", ayakta "G-GC", "G-STP"
const data = {
  groups: [
    { offerIds: ["o1"], places: { "1-102": { 5: ["10", "11"] } } },
    { offerIds: ["o2"], places: { "1-104": { 3: ["7"] } } },
    { offerIds: ["o3"], places: { "3-309": { 12: ["1", "2", "3"] } } },
    { offerIds: ["o4"], sections: { "G-GC": { placeCount: 40 } } },
    { offerIds: ["o5"], sections: { "G-STP": { placeCount: 500 } } },
  ],
  offers: [
    { id: "o1", priceType: 1, priceLevel: 1 },
    { id: "o2", priceType: 1, priceLevel: 2 },
    { id: "o3", priceType: 1, priceLevel: 3 },
    { id: "o4", priceType: 2, priceLevel: 1 },
    { id: "o5", priceType: 2, priceLevel: 2 },
  ],
};
// Fiyatlar event sayfasındaki ticket type'lardan gelir (DKK øre)
const priceMap = { 1: { 1: 89500, 2: 79500, 3: 49500 }, 2: { 1: 129500, 2: 69500 } };

const evalDK = (section, minSeats = 1) =>
  evaluateAvailability({
    data,
    offersMap: buildOffersMap(data),
    priceMap,
    section,
    minSeats,
    maxPrice: null,
    placesCount: calculatePlacesCount(data),
    domain: "DK",
    enablePrefixMatch: EU_DOMAIN_CONFIG.DK.enablePrefixMatch,
    compoundKeyMatch: EU_DOMAIN_CONFIG.DK.compoundKeyMatch ?? false,
    exactSuffixMatch: EU_DOMAIN_CONFIG.DK.exactSuffixMatch,
  });

test("'102' ve '1-102' yalnızca o bölümü bulur", () => {
  for (const s of ["102", "1-102"]) {
    const r = evalDK(s);
    assert.equal(r.isAvailable, true, s);
    assert.equal(r.foundPrice, 89500, s);
  }
});

test("kısmi kod ('10') 102–109'u yakalamaz", () => {
  assert.equal(evalDK("10").isAvailable, false);
});

test("'1' LEVEL 1'in tamamını tarar (en ucuz: 104)", () => {
  const r = evalDK("1");
  assert.equal(r.foundPrice, 79500);
});

test("'GC' Golden Circle, 'G' tüm GULV (GC + Ståplads) — GA bölümleri", () => {
  const gc = evalDK("GC", 2);
  assert.equal(gc.isAvailable, true);
  assert.equal(gc.foundPrice, 129500);
  const g = evalDK("G", 2);
  assert.equal(g.foundPrice, 69500);
  assert.deepEqual(g.foundSections, ["STP"]);
});

test("2'li / 3'lü arama aynı sırada yan yana koltuk ister", () => {
  assert.equal(evalDK("104", 2).isAvailable, false); // tek koltuk
  assert.equal(evalDK("309", 3).isAvailable, true); // 1, 2, 3
});

test("tüm salon aramasında en ucuz oturmalı bölüm bulunur", () => {
  const r = evalDK(null);
  assert.equal(r.foundPrice, 49500);
  assert.deepEqual(r.foundSections, ["309"]);
});

/* ── Manifest (axios mock) ────────────────────────────────────────── */

const manifest = {
  levels: [
    { code: "1", name: "LEVEL 1" },
    { code: "3", name: "LEVEL 3" },
    { code: "G", name: "GULV" },
  ],
  sections: [
    { code: "GC", name: "GOLDEN CIRCLE VIA G3/G4" },
    { code: "STP", name: "STÅPLADS VIA G3/G4" },
  ],
};

function mockAxios(t, { primaryStatus = 200, pubapiStatus = 200, pubapiSections } = {}) {
  const calls = [];
  const original = axios.defaults.adapter;
  const pubapi = {
    manifestSections: (pubapiSections || ["1-102", "1-103", "3-301", "G-GC", "G-STP"]).map((name) => ({ name })),
  };
  axios.defaults.adapter = async (config) => {
    calls.push({ url: config.url, cookie: config.headers?.Cookie ?? config.headers?.get?.("Cookie") });
    const reply = (status, body) => {
      if (status >= 400) throw Object.assign(new Error(`Request failed with status code ${status}`), { config, response: { status, data: body } });
      return { status, statusText: "", headers: {}, config, data: body };
    };
    if (config.url.includes("availability.ticketmaster.dk/api/v2/TM_DK/manifest/")) return reply(primaryStatus, primaryStatus === 200 ? manifest : { response: "block" });
    if (config.url.includes("pubapi.ticketmaster.com/sdk/static/manifest/v1/DK-")) return reply(pubapiStatus, pubapi);
    return reply(404, "unexpected");
  };
  t.after(() => { axios.defaults.adapter = original; });
  return calls;
}

test("DK manifest: kat satırları + kısa bölüm kodları, kat sırasıyla", async (t) => {
  const calls = mockAxios(t);
  const r = await fetchDKManifestSections({ eventId: "1439148528" });
  assert.equal(r.success, true);
  assert.deepEqual(
    r.sections.map((s) => [s.code, s.name, !!s.isCategory]),
    [
      ["1", "LEVEL 1 (tüm bölümler)", true],
      ["102", "LEVEL 1 · 102", false],
      ["103", "LEVEL 1 · 103", false],
      ["3", "LEVEL 3 (tüm bölümler)", true],
      ["301", "LEVEL 3 · 301", false],
      ["G", "GULV (tüm bölümler)", true],
      ["GC", "GULV · GOLDEN CIRCLE VIA G3/G4", false],
      ["STP", "GULV · STÅPLADS VIA G3/G4", false],
    ]
  );
  const primaryCall = calls.find((c) => c.url.includes("/TM_DK/manifest/"));
  assert.ok(!primaryCall.cookie, "birincil manifest önce cookie'siz istenir");
});

test("DK manifest: aynı bölüm numarası iki katta varsa kat-bölüm kodu kullanılır", async (t) => {
  mockAxios(t, { pubapiSections: ["1-5", "3-5", "3-301"] });
  const r = await fetchDKManifestSections({ eventId: "1" });
  const codes = r.sections.filter((s) => !s.isCategory).map((s) => s.code);
  assert.deepEqual(codes, ["1-5", "3-5", "301"]);
});

test("DK manifest: pubapi yoksa katlar + birincil GA bölümleri listelenir", async (t) => {
  mockAxios(t, { pubapiStatus: 500 });
  const r = await fetchDKManifestSections({ eventId: "1439148528" });
  assert.equal(r.success, true);
  assert.deepEqual(r.sections.map((s) => s.code), ["1", "3", "G", "GC", "STP"]);
});

test("DK manifest, ilan fiyatlandırma ağacında kat = kategori, bölüm = kategori altı olur", async (t) => {
  mockAxios(t);
  const { sections } = await fetchDKManifestSections({ eventId: "1439148528" });
  const tree = buildManifestTree(sections);
  const l1 = tree.categories.find((c) => c.code === "1");
  assert.equal(l1.name, "Level 1"); // ağaç büyük harf adları başlık biçimine çevirir
  assert.deepEqual(l1.sections.map((s) => s.code), ["102", "103"]);
  assert.equal(tree.loose.length, 0);
});

test("manifest yönlendiricisi DK linkini DK servisine gönderir", async (t) => {
  const calls = mockAxios(t);
  const r = await fetchPrimaryManifestSections({ url: DK_URL });
  assert.equal(r.success, true);
  assert.ok(calls.some((c) => c.url.includes("ticketmaster.dk")));
});
