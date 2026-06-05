// E2E Verification Test: Harvest from HTML-only event page (Eros Ramazzotti) and dump HTML
import { getITShopCredentials } from "../src/utils/itShopCookieProvider.js";
import { fetchITShop } from "../src/fetchers/fetch-it-shop.js";

async function main() {
  console.log("==================================================");
  console.log("Starting HTML category E2E test...");
  console.log("==================================================\n");

  const erosUrl = "https://shop.ticketmaster.it/tickets/eros-ramazzotti-una-storia-importante-world-tour-16-june-2026-stadio-olimpico-di-roma-roma-13336.html";

  try {
    // 1. Harvest credentials directly using the actual HTML event URL!
    console.log("[Test] Calling getITShopCredentials for Eros Ramazzotti HTML URL...");
    const creds = await getITShopCredentials("PARTNER2", erosUrl, true); // Force fresh run
    console.log("\n[Test] Credentials acquired successfully!");
    console.log(`[Test] Cookie length: ${creds.cookieString.length}`);

    // 2. Perform a live HTML fetch call to parse categories
    console.log("\n[Test] Calling fetchITShop with the harvested cookies...");
    const shopRes = await fetchITShop({
      eventId: "13336",
      minSeats: 1,
      eventUrl: erosUrl
    });

    console.log("\n[Test] Shop response received:");
    console.log(JSON.stringify(shopRes, null, 2));

    if (shopRes.success) {
      console.log("\n==================================================");
      console.log("🎉 SUCCESS! HTML event E2E test PASSED!");
      console.log(`🏷️ Event Name: ${shopRes.eventName}`);
      console.log(`📊 Available limit/status resolved successfully!`);
      console.log("==================================================\n");
      process.exit(0);
    } else {
      console.error("\n==================================================");
      console.error("❌ TEST FAILED!");
      console.error("Details:", shopRes);
      console.error("==================================================\n");
      process.exit(1);
    }
  } catch (err) {
    console.error("\n==================================================");
    console.error("❌ TEST FAILED!");
    console.error(`💥 Error: ${err.message}`);
    if (err.stack) console.error(err.stack);
    console.error("==================================================\n");
    process.exit(1);
  }
}

main();
