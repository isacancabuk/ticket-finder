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
import { fetchFIManifestSections } from "../../src/primary/manifests/fetchFIManifestSections.js";
import { fetchPrimaryManifestSections } from "../../src/primary/manifests/fetchPrimaryManifestSections.js";

const FI_URL = "https://www.ticketmaster.fi/event/pitbull-im-back-lippuja/1285662456";

/* ── URL / config ─────────────────────────────────────────────────── */

test("FI linki kabul edilir: domain FI, eventId sayısal", () => {
  const p = parseTicketmasterUrl(FI_URL);
  assert.equal(p.site, "TICKETMASTER");
  assert.equal(p.domain, "FI");
  assert.equal(p.eventId, "1285662456");
});

test("FI, EU harita domain'i olarak EUR ve kendi availability host'uyla tanımlı", () => {
  assert.ok(EU_MAP_DOMAINS.includes("FI"));
  assert.equal(DOMAIN_CURRENCY.FI, "EUR");
  const c = EU_DOMAIN_CONFIG.FI;
  assert.equal(c.baseUrl, "https://availability.ticketmaster.fi/api/v2/TM_FI/availability");
  assert.equal(c.priceDomain, "fi");
  assert.equal(c.enablePrefixMatch, true);
  assert.equal(c.exactSuffixMatch, true);
});

/* ── Eşleştirme (Veikkaus Arena: A, B, P, PE, Y) ──────────────────── */

const data = {
  groups: [
    { offerIds: ["o1"], places: { "A-108": { 5: ["10", "11"] } } },
    { offerIds: ["o2"], places: { "B-A121": { 1: ["1", "2"] } } },
    { offerIds: ["o3"], places: { "Y-312": { 9: ["4"] } } },
    { offerIds: ["o4"], sections: { "PE-GC": { placeCount: 50 } } },
    { offerIds: ["o5"], sections: { "PE-PE": { placeCount: 900 } } },
  ],
  offers: [
    { id: "o1", price: { total: 9900 } },
    { id: "o2", price: { total: 25000 } },
    { id: "o3", price: { total: 5900 } },
    { id: "o4", price: { total: 18900 } },
    { id: "o5", price: { total: 7900 } },
  ],
};

const evalFI = (section, minSeats = 1) =>
  evaluateAvailability({
    data,
    offersMap: buildOffersMap(data),
    priceMap: null,
    section,
    minSeats,
    maxPrice: null,
    placesCount: calculatePlacesCount(data),
    domain: "FI",
    enablePrefixMatch: EU_DOMAIN_CONFIG.FI.enablePrefixMatch,
    exactSuffixMatch: EU_DOMAIN_CONFIG.FI.exactSuffixMatch,
  });

test("'108' / 'A-108' yalnızca o bölüm; 'A' Alakatsomo'nun tamamı, aitio 'A121' değil", () => {
  assert.equal(evalFI("108").foundPrice, 9900);
  assert.equal(evalFI("A-108").foundPrice, 9900);
  const a = evalFI("A");
  assert.equal(a.foundPrice, 9900);
  assert.deepEqual(a.foundSections, ["108"]);
  assert.equal(evalFI("A121", 2).foundPrice, 25000);
});

test("'PE-PE' yalnız Permanto; 'PE' (kat) Permanto + Golden Circle; 'GC' yalnız Golden Circle", () => {
  const pe = evalFI("PE-PE", 2);
  assert.equal(pe.foundPrice, 7900);
  assert.deepEqual(pe.foundSections, ["PE"]);
  assert.equal(evalFI("GC", 2).foundPrice, 18900);
  assert.equal(evalFI("PE", 2).foundPrice, 7900); // kat: en ucuzu Permanto
});

test("2'li arama aynı sırada yan yana koltuk ister", () => {
  assert.equal(evalFI("312", 2).isAvailable, false);
  assert.equal(evalFI("108", 2).isAvailable, true);
});

/* ── Manifest (axios mock) ────────────────────────────────────────── */

test("FI manifest: kat koduyla çakışan bölüm (PE) kat-bölüm koduyla listelenir, diğerleri kısa", async (t) => {
  const original = axios.defaults.adapter;
  axios.defaults.adapter = async (config) => {
    const reply = (body) => ({ status: 200, statusText: "", headers: {}, config, data: body });
    if (config.url.includes("availability.ticketmaster.fi/api/v2/TM_FI/manifest/")) {
      return reply({
        levels: [{ code: "A", name: "ALAKATSOMO" }, { code: "B", name: "AITIO" }, { code: "PE", name: "PERMANTO" }],
        sections: [{ code: "A121", name: "AITIO 121" }, { code: "GC", name: "GOLDEN CIRCLE" }, { code: "PE", name: "PERMANTO" }],
      });
    }
    if (config.url.includes("pubapi.ticketmaster.com/sdk/static/manifest/v1/FI-")) {
      return reply({ manifestSections: ["A-108", "B-A121", "PE-GC", "PE-PE"].map((name) => ({ name })) });
    }
    throw new Error(`unexpected ${config.url}`);
  };
  t.after(() => { axios.defaults.adapter = original; });

  const r = await fetchFIManifestSections({ eventId: "1285662456" });
  assert.deepEqual(
    r.sections.map((s) => [s.code, s.name, !!s.isCategory]),
    [
      ["A", "ALAKATSOMO (tüm bölümler)", true],
      ["108", "ALAKATSOMO · 108", false],
      ["B", "AITIO (tüm bölümler)", true],
      ["A121", "AITIO · AITIO 121", false],
      ["PE", "PERMANTO (tüm bölümler)", true],
      ["GC", "PERMANTO · GOLDEN CIRCLE", false],
      ["PE-PE", "PERMANTO · PERMANTO", false],
    ]
  );
  const codes = r.sections.map((s) => s.code);
  assert.equal(new Set(codes).size, codes.length, "seçicide aynı kod iki kez olmamalı");
  const routed = await fetchPrimaryManifestSections({ url: FI_URL });
  assert.equal(routed.success, true);
});
