import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchEventListings, normalizeListing, panelListingId } from "../../src/myListings/tixstockListings.js";

const layout = {
  categories: [
    { id: 10, name: "Upper Tier", sections: [{ name: "205", ids: [101, 102] }] },
    { id: 20, name: "Floor", sections: [{ name: "Floor A", ids: [201] }] },
  ],
};
const raw = (over = {}) => ({
  id: "01m9jdwba0asmxwcjne2h5d3ag", card: "1796987940824", status: "yes", category: "10", section: "102", section_text: "",
  row: ".", first_seat: "202", quantity_available: 2, quantity_sold: 2, split_type: "ANY", sell_price: "450.50", sell_price_currency: "EUR",
  face_value: "175", face_value_currency: "EUR", ticket_type: "eticket", sub_ticket_type: "pdf", in_hand: "no", date_to_ship: "2027-01-06",
  restrictions: [999970], exchanges: [18, 29, 29], ...over,
});

test("panelde görünen Listing ID, ilan kimliğinin crc32'sidir", () => {
  assert.equal(panelListingId("01m9jdwba0asmxwcjne2h5d3ag"), "2667009374");
});

test("ilan dönüşümü: ID → ad, fiyat cent, kısmi satış", () => {
  const l = normalizeListing(raw(), layout);
  assert.equal(l.categoryName, "Upper Tier");
  assert.equal(l.sectionName, "205"); // aynı adlı section'ın ikinci ID'si de çözülür
  assert.deepEqual([l.price, l.faceValue, l.currency], [45050, 17500, "EUR"]);
  assert.deepEqual([l.quantityAvailable, l.quantitySold, l.firstSeat], [2, 2, "202"]);
  assert.deepEqual([l.status, l.inHand], ["ACTIVE", false]);
  assert.deepEqual([l.restrictionIds, l.exchangeIds], [[999970], [18, 29]]);
});

test("ilan dönüşümü: section'sız, koltuksuz ve yayında olmayan ilan", () => {
  const l = normalizeListing(raw({ category: "20", section: "", first_seat: "", status: "no" }), layout);
  assert.deepEqual([l.categoryName, l.tixstockSectionId, l.sectionName, l.firstSeat, l.status], ["Floor", null, null, null, "UNPUBLISHED"]);
});

test("ilan listesi: bütün sayfalar okunur, eksik okuma hata verir", async () => {
  const pages = { 1: [{ id: "a" }, { id: "b" }], 2: [{ id: "c" }] };
  const request = (total) => async (_m, _p, { body }) => ({ data: pages[body.page], meta: { last_page: 2, total } });
  assert.deepEqual((await fetchEventListings("e1", request(3))).map((l) => l.id), ["a", "b", "c"]);
  await assert.rejects(fetchEventListings("e1", request(4)), { code: "TIXSTOCK_LIST_CHANGED" });
});
