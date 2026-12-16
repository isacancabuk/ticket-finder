import test from "node:test";
import assert from "node:assert/strict";
import { fetchListingPrices, sectionFilterNames, withEventCasing } from "../../src/pricing/sites/ticombo.js";

test("category adlarına etkinlikteki yazılışı eklenir", () => {
  assert.deepEqual(withEventCasing(["Plateia Em Pé"], ["PLATEIA EM PÉ", "Upper Tier"]), ["Plateia Em Pé", "PLATEIA EM PÉ"]);
  assert.deepEqual(withEventCasing(["Upper Tier"], ["Upper Tier"]), ["Upper Tier"]);
});

test("section filtresi adları: category adı hariç, category'li code'dan section", () => {
  assert.deepEqual(sectionFilterNames("Upper Tier, Upper Tier › 23, 8, 8", ["Upper Tier"]), ["23", "8"]);
  assert.deepEqual(sectionFilterNames(null, ["Upper Tier"]), []);
});

test("category sayfalaması erken biterse section filtresiyle tekrar istenir", async (t) => {
  const item = (id, section, sellingEur) => ({
    listingId: id,
    status: "ACTIVE",
    ticket: { category: "Unterrang", section },
    price: { sellingEur, commissionRate: 25 },
  });
  const urls = [];
  t.mock.method(globalThis, "setTimeout", (fn) => queueMicrotask(fn)); // istek arası bekleme
  t.mock.method(globalThis, "fetch", async (url) => {
    const u = decodeURIComponent(String(url));
    urls.push(u);
    if (!u.includes("/listings")) return Response.json({ payload: [{ ticketTypes: [{ name: "Unterrang" }] }] });
    if (u.includes("&sections=")) return Response.json({ payload: [item("b", "K2", 250)], meta: { total: 1 } });
    return Response.json({ payload: [item("a", "", 125)], meta: { total: 87, cursor: { next: "" } } });
  });

  const result = await fetchListingPrices({
    listing: { ticomboEventUrl: "https://www.ticombo.com/en/x/y/z/TestEvent1" },
    rows: [{ id: "r", category: "Unterrang", ticomboOriginalCategory: "Unterrang", ticomboSections: "K2" }],
    role: "target",
  });

  assert.equal(result.rows.r[2].count, 87); // sayı category isteğinden gelir
  assert.deepEqual(result.rows.r[2].section, [{ price: 40000, label: "K2" }]);
  assert.equal(result.rows.r[2].category.length, 1);
  assert.ok(urls.some((u) => u.includes("&sections=1:K2|4:K2")));
  assert.ok(urls.filter((u) => u.includes("/listings")).every((u) => u.includes("limit=50&")));
});
