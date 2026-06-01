// E2E Verification Test: Shop IT Scanner Self-Healing Flow

import { fetchITShop } from "../src/fetchers/fetch-it-shop.js";
import { writeFile } from "fs/promises";
import path from "path";

const COOKIE_FILE = path.resolve("shop-it-cookies.json");

async function main() {
  console.log("==================================================");
  console.log("Starting Live Shop IT Self-Healing E2E Test...");
  console.log("==================================================\n");

  try {
    // 1. Poison the persistent cache with expired/garbage cookies to simulate a broken session
    console.log("[Test] Poisoning shop-it-cookies.json with expired cookies to force a refresh...");
    const badData = {
      cookieString: "visid_incap_2352537=GARBAGE_TOKEN; incap_ses_786_2352537=GARBAGE_TOKEN;",
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/999.0.0.0 Safari/537.36",
      _harvestedAt: Date.now() - 10 * 60 * 60 * 1000, // 10 hours ago (force expired)
    };
    await writeFile(COOKIE_FILE, JSON.stringify(badData, null, 2), "utf-8");

    // 2. Execute fetchITShop on a live product
    // The fetcher will initially send the garbage cookie, receive a 412 or 403 Precondition Failed,
    // automatically intercept it, launch the headless browser to harvest fresh cookies, and succeed!
    console.log("\n[Test] Calling fetchITShop (should fail initially, self-heal, and return success)...");
    const result = await fetchITShop({
      eventId: "14543",
      section: "161",
      minSeats: 3,
      maxPrice: 99999, // very large budget
    });

    console.log("\n[Test] Scraper Result Success Status:", result.success);
    console.log("[Test] Is Available:", result.isAvailable);
    console.log("[Test] Event Name:", result.eventName);
    console.log("[Test] Available Seats in Section 161:", result.placesCount);

    if (result.success) {
      console.log("\n==================================================");
      console.log("🎉 SUCCESS! Live Shop IT Self-Healing E2E Test PASSED!");
      console.log(`⏱️ Scraper latency: ${result.latencyMs}ms`);
      console.log("==================================================\n");
      process.exit(0);
    } else {
      console.error("\n==================================================");
      console.error("❌ SELF-HEALING TEST FAILED!");
      console.error("Scraper response details:", result);
      console.error("==================================================\n");
      process.exit(1);
    }

  } catch (err) {
    console.error("\n==================================================");
    console.error("❌ TEST ENCOUNTERED UNEXPECTED ERROR!");
    console.error(`💥 Error: ${err.message}`);
    if (err.stack) console.error(err.stack);
    console.error("==================================================\n");
    process.exit(1);
  }
}

main();
