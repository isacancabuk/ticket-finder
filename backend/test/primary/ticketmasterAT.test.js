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
import { TM_COOKIE_DOMAINS, TM_SIX_HOUR_DOMAINS } from "../../src/primary/utils/tmCookieStore.js";
import { verifyDomainCookieLive } from "../../src/primary/utils/tmCookieHarvester.js";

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
  assert.equal(c.exactSuffixMatch, true);
});

/* ── Section eşleştirme (AT anahtar biçimi "<kat>-<section>") ─────── */

// Gerçek AT manifest'inden: katlar A1, A2, I (Innenraum); section'lar E (Block E), G, GA1 (Stehplatz), I (Block I)
const data = {
  groups: [
    { offerIds: ["o1"], places: { "A1-E": { 1: ["5", "6"] }, "A2-E": { 3: ["9"] } } },
    { offerIds: ["o2"], places: { "B1-G": { 2: ["1", "2"] } } },
    { offerIds: ["o3"], places: { "C2-I": { 4: ["7", "8"] } } },
    { offerIds: ["o4"], sections: { "I-GA1": { placeCount: 300 } } },
  ],
  offers: [
    { id: "o1", price: { total: 9000 } },
    { id: "o2", price: { total: 12000 } },
    { id: "o3", price: { total: 8000 } },
    { id: "o4", price: { total: 6000 } },
  ],
};

const evalAT = (section, minSeats = 1) =>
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
    exactSuffixMatch: EU_DOMAIN_CONFIG.AT.exactSuffixMatch,
  });

test("Block E tüm katlardaki E bloklarını eşleştirir", () => {
  const r = evalAT("E");
  assert.equal(r.isAvailable, true);
  assert.equal(r.foundPrice, 9000);
  assert.deepEqual(r.foundSections, ["E"]);
});

test("Block G, ayakta alan GA1'i eşleştirmez (tam eşleşme)", () => {
  const r = evalAT("G");
  assert.equal(r.foundPrice, 12000);
  assert.deepEqual(r.foundSections, ["G"]);
});

test("GA1 (Innenraum Stehplatz) GA bölümünden bulunur", () => {
  const r = evalAT("GA1", 2);
  assert.equal(r.isAvailable, true);
  assert.equal(r.foundPrice, 6000);
  assert.deepEqual(r.foundSections, ["GA1"]);
});

test("'I' yalnızca Block I'yı eşleştirir, Innenraum katındaki GA1'i değil", () => {
  const r = evalAT("I");
  assert.equal(r.foundPrice, 8000);
  assert.deepEqual(r.foundSections, ["I"]);
});

test("2'li arama aynı sırada yan yana koltuk ister", () => {
  const r = evalAT("E", 2);
  assert.equal(r.isAvailable, true); // A1-E sıra 1: 5,6
  const none = evaluateAvailability({
    data: { groups: [{ offerIds: ["o1"], places: { "A2-E": { 3: ["9"] } } }], offers: data.offers },
    offersMap: buildOffersMap(data),
    priceMap: null,
    section: "E",
    minSeats: 2,
    maxPrice: null,
    placesCount: 1,
    domain: "AT",
    exactSuffixMatch: true,
  });
  assert.equal(none.isAvailable, false);
});

test("diğer domain'lerde önek eşleşmesi değişmedi (exactSuffixMatch varsayılanı kapalı)", () => {
  // Sadece ayakta alan "I-GA1" satışta; "G" araması:
  const gaOnly = { groups: [data.groups[3]], offers: data.offers };
  const run = (extra) =>
    evaluateAvailability({
      data: gaOnly,
      offersMap: buildOffersMap(gaOnly),
      priceMap: null,
      section: "G",
      minSeats: 1,
      maxPrice: null,
      placesCount: 300,
      ...extra,
    });
  // CH gibi diğer domain'ler: önek eşleşmesi ("G" → "GA1") korunuyor
  assert.equal(run({ domain: "CH" }).isAvailable, true);
  // AT: tam eşleşme → Block G aranırken ayakta alan bulunmaz
  assert.equal(run({ domain: "AT", exactSuffixMatch: true }).isAvailable, false);
});

/* ── Manifest (axios mock) ────────────────────────────────────────── */

const manifest = {
  levels: [
    { code: "A1", name: "1. Rang Sektor A" },
    { code: "I", name: "Innenraum" },
  ],
  sections: [
    { code: "E", name: "Block E" },
    { code: "GA1", name: "INNENRAUM STEHPLATZ" },
  ],
};
const pubapi = { manifestSections: [{ name: "A1-E" }, { name: "I-GA1" }] };

function mockAxios(t, { primaryStatus = 200 } = {}) {
  const calls = [];
  const original = axios.defaults.adapter;
  axios.defaults.adapter = async (config) => {
    calls.push(config.url);
    const reply = (status, data) => {
      if (status >= 400) throw Object.assign(new Error(`Request failed with status code ${status}`), { config, response: { status, data } });
      return { status, statusText: "", headers: {}, config, data };
    };
    if (config.url.includes("availability.ticketmaster.at/api/v2/TM_AT/manifest/")) return reply(primaryStatus, primaryStatus === 200 ? manifest : { response: "dynamic_block" });
    if (config.url.includes("pubapi.ticketmaster.com/sdk/static/manifest/v1/AT-")) return reply(200, pubapi);
    return reply(404, "unexpected");
  };
  t.after(() => { axios.defaults.adapter = original; });
  return calls;
}

test("AT manifest: section'lar ve kat bilgisi (category) gelir", async (t) => {
  const calls = mockAxios(t);
  const r = await fetchATManifestSections({ eventId: "1808951782" });
  assert.equal(r.success, true);
  const byCode = Object.fromEntries(r.sections.map((s) => [s.code, s]));
  assert.equal(byCode.E.name, "Block E");
  assert.equal(byCode.E.category, "1. Rang Sektor A");
  assert.equal(byCode.GA1.category, "Innenraum");
  assert.ok(calls.some((u) => u === "https://availability.ticketmaster.at/api/v2/TM_AT/manifest/1808951782"));
  assert.ok(calls.some((u) => u.endsWith("/AT-1808951782")));
});

test("AT manifest: birincil 403 verirse pubapi fallback kullanılır", async (t) => {
  mockAxios(t, { primaryStatus: 403 });
  const r = await fetchATManifestSections({ eventId: "1808951782" });
  assert.equal(r.success, true);
  assert.deepEqual(r.sections.map((s) => s.code).sort(), ["E", "GA1"]);
});

test("manifest yönlendiricisi AT linkini AT servisine gönderir", async (t) => {
  const calls = mockAxios(t);
  const r = await fetchPrimaryManifestSections({ url: AT_URL });
  assert.equal(r.success, true);
  assert.ok(calls.some((u) => u.includes("ticketmaster.at")));
});

/* ── Primary Cookie Store & Harvester ────────────────────────────── */

test("AT, otomatik Primary cookie store ve 6 saatlik harvester listelerine dahil", async (t) => {
  assert.ok(TM_COOKIE_DOMAINS.includes("AT"));
  assert.ok(TM_SIX_HOUR_DOMAINS.includes("AT"));

  const original = axios.defaults.adapter;
  const calls = [];
  axios.defaults.adapter = async (config) => {
    calls.push(config.url);
    return { status: 200, statusText: "", headers: {}, config, data: { groups: [] } };
  };
  t.after(() => { axios.defaults.adapter = original; });

  const check = await verifyDomainCookieLive("AT", "tmpt=1:CAISGFyA1aWR3UnkLehEmz9mwUJXrPvrvvDNARjI7prYBiIvZaJrH7z1dDOrlLhx6WFREzZQ3RQuHyd5k84RYTnd6ZWTfDxWFD12mBGBGp41uoo");
  assert.equal(check.ok, true);
  assert.equal(check.status, 200);
  assert.ok(calls.some((u) => u.includes("availability.ticketmaster.at/api/v2/TM_AT/availability/")));
});
