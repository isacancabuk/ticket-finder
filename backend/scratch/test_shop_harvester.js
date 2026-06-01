// Unit Test: Ticketmaster IT Shop Headless Harvester Verification

import { getFreshITShopCookie } from "../src/utils/itShopCookieProvider.js";

async function runTest() {
  console.log("==================================================");
  console.log("Starting IT Shop Headless Harvester Unit Test...");
  console.log("==================================================\n");

  try {
    // Force a fresh refresh using the headless browser Connect flow
    const start = Date.now();
    const cookie = await getFreshITShopCookie(true);
    const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);

    console.log("\n==================================================");
    console.log("🎉 TEST PASSED SUCCESSFULLY!");
    console.log(`⏱️ Elapsed time: ${elapsedSec}s`);
    console.log(`📋 Cookie String Snippet:\n   "${cookie.substring(0, 150)}..."`);
    console.log("==================================================\n");
    process.exit(0);
  } catch (err) {
    console.error("\n==================================================");
    console.error("❌ TEST FAILED!");
    console.error(`💥 Error: ${err.message}`);
    if (err.stack) console.error(err.stack);
    console.error("==================================================\n");
    process.exit(1);
  }
}

runTest();
