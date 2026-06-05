import { fetchITManifestSections } from "../src/manifests/fetchITManifestSections.js";
import { fetchITShop } from "../src/fetchers/fetch-it-shop.js";

// Make sure environment variables are loaded
import "dotenv/config";

async function runTests() {
  console.log("=== STARTING TICKETMASTER IT NON-MAP HTML EXTRACTION TESTS ===");

  const maroonUrl = "https://shop.ticketmaster.it/tickets/maroon-5-i-days-milano-coca-cola-2026-25-june-2026-ippodromo-snai-san-siro-milano-15431.html";
  const erosUrl = "https://shop.ticketmaster.it/tickets/eros-ramazzotti-una-storia-importante-world-tour-16-june-2026-stadio-olimpico-di-roma-roma-13336.html";

  // Test 1: Maroon 5 - Fetch Manifest Sections
  console.log("\n--- TEST 1: Fetching Manifest Sections for Maroon 5 ---");
  try {
    const manifestRes = await fetchITManifestSections({
      eventId: "15431",
      eventUrl: maroonUrl
    });
    console.log("Manifest Response success:", manifestRes.success);
    if (manifestRes.success) {
      console.log("Extracted Sections/Categories:");
      console.log(JSON.stringify(manifestRes.sections, null, 2));
    } else {
      console.error("Manifest extraction failed:", manifestRes.error);
    }
  } catch (err) {
    console.error("Test 1 error:", err.message);
  }

  // Test 2: Maroon 5 - Fetch Availability for specific category within budget (Posto Unico @ 80.50 EUR, budget 100 EUR)
  console.log("\n--- TEST 2: Fetching specific available category within budget (Posto Unico) ---");
  try {
    const shopRes = await fetchITShop({
      eventId: "15431",
      section: "Posto Unico",
      minSeats: 2,
      maxPrice: 10000, // 100 EUR in cents
      eventUrl: maroonUrl
    });
    console.log("Shop Response:", JSON.stringify(shopRes, null, 2));
  } catch (err) {
    console.error("Test 2 error:", err.message);
  }

  // Test 3: Maroon 5 - Fetch specific category exceeding budget (Posto Unico @ 80.50 EUR, budget 50 EUR)
  console.log("\n--- TEST 3: Fetching specific available category exceeding budget (Posto Unico, budget 50 EUR) ---");
  try {
    const shopRes = await fetchITShop({
      eventId: "15431",
      section: "Posto Unico",
      minSeats: 2,
      maxPrice: 5000, // 50 EUR in cents
      eventUrl: maroonUrl
    });
    console.log("Shop Response (Should show priceExceeded: true):", JSON.stringify(shopRes, null, 2));
  } catch (err) {
    console.error("Test 3 error:", err.message);
  }

  // Test 4: Eros Ramazzotti - Fetch Availability (Currently all sold out)
  console.log("\n--- TEST 4: Fetching Eros Ramazzotti (Expected SOLD OUT / all unavailable) ---");
  try {
    const shopRes = await fetchITShop({
      eventId: "13336",
      minSeats: 1,
      eventUrl: erosUrl
    });
    console.log("Shop Response (Should show isAvailable: false):", JSON.stringify(shopRes, null, 2));
  } catch (err) {
    console.error("Test 4 error:", err.message);
  }

  console.log("\n=== TESTS COMPLETED ===");
}

runTests().catch(console.error);
