import test from "node:test";
import assert from "node:assert/strict";
import axios from "axios";
import { isAccessiblePick } from "../../src/primary/utils/accessiblePick.js";
import { fetchAU } from "../../src/primary/fetchers/fetch-au.js";
import { fetchUK } from "../../src/primary/fetchers/fetch-uk.js";

/* ── Tanıma ───────────────────────────────────────────────────────── */

test("erişilebilir kayıtlar adından tanınır, normal kayıtlar değil", () => {
  assert.equal(isAccessiblePick({ name: "Stage Front GA (18+ Only) - Accessible Seating." }), true);
  assert.equal(isAccessiblePick({ name: "General Admission (18+ Only) - Accompanying." }), true);
  assert.equal(isAccessiblePick({ name: "Wheelchair Accessible" }), true);
  assert.equal(isAccessiblePick({ name: "Silla de ruedas - Zona A" }), true);
  assert.equal(isAccessiblePick({ name: "Stage Front GA (18+ Only)" }), false);
  assert.equal(isAccessiblePick({ name: "General Admission", description: "Reserved Seating - Grandstand North" }), false);
  assert.equal(isAccessiblePick({}), false);
});

/* ── Fetcher'lar (axios mock) ─────────────────────────────────────── */

function mockQuickpicks(t, { picks, manifestSections = [] }) {
  const original = axios.defaults.adapter;
  axios.defaults.adapter = async (config) => {
    const reply = (data) => ({ status: 200, statusText: "", headers: {}, config, data });
    if (config.url.includes("/sdk/static/manifest/v1/")) return reply({ manifestSections });
    if (config.url.includes("/api/quickpicks/")) return reply({ total: picks.length, picks });
    throw new Error(`unexpected ${config.url}`);
  };
  t.after(() => { axios.defaults.adapter = original; });
}

// Calvin Harris Brisbane (AU, 2026-11-28 canlı yanıt): normal stok tükenmiş, yalnız erişilebilir kontenjan
const calvinHarrisPicks = [
  { id: "135828586", type: "general-seating", section: "REL1", name: "General Admission (18+ Only) - Accessible Seating.", originalPrice: 193.57, description: "General Admission" },
  { id: "657997329", type: "general-seating", section: "FRNT", name: "Stage Front GA (18+ Only) - Accessible Seating.", originalPrice: 254.74, description: "Stage Front General Admission" },
];
const gaManifest = [{ name: "FRNT", ga: true }, { name: "REL1", ga: true }];

test("AU: yalnız erişilebilir kayıt varsa FRNT bulunmaz (yanlış BULUNDU yok)", async (t) => {
  mockQuickpicks(t, { picks: calvinHarrisPicks, manifestSections: gaManifest });
  const r = await fetchAU({ eventId: "1300652FAD854D9E", sectionsToCheck: ["FRNT"], minSeats: 1, maxPrice: null });
  assert.equal(r.success, true);
  assert.equal(r.isAvailable, false);
  assert.equal(r.priceExceeded, false);
  assert.equal(r.foundPrice, null);
});

test("AU: tüm salon aramasında da erişilebilir kayıtlar sayılmaz; normal kayıt gelince bulunur", async (t) => {
  mockQuickpicks(t, { picks: calvinHarrisPicks, manifestSections: gaManifest });
  assert.equal((await fetchAU({ eventId: "1300652FAD854D9E", sectionsToCheck: null, minSeats: 1, maxPrice: null })).isAvailable, false);

  mockQuickpicks(t, {
    picks: [...calvinHarrisPicks, { id: "x", type: "general-seating", section: "FRNT", name: "Stage Front GA (18+ Only)", originalPrice: 254.74 }],
    manifestSections: gaManifest,
  });
  const r = await fetchAU({ eventId: "1300652FAD854D9E", sectionsToCheck: ["FRNT"], minSeats: 1, maxPrice: null });
  assert.equal(r.isAvailable, true);
  assert.equal(r.foundPrice, 25474);
});

test("UK: erişilebilir kayıt atlanır, normal kayıt bulunur", async (t) => {
  mockQuickpicks(t, {
    picks: [
      { id: "a", section: "STAND", name: "Standing - Wheelchair Accessible", originalPrice: 50 },
      { id: "b", section: "STAND", name: "Standing", originalPrice: 80 },
    ],
  });
  const r = await fetchUK({ eventId: "360065667A811BF7", sectionsToCheck: ["STAND"], maxPrice: null });
  assert.equal(r.isAvailable, true);
  assert.equal(r.foundPrice, 8000);
});
