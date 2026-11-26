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
import { DOMAIN_CURRENCY } from "../../src/primary/utils/currencyConfig.js";
import { fetchATManifestSections } from "../../src/primary/manifests/fetchATManifestSections.js";
import { fetchPrimaryManifestSections } from "../../src/primary/manifests/fetchPrimaryManifestSections.js";
import { buildManifestTree } from "../../src/pricing/buildManifestTree.js";

const AT_URL = "https://www.ticketmaster.at/event/stray-kids-world-tour-run-it-vienna-tickets/1808951782?language=en-us";

/* ── URL / config ─────────────────────────────────────────────────── */

test("AT linki kabul edilir: domain AT, eventId sayısal", () => {
  const p = parseTicketmasterUrl(AT_URL);
  assert.equal(p.site, "TICKETMASTER");
  assert.equal(p.domain, "AT");
  assert.equal(p.eventId, "1808951782");
  assert.equal(p.eventSlug, "stray-kids-world-tour-run-it-vienna-tickets");
});

test("AT, EU harita domain'i olarak EUR ve kendi availability host'uyla tanımlı", () => {
  assert.ok(EU_MAP_DOMAINS.includes("AT"));
  assert.equal(DOMAIN_CURRENCY.AT, "EUR");
  const c = EU_DOMAIN_CONFIG.AT;
  assert.equal(c.baseUrl, "https://availability.ticketmaster.at/api/v2/TM_AT/availability");
  assert.equal(c.priceDomain, "at");
  assert.equal(c.enablePrefixMatch, false);
  assert.equal(c.compoundKeyMatch, true);
});

/* ── Eşleştirme: anahtarlar "<kat>-<blok>", blok harfleri katlar arasında tekrar eder ── */

// Canlı yanıttaki biçim: "E3-I" (3. Rang Sektor E · Block I), "E1-J", "E1-I", ayakta "I-GA1"
const data = {
  groups: [
    { offerIds: ["o1"], places: { "E3-I": { 3: ["186"] } } },
    { offerIds: ["o2"], places: { "E1-I": { 1: ["10", "11"] } } },
    { offerIds: ["o3"], places: { "E1-J": { 4: ["161"] } } },
    { offerIds: ["o4"], sections: { "I-GA1": { placeCount: 300 } } },
  ],
  offers: [
    { id: "o1", price: { total: 22998 } },
    { id: "o2", price: { total: 30000 } },
    { id: "o3", price: { total: 45995 } },
    { id: "o4", price: { total: 6000 } },
  ],
};

const evalAT = (section, minSeats = 1, extra = {}) =>
  evaluateAvailability({
    data,
    offersMap: buildOffersMap(data),
    priceMap: null,
    section,
    minSeats,
    maxPrice: null,
    placesCount: calculatePlacesCount(data),
    domain: "AT",
    enablePrefixMatch: EU_DOMAIN_CONFIG.AT.enablePrefixMatch,
    compoundKeyMatch: EU_DOMAIN_CONFIG.AT.compoundKeyMatch,
    ...extra,
  });

test("'E3-I' yalnızca 3. Rang Sektor E'deki Block I'yı bulur (1. Rang'daki Block I'yı değil)", () => {
  const r = evalAT("E3-I");
  assert.equal(r.isAvailable, true);
  assert.equal(r.foundPrice, 22998);
  assert.deepEqual(r.foundSections, ["E3-I"]);
});

test("'E1' katın tüm bloklarını tarar, bulunan bölüm kat dahil yazılır", () => {
  const r = evalAT("E1");
  assert.equal(r.foundPrice, 30000);
  assert.deepEqual(r.foundSections, ["E1-I"]);
});

test("'I' yalnızca Innenraum (I-GA1) olur, hiçbir kattaki Block I değil", () => {
  const r = evalAT("I", 2);
  assert.equal(r.isAvailable, true);
  assert.equal(r.foundPrice, 6000);
  assert.deepEqual(r.foundSections, ["I-GA1"]);
});

test("katsız blok harfi ('J') eşleşmez; birden fazla kat-blok virgülle verilebilir", () => {
  assert.equal(evalAT("J").isAvailable, false);
  const r = evalAT("E1-J, E3-I");
  assert.equal(r.foundPrice, 22998);
  assert.deepEqual(r.foundSections, ["E3-I"]);
});

test("2'li arama aynı sırada yan yana koltuk ister", () => {
  assert.equal(evalAT("E3-I", 2).isAvailable, false); // tek koltuk (186)
  assert.equal(evalAT("E1-I", 2).isAvailable, true); // 10, 11
});

test("tüm salon aramasında bulunan bölüm kat dahil yazılır", () => {
  // Oturmalı koltuk varken ayakta alana bakılmaz (mevcut kural) → en ucuz oturmalı: E3-I
  const r = evalAT(null, 1);
  assert.equal(r.foundPrice, 22998);
  assert.deepEqual(r.foundSections, ["E3-I"]);
});

test("diğer domain'lerde eşleştirme değişmedi (blok soneki + önek)", () => {
  const r = evaluateAvailability({
    data,
    offersMap: buildOffersMap(data),
    priceMap: null,
    section: "I",
    minSeats: 1,
    maxPrice: null,
    placesCount: 0,
    domain: "CH",
  });
  // CH kuralı: son tireden sonrası "I" ile başlayan anahtarlar → E3-I ve E1-I
  assert.equal(r.foundPrice, 22998);
  assert.deepEqual(r.foundSections, ["I"]);
});

/* ── Manifest (axios mock) ────────────────────────────────────────── */

const manifest = {
  levels: [
    { code: "E1", name: "1. Rang Sektor E" },
    { code: "E3", name: "3. Rang Sektor E" },
    { code: "I", name: "Innenraum" },
  ],
  sections: [
    { code: "I", name: "Block I" },
    { code: "J", name: "Block J" },
    { code: "GA1", name: "INNENRAUM STEHPLATZ" },
  ],
};
const pubapi = { manifestSections: [{ name: "E1-I" }, { name: "E1-J" }, { name: "E3-I" }, { name: "I-GA1" }] };

function mockAxios(t, { primaryStatus = 200, pubapiStatus = 200 } = {}) {
  const calls = [];
  const original = axios.defaults.adapter;
  axios.defaults.adapter = async (config) => {
    calls.push(config.url);
    const reply = (status, body) => {
      if (status >= 400) throw Object.assign(new Error(`Request failed with status code ${status}`), { config, response: { status, data: body } });
      return { status, statusText: "", headers: {}, config, data: body };
    };
    if (config.url.includes("availability.ticketmaster.at/api/v2/TM_AT/manifest/")) return reply(primaryStatus, primaryStatus === 200 ? manifest : { response: "dynamic_block" });
    if (config.url.includes("pubapi.ticketmaster.com/sdk/static/manifest/v1/AT-")) return reply(pubapiStatus, pubapi);
    return reply(404, "unexpected");
  };
  t.after(() => { axios.defaults.adapter = original; });
  return calls;
}

test("AT manifest: kat satırı + kat-blok kodları, kat sırasıyla", async (t) => {
  const calls = mockAxios(t);
  const r = await fetchATManifestSections({ eventId: "1808951782" });
  assert.equal(r.success, true);
  assert.deepEqual(
    r.sections.map((s) => [s.code, s.name, !!s.isCategory]),
    [
      ["E1", "1. Rang Sektor E (tüm bloklar)", true],
      ["E1-I", "1. Rang Sektor E · Block I", false],
      ["E1-J", "1. Rang Sektor E · Block J", false],
      ["E3", "3. Rang Sektor E (tüm bloklar)", true],
      ["E3-I", "3. Rang Sektor E · Block I", false],
      ["I", "Innenraum (tüm bloklar)", true],
      ["I-GA1", "Innenraum · INNENRAUM STEHPLATZ", false],
    ]
  );
  assert.ok(calls.some((u) => u === "https://availability.ticketmaster.at/api/v2/TM_AT/manifest/1808951782"));
  assert.ok(calls.some((u) => u.endsWith("/AT-1808951782")));
});

test("AT manifest, ilan fiyatlandırma ağacında kat = kategori, blok = kategori altı olur", async (t) => {
  mockAxios(t);
  const { sections } = await fetchATManifestSections({ eventId: "1808951782" });
  const tree = buildManifestTree(sections);
  const e3 = tree.categories.find((c) => c.code === "E3");
  assert.equal(e3.name, "3. Rang Sektor E");
  assert.deepEqual(e3.sections.map((s) => s.code), ["E3-I"]);
  assert.equal(tree.loose.length, 0);
});

test("AT manifest: birincil 403 verirse adlar koddan üretilir, kodlar aynı kalır", async (t) => {
  mockAxios(t, { primaryStatus: 403 });
  const r = await fetchATManifestSections({ eventId: "1808951782" });
  assert.equal(r.success, true);
  assert.ok(r.sections.some((s) => s.code === "E3-I" && s.name === "E3 · Block I"));
});

test("AT manifest: pubapi yoksa yalnızca katlar listelenir", async (t) => {
  mockAxios(t, { pubapiStatus: 500 });
  const r = await fetchATManifestSections({ eventId: "1808951782" });
  assert.equal(r.success, true);
  assert.deepEqual(r.sections.map((s) => s.code), ["E1", "E3", "I"]);
});

test("manifest yönlendiricisi AT linkini AT servisine gönderir", async (t) => {
  const calls = mockAxios(t);
  const r = await fetchPrimaryManifestSections({ url: AT_URL });
  assert.equal(r.success, true);
  assert.ok(calls.some((u) => u.includes("ticketmaster.at")));
});
