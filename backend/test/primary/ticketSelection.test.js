import test from "node:test";
import assert from "node:assert/strict";
import { evaluateTicketSelection } from "../../src/primary/utils/fetchTicketSelection.js";

const type = (title, price, extra = {}) => ({
  title,
  locked: false,
  membershipLocked: false,
  quantities: [1, 2, 4],
  prices: [{ faceValue: price, serviceFeeChargesValue: 0 }],
  ...extra,
});

const data = { ticketTypes: [type("Grada Alta", 180), type("Pista General", 150)] };

test("uygun biletler içinde en ucuzu seçer", () => {
  const r = evaluateTicketSelection(data, { section: null, maxPrice: 20000 });
  assert.equal(r.isAvailable, true);
  assert.equal(r.foundPrice, 15000);
  assert.equal(r.foundSection, "Pista General");
  assert.equal(r.priceExceeded, false);
});

test("virgülle ayrılmış section'ları tek tek eşleştirir", () => {
  const r = evaluateTicketSelection(data, { section: "Palco, Grada", maxPrice: 20000 });
  assert.equal(r.isAvailable, true);
  assert.equal(r.foundSection, "Grada Alta");
});

test("hepsi maxPrice'ı aşıyorsa en ucuz aşan fiyatı priceExceeded ile döner", () => {
  const r = evaluateTicketSelection(data, { section: null, maxPrice: 10000 });
  assert.equal(r.isAvailable, false);
  assert.equal(r.priceExceeded, true);
  assert.equal(r.foundPrice, 15000);
  assert.equal(r.foundSection, "Pista General");
});

test("eşleşen bilet yoksa priceExceeded false ve fiyat boş kalır", () => {
  const r = evaluateTicketSelection(data, { section: "Palco", maxPrice: 10000 });
  assert.equal(r.isAvailable, false);
  assert.equal(r.priceExceeded, false);
  assert.equal(r.foundPrice, null);
});

test("kilitli ve minSeats'i karşılamayan bilet tiplerini atlar", () => {
  const r = evaluateTicketSelection(
    { ticketTypes: [type("Kilitli", 50, { locked: true }), type("Tekli", 60, { quantities: [1] }), type("Pista", 70)] },
    { section: null, maxPrice: null, minSeats: 2 },
  );
  assert.equal(r.foundPrice, 7000);
  assert.equal(r.foundSection, "Pista");
});
