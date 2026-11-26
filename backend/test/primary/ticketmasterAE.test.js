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
import { fetchAEManifestSections } from "../../src/primary/manifests/fetchAEManifestSections.js";
import { fetchPrimaryManifestSections } from "../../src/primary/manifests/fetchPrimaryManifestSections.js";
import { convert } from "../../src/shared/fxService.js";

const AE_URL = "https://www.ticketmaster.ae/event/ludovico-einaudi--uae-national-orchestra-tickets/1752811338";

/* ── URL / config ─────────────────────────────────────────────────── */

test("AE linki kabul edilir: domain AE, eventId sayısal", () => {
  const p = parseTicketmasterUrl(AE_URL);
  assert.equal(p.site, "TICKETMASTER");
  assert.equal(p.domain, "AE");
  assert.equal(p.eventId, "1752811338");
});

test("AE, EU harita domain'i olarak AED ve kendi availability host'uyla tanımlı", () => {
  assert.ok(EU_MAP_DOMAINS.includes("AE"));
  assert.equal(DOMAIN_CURRENCY.AE, "AED");
  assert.equal(formatPriceByCurrency(45000, "AED"), "AED 450.00");
  const c = EU_DOMAIN_CONFIG.AE;
  assert.equal(c.baseUrl, "https://availability.ticketmaster.ae/api/v2/TM_AE/availability");
  assert.equal(c.priceDomain, "ae");
  assert.equal(c.enablePrefixMatch, true);
  assert.equal(c.exactSuffixMatch, true);
});

/* ── Eşleştirme (Etihad Arena: 1, 3, FL) ──────────────────────────── */

const data = {
  groups: [
    { offerIds: ["o1"], places: { "1-101": { 2: ["5", "6"] } } },
    { offerIds: ["o2"], places: { "1-113": { 7: ["1"] } } },
    { offerIds: ["o3"], sections: { "FL-FLR": { placeCount: 200 } } },
  ],
  offers: [
    { id: "o1", priceType: 1, priceLevel: 1 },
    { id: "o2", priceType: 1, priceLevel: 2 },
    { id: "o3", priceType: 2, priceLevel: 1 },
  ],
};
const priceMap = { 1: { 1: 89500, 2: 45000 }, 2: { 1: 65000 } };

const evalAE = (section, minSeats = 1) =>
  evaluateAvailability({
    data,
    offersMap: buildOffersMap(data),
    priceMap,
    section,
    minSeats,
    maxPrice: null,
    placesCount: calculatePlacesCount(data),
    domain: "AE",
    enablePrefixMatch: EU_DOMAIN_CONFIG.AE.enablePrefixMatch,
    exactSuffixMatch: EU_DOMAIN_CONFIG.AE.exactSuffixMatch,
  });

test("'101' / '1-101' yalnızca o bölüm; '10' hiçbir şey", () => {
  assert.equal(evalAE("101").foundPrice, 89500);
  assert.equal(evalAE("1-101").foundPrice, 89500);
  assert.equal(evalAE("10").isAvailable, false);
});

test("'1' Level 1'in tamamı (en ucuz 113), 'FL' / 'FLR' ayakta alan", () => {
  const l1 = evalAE("1");
  assert.equal(l1.foundPrice, 45000);
  assert.deepEqual(l1.foundSections, ["113"]);
  for (const s of ["FL", "FLR"]) {
    const r = evalAE(s, 2);
    assert.equal(r.foundPrice, 65000, s);
    assert.deepEqual(r.foundSections, ["FLR"], s);
  }
});

test("2'li arama aynı sırada yan yana koltuk ister", () => {
  assert.equal(evalAE("101", 2).isAvailable, true);
  assert.equal(evalAE("113", 2).isAvailable, false);
});

/* ── AED dönüşümü (USD peg'i; Frankfurter AED vermiyor) ───────────── */

test("AED, USD'ye sabit kurla (3.6725) EUR'ya çevrilir", async (t) => {
  const original = axios.defaults.adapter;
  axios.defaults.adapter = async (config) => {
    if (config.url.includes("frankfurter")) {
      return { status: 200, statusText: "", headers: {}, config, data: { base: "EUR", rates: { USD: 1.1, GBP: 0.86 } } };
    }
    throw new Error(`unexpected ${config.url}`);
  };
  t.after(() => { axios.defaults.adapter = original; });
  // 1 EUR = 1.1 USD = 4.03975 AED → 1000 AED ≈ 247.54 EUR
  assert.equal(await convert(100000, "AED", "EUR"), Math.round(100000 / (1.1 * 3.6725)));
  assert.equal(await convert(10000, "EUR", "AED"), Math.round(10000 * 1.1 * 3.6725));
});

/* ── Manifest (axios mock) ────────────────────────────────────────── */

test("AE manifest: kat satırları + kısa bölüm kodları, Floor adıyla", async (t) => {
  const original = axios.defaults.adapter;
  axios.defaults.adapter = async (config) => {
    const reply = (body) => ({ status: 200, statusText: "", headers: {}, config, data: body });
    if (config.url.includes("availability.ticketmaster.ae/api/v2/TM_AE/manifest/")) {
      return reply({ levels: [{ code: "1", name: "Level 1" }, { code: "3", name: "Level 3" }, { code: "FL", name: "FLOOR" }], sections: [{ code: "FLR", name: "Floor" }] });
    }
    if (config.url.includes("pubapi.ticketmaster.com/sdk/static/manifest/v1/AE-")) {
      return reply({ manifestSections: ["1-101", "1-113", "3-315", "FL-FLR"].map((name) => ({ name })) });
    }
    throw new Error(`unexpected ${config.url}`);
  };
  t.after(() => { axios.defaults.adapter = original; });

  const r = await fetchAEManifestSections({ eventId: "1752811338" });
  assert.deepEqual(
    r.sections.map((s) => [s.code, s.name, !!s.isCategory]),
    [
      ["1", "Level 1 (tüm bölümler)", true],
      ["101", "Level 1 · 101", false],
      ["113", "Level 1 · 113", false],
      ["3", "Level 3 (tüm bölümler)", true],
      ["315", "Level 3 · 315", false],
      ["FL", "FLOOR (tüm bölümler)", true],
      ["FLR", "FLOOR · Floor", false],
    ]
  );
  const routed = await fetchPrimaryManifestSections({ url: AE_URL });
  assert.equal(routed.success, true);
  assert.equal(routed.sections.length, 7);
});
