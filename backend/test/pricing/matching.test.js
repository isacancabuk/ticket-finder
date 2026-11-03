import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeLabel,
  prepareSectionCodes,
  sectionMatches,
  classifyMarketListing,
} from "../../src/pricing/core/matching.js";

test("normalizeLabel: büyük / küçük harf, aksan, boşluk", () => {
  assert.equal(normalizeLabel("  STEHPLÄTZE "), "stehplatze");
  assert.equal(normalizeLabel("Standing   Floor"), "standing floor");
});

test("§4 Karar 6.4: wizard'ın section listesine yazdığı category adı section kodu sayılmaz", () => {
  // Ticombo / TixStock (Pitbull, Lower Tier)
  assert.deepEqual(prepareSectionCodes("Lower Tier, I1, J1, S1", ["Lower Tier"]), ["i1", "j1", "s1"]);
});

test("Gigsberg kodları: 'Lower Tier - C0' → 'c0'", () => {
  assert.deepEqual(prepareSectionCodes("Lower Tier - C0, Lower Tier - D0", ["Lower Tier"]), ["c0", "d0"]);
});

test("section eşleşmesi: StubHub 'LOWER RING C0' ↔ 'Lower Ring C0'", () => {
  const codes = prepareSectionCodes("LOWER RING C0, LOWER RING D0", ["Lower Ring"]);
  assert.equal(sectionMatches("Lower Ring C0", codes), true);
  assert.equal(sectionMatches("Upper Ring C0", codes), false);
});

test("section eşleşmesi: tek kelimelik taraf çok kelimelinin son kelimesine eşitse", () => {
  const codes = prepareSectionCodes("LOWER RING C0", ["Lower Ring"]);
  assert.equal(sectionMatches("C0", codes), true);
  assert.equal(sectionMatches("Lower Ring C0", prepareSectionCodes("C0", [])), true);
});

test("section eşleşmesi: 'Section 320' = '320', '104' ≠ '1045'", () => {
  assert.equal(sectionMatches("Section 320", prepareSectionCodes("320", [])), true);
  assert.equal(sectionMatches("1045", prepareSectionCodes("104", [])), false);
  assert.equal(sectionMatches("Block 104", prepareSectionCodes("104", [])), true);
});

test("section eşleşmesi: harfli kodlar büyük / küçük harf duyarsız (Liverpool 'Kg' = 'KG')", () => {
  assert.equal(sectionMatches("KG", prepareSectionCodes("Kg, Kh", [])), true);
});

const lowerTier = {
  sectionCodes: prepareSectionCodes("A1, B1, C0", ["Lower Tier"]),
  categoryAliases: ["Lower Tier", "Lower Ring"],
};

test("§4 Karar 6.1: kodlardan biriyle eşleşen → section market listing", () => {
  assert.equal(classifyMarketListing({ section: "C0", categoryLabel: "Lower Tier" }, lowerTier), "section");
});

test("§4 Karar 6.2: section boş ya da category adı → category-only", () => {
  assert.equal(classifyMarketListing({ section: "", categoryLabel: "Lower Tier" }, lowerTier), "category");
  assert.equal(classifyMarketListing({ section: "LOWER TIER", categoryLabel: "Lower Tier" }, lowerTier), "category");
  // Viagogo: section = ticketClassName
  assert.equal(
    classifyMarketListing({ section: "Stehplätze", categoryLabel: "Stehplätze" }, { sectionCodes: [], categoryAliases: ["STEHPLÄTZE"] }),
    "category"
  );
});

test("§4 Karar 6.2: Vivid 'Shortside Upper Tier' group'undaki 'Upper tier' category-only", () => {
  const row = { sectionCodes: prepareSectionCodes("AU2, AU3", []), categoryAliases: ["Shortside Upper Tier"] };
  assert.equal(classifyMarketListing({ section: "Upper tier", categoryLabel: "Shortside Upper Tier" }, row), "category");
  assert.equal(classifyMarketListing({ section: "SHORTSIDE UPPER TIER", categoryLabel: "Shortside Upper Tier" }, row), "category");
});

test("§4 Karar 6.3: başka bir category'nin ya da seçilmemiş section'ın market listing'i sayılmaz", () => {
  assert.equal(classifyMarketListing({ section: "C2", categoryLabel: "Upper Tier" }, lowerTier), null);
  assert.equal(classifyMarketListing({ section: "Z9", categoryLabel: "Lower Tier" }, lowerTier), null);
  assert.equal(classifyMarketListing({ section: "", categoryLabel: "Upper Tier" }, lowerTier), null);
});

test("§4 Karar 7: Gigsberg section'lılar block numarasıyla, category adı ne olursa olsun", () => {
  const row = {
    sectionCodes: prepareSectionCodes("Longside Lower Tier - 4, Longside Lower Tier - 5", []),
    categoryAliases: ["Longside Lower Tier", "LONGSIDE LOWER"],
  };
  assert.equal(classifyMarketListing({ section: "4", categoryLabel: "Central Lower" }, row), "section");
  assert.equal(classifyMarketListing({ section: null, categoryLabel: "Longside Lower" }, row), "category");
  // "içinde geçiyor" eşleşmesi yok: başka bir row'un adı
  assert.equal(classifyMarketListing({ section: null, categoryLabel: "Central Longside Lower" }, row), null);
});

test("§4 Karar 5: Ticombo market listing'i Ticombo ya da TixStock adıyla eşleşir", () => {
  const row = { sectionCodes: [], categoryAliases: ["Lower Tier", "Lower Ring"] };
  assert.equal(classifyMarketListing({ section: "", categoryLabel: "Lower Ring" }, row), "category");
  assert.equal(classifyMarketListing({ section: "", categoryLabel: "Lower Tier" }, row), "category");
});

test("inCategory adaptörde belirlendiyse (sunucu tarafı category filtresi) category adına bakılmaz", () => {
  const row = { sectionCodes: [], categoryAliases: ["Golden Circle"] };
  assert.equal(classifyMarketListing({ section: "Golden Circle", categoryLabel: "GC", inCategory: true }, row), "category");
  assert.equal(classifyMarketListing({ section: "", categoryLabel: "Golden Circle", inCategory: false }, row), null);
});
