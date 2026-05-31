// Unit Test: evaluateAvailability Hybrid Splitting Rule

import { evaluateAvailability } from "../src/services/evaluateAvailability.js";

// Mock payloads for testing section matching
const mockOffersMap = {
  "offer-1": { id: "offer-1", price: { total: 10000 } }
};

const mockData = {
  groups: [
    {
      places: {
        "BLOCK-1 ANELLO EST D": { "row-1": [1, 2] },
        "BLOCK-402": { "row-1": [1, 2] },
        "BLOCK-403": { "row-1": [1, 2] }
      },
      offerIds: ["offer-1"]
    }
  ],
  offers: [
    { id: "offer-1", price: { total: 10000 } }
  ]
};

console.log("=== Running evaluateAvailability Hybrid Splitting Tests ===");

let failed = 0;

// Test Case 1: IT domain with spaces inside section names (comma-only split)
// Value "1 ANELLO EST D" should NOT be split into "1", "ANELLO", "EST", "D".
// It should match the block key "BLOCK-1 ANELLO EST D".
const resIT = evaluateAvailability({
  data: mockData,
  offersMap: mockOffersMap,
  priceMap: null,
  section: "1 ANELLO EST D",
  minSeats: 1,
  maxPrice: 15000,
  placesCount: 2,
  domain: "IT"
});

if (resIT.isAvailable && resIT.foundSections.includes("1 ANELLO EST D")) {
  console.log("✅ Test Case 1 Passed (IT domain preserves spaces inside section names)");
} else {
  console.error("❌ Test Case 1 FAILED! (IT domain split section name incorrectly)");
  console.error("   Result:", resIT);
  failed++;
}

// Test Case 2: Non-IT domain (like FR) with space-separated lists
// Value "402 403" should be split into "402" and "403" and match both blocks.
const resFR = evaluateAvailability({
  data: mockData,
  offersMap: mockOffersMap,
  priceMap: null,
  section: "402 403",
  minSeats: 1,
  maxPrice: 15000,
  placesCount: 4,
  domain: "FR"
});

if (resFR.isAvailable && resFR.foundSections.includes("402") && resFR.foundSections.includes("403")) {
  console.log("✅ Test Case 2 Passed (FR domain correctly splits section list using spaces)");
} else {
  console.error("❌ Test Case 2 FAILED! (FR domain failed to split space-separated sections list)");
  console.error("   Result:", resFR);
  failed++;
}

// Test Case 3: Mixed commas and spaces on non-IT domains
const resDE = evaluateAvailability({
  data: mockData,
  offersMap: mockOffersMap,
  priceMap: null,
  section: "402,  403",
  minSeats: 1,
  maxPrice: 15000,
  placesCount: 4,
  domain: "DE"
});

if (resDE.isAvailable && resDE.foundSections.includes("402") && resDE.foundSections.includes("403")) {
  console.log("✅ Test Case 3 Passed (DE domain correctly splits mixed commas and spaces)");
} else {
  console.error("❌ Test Case 3 FAILED! (DE domain failed to split mixed commas and spaces)");
  console.error("   Result:", resDE);
  failed++;
}

console.log("\n=======================================================");
if (failed === 0) {
  console.log("🎉 ALL HYBRID SPLITTING TESTS PASSED SUCCESSFULLY!");
  process.exit(0);
} else {
  console.error(`💀 ${failed} HYBRID SPLITTING TESTS FAILED.`);
  process.exit(1);
}
