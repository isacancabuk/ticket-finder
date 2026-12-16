import test from "node:test";
import assert from "node:assert/strict";
import { buildTicomboSectionCode, parseTicomboSectionCode } from "../../src/secondary/shared/ticomboSectionCode.js";
import { fetchTicomboAvailability } from "../../src/secondary/fetch/fetchTicomboAvailability.js";
import { prepareSectionCodes } from "../../src/pricing/core/matching.js";

const listing = (category, section, sellingEur) => ({
  listingId: `${category}-${section}`,
  status: "ACTIVE",
  ticket: { category, section, amount: 2, splitType: 0 },
  price: { sellingEur, commissionRate: 50 },
});

const check = (section) =>
  fetchTicomboAvailability({
    eventId: "x",
    section,
    minSeats: 2,
    _sharedData: {
      payload: [listing("Upper Tier", "23", 100), listing("Lower Tier", "23", 300), listing("Level 2", "7", 50)],
    },
  });

test("category'li code üretilir ve geri ayrıştırılır", () => {
  assert.equal(buildTicomboSectionCode("Upper Tier", "23"), "Upper Tier › 23");
  assert.deepEqual(parseTicomboSectionCode("UPPER TIER › 23"), { category: "UPPER TIER", section: "23" });
  assert.deepEqual(parseTicomboSectionCode("Upper Tier › Section 23"), { category: "Upper Tier", section: "23" });
  assert.equal(parseTicomboSectionCode("23"), null);
});

test("category'li code yalnızca o tribünü bulur, sade numara hepsini kapsar", async () => {
  assert.equal((await check("LOWER TIER › 23")).foundPrice, 90000);
  assert.equal((await check("UPPER TIER › 23")).foundPrice, 30000);
  assert.equal((await check("23")).foundPrice, 30000);
  assert.equal((await check("UPPER TIER › 24")).isAvailable, false);
});

test("sade numara category adındaki sayıyla eşleşmez", async () => {
  assert.equal((await check("2")).isAvailable, false);
  assert.equal((await check("LEVEL 2")).foundPrice, 15000);
});

test("ilan fiyatlandırma category'li code'dan section'ı alır", () => {
  assert.deepEqual(prepareSectionCodes("Upper Tier › 23, 8, Upper Tier", ["Upper Tier"]), ["23", "8"]);
});
