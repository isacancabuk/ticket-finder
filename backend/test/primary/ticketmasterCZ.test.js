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
import { fetchCZManifestSections } from "../../src/primary/manifests/fetchCZManifestSections.js";
import { fetchPrimaryManifestSections } from "../../src/primary/manifests/fetchPrimaryManifestSections.js";
import { buildManifestTree } from "../../src/pricing/buildManifestTree.js";

const CZ_URL = "https://www.ticketmaster.cz/event/scorpions-vstupenky/1569048042?language=en-us";

/* ── URL / config ─────────────────────────────────────────────────── */

test("CZ linki kabul edilir: domain CZ, eventId sayısal", () => {
  const p = parseTicketmasterUrl(CZ_URL);
  assert.equal(p.site, "TICKETMASTER");
  assert.equal(p.domain, "CZ");
  assert.equal(p.eventId, "1569048042");
  assert.equal(p.eventSlug, "scorpions-vstupenky");
});

test("CZ, EU harita domain'i olarak CZK ve kendi availability host'uyla tanımlı", () => {
  assert.ok(EU_MAP_DOMAINS.includes("CZ"));
  assert.equal(DOMAIN_CURRENCY.CZ, "CZK");
  assert.equal(formatPriceByCurrency(249000, "CZK"), "CZK 2490.00");
  const c = EU_DOMAIN_CONFIG.CZ;
  assert.equal(c.baseUrl, "https://availability.ticketmaster.cz/api/v2/TM_CZ/availability");
  assert.equal(c.priceDomain, "cz");
  assert.equal(c.enablePrefixMatch, true);
  assert.equal(c.exactSuffixMatch, true);
});

/* ── Eşleştirme: "<kat>-<bölüm>" (O2 arena: 1P, 4P, PL), bölüm kodları katlar arasında tekrar etmez ── */

const data = {
  groups: [
    { offerIds: ["o1"], places: { "1P-101": { 4: ["10", "11"] } } },
    { offerIds: ["o2"], places: { "1P-103Z": { 1: ["1"] } } },
    { offerIds: ["o3"], places: { "4P-425": { 8: ["3", "4", "5"] } } },
    { offerIds: ["o4"], sections: { "PL-ST": { placeCount: 800 } } },
  ],
  offers: [
    { id: "o1", priceType: 1, priceLevel: 1 },
    { id: "o2", priceType: 1, priceLevel: 2 },
    { id: "o3", priceType: 1, priceLevel: 3 },
    { id: "o4", price: { total: 199000 }, type: "resale" },
  ],
};
// Fiyatlar event sayfasındaki ticket type'lardan gelir (CZK haléř)
const priceMap = { 1: { 1: 349000, 2: 99000, 3: 149000 } };

const evalCZ = (section, minSeats = 1) =>
  evaluateAvailability({
    data,
    offersMap: buildOffersMap(data),
    priceMap,
    section,
    minSeats,
    maxPrice: null,
    placesCount: calculatePlacesCount(data),
    domain: "CZ",
    enablePrefixMatch: EU_DOMAIN_CONFIG.CZ.enablePrefixMatch,
    compoundKeyMatch: EU_DOMAIN_CONFIG.CZ.compoundKeyMatch ?? false,
    exactSuffixMatch: EU_DOMAIN_CONFIG.CZ.exactSuffixMatch,
  });

test("'101' ve '1P-101' yalnızca o bölümü bulur", () => {
  for (const s of ["101", "1P-101"]) {
    const r = evalCZ(s);
    assert.equal(r.isAvailable, true, s);
    assert.equal(r.foundPrice, 349000, s);
  }
});

test("'103' ZTP bölümü '103Z'yi yakalamaz; '103Z' ayrıca aranabilir", () => {
  assert.equal(evalCZ("103").isAvailable, false);
  assert.equal(evalCZ("103Z").foundPrice, 99000);
});

test("'1P' 1. POSCHODÍ'nin tamamını tarar, bulunan bölüm gerçek bölümdür", () => {
  const r = evalCZ("1P");
  assert.equal(r.foundPrice, 99000);
  assert.deepEqual(r.foundSections, ["103Z"]);
});

test("ayakta alan: 'ST' ve 'PL' Stání'yi bulur (resale fiyatı yanıttan)", () => {
  for (const s of ["ST", "PL"]) {
    const r = evalCZ(s, 2);
    assert.equal(r.isAvailable, true, s);
    assert.equal(r.foundPrice, 199000, s);
    assert.deepEqual(r.foundSections, ["ST"], s);
  }
});

test("3'lü arama aynı sırada yan yana koltuk ister", () => {
  assert.equal(evalCZ("425", 3).isAvailable, true); // 3, 4, 5
  assert.equal(evalCZ("101", 3).isAvailable, false); // 10, 11
});

/* ── Manifest (axios mock) ────────────────────────────────────────── */

const manifest = {
  levels: [
    { code: "1P", name: "1. POSCHODÍ" },
    { code: "4P", name: "4. POSCHODÍ" },
    { code: "PL", name: "Plocha" },
  ],
  sections: [
    { code: "103Z", name: "103 ZTP" },
    { code: "ST", name: "Stání" },
  ],
};
const pubapi = { manifestSections: ["1P-101", "1P-103", "1P-103Z", "4P-425", "PL-ST"].map((name) => ({ name })) };

function mockAxios(t) {
  const calls = [];
  const original = axios.defaults.adapter;
  axios.defaults.adapter = async (config) => {
    calls.push(config.url);
    const reply = (status, body) => ({ status, statusText: "", headers: {}, config, data: body });
    if (config.url.includes("availability.ticketmaster.cz/api/v2/TM_CZ/manifest/")) return reply(200, manifest);
    if (config.url.includes("pubapi.ticketmaster.com/sdk/static/manifest/v1/CZ-")) return reply(200, pubapi);
    throw Object.assign(new Error("Request failed with status code 404"), { config, response: { status: 404 } });
  };
  t.after(() => { axios.defaults.adapter = original; });
  return calls;
}

test("CZ manifest: kat satırları + kısa bölüm kodları, ZTP ve Stání adlarıyla", async (t) => {
  mockAxios(t);
  const r = await fetchCZManifestSections({ eventId: "1569048042" });
  assert.equal(r.success, true);
  assert.deepEqual(
    r.sections.map((s) => [s.code, s.name, !!s.isCategory]),
    [
      ["1P", "1. POSCHODÍ (tüm bölümler)", true],
      ["101", "1. POSCHODÍ · 101", false],
      ["103", "1. POSCHODÍ · 103", false],
      ["103Z", "1. POSCHODÍ · 103 ZTP", false],
      ["4P", "4. POSCHODÍ (tüm bölümler)", true],
      ["425", "4. POSCHODÍ · 425", false],
      ["PL", "Plocha (tüm bölümler)", true],
      ["ST", "Plocha · Stání", false],
    ]
  );
});

test("CZ manifest, ilan fiyatlandırma ağacında kat = kategori, bölüm = kategori altı olur", async (t) => {
  mockAxios(t);
  const { sections } = await fetchCZManifestSections({ eventId: "1569048042" });
  const tree = buildManifestTree(sections);
  const p1 = tree.categories.find((c) => c.code === "1P");
  assert.deepEqual(p1.sections.map((s) => s.code), ["101", "103", "103Z"]);
  assert.equal(tree.loose.length, 0);
});

test("manifest yönlendiricisi CZ linkini CZ servisine gönderir", async (t) => {
  const calls = mockAxios(t);
  const r = await fetchPrimaryManifestSections({ url: CZ_URL });
  assert.equal(r.success, true);
  assert.ok(calls.some((u) => u.includes("ticketmaster.cz")));
});
