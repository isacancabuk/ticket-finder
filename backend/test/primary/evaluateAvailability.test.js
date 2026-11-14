import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateAvailability,
  buildOffersMap,
  calculatePlacesCount,
} from "../../src/primary/services/evaluateAvailability.js";

// U2 ES (180682429) yanıtının küçültülmüş hali: koltuk var, offer'larda fiyat yok
const unpriced = {
  groups: [
    { generalAdmission: false, offerIds: ["A"], places: { "TI-137": { 7: ["7", "9", "11"] } } },
    { generalAdmission: true, offerIds: [], sections: { "-PISTA": { placeCount: 50 } } },
  ],
  offers: [{ id: "A", priceLevel: 5, priceType: 41, type: "standard" }],
};

function run(data, extra = {}) {
  return evaluateAvailability({
    data,
    offersMap: buildOffersMap(data),
    priceMap: null,
    section: "137",
    minSeats: 2,
    maxPrice: 50000,
    placesCount: calculatePlacesCount(data),
    domain: "ES",
    ...extra,
  });
}

test("satış durumu bilinmiyorsa fiyatsız koltuk FOUND (-1) sayılır (queue-it davranışı korunur)", () => {
  const r = run(unpriced);
  assert.equal(r.isAvailable, true);
  assert.equal(r.foundPrice, -1);
});

test("satış kapalıysa fiyatsız koltuk bilet sayılmaz", () => {
  const r = run(unpriced, { salesClosed: true });
  assert.equal(r.isAvailable, false);
  assert.equal(r.foundPrice, null);
  assert.equal(r.priceExceeded, false);
  assert.deepEqual(r.foundSections, []);
});

test("satış kapalıysa offer'sız GA bölümü de bilet sayılmaz", () => {
  const r = run(unpriced, { salesClosed: true, section: "PISTA", minSeats: 1 });
  assert.equal(r.isAvailable, false);
  assert.equal(run(unpriced, { section: "PISTA", minSeats: 1 }).isAvailable, true);
});

test("satış kapalı olsa da API fiyatı olan offer değerlendirilmeye devam eder", () => {
  const priced = {
    ...unpriced,
    offers: [{ id: "A", priceLevel: 5, priceType: 41, type: "standard", price: { total: 12000 } }],
  };
  const r = run(priced, { salesClosed: true });
  assert.equal(r.isAvailable, true);
  assert.equal(r.foundPrice, 12000);
});
