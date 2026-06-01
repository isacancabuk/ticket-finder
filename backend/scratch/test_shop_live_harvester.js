// E2E Verification Test: Shop IT live API call using harvested headless cookies + User-Agent

import axios from "axios";
import { getITShopCredentials } from "../src/utils/itShopCookieProvider.js";

function getHeaders(cookie, userAgent) {
  return {
    "User-Agent": userAgent,
    Accept: "application/json, text/plain, */*",
    "Content-Type": "application/json",
    Referer: "https://shop.ticketmaster.it/",
    Origin: "https://shop.ticketmaster.it",
    Cookie: cookie,
  };
}

async function main() {
  console.log("==================================================");
  console.log("Starting Live Shop IT Harvester E2E Verification...");
  console.log("==================================================\n");

  try {
    // 1. Get fresh credentials (cookies + synchronized user-agent)
    const creds = await getITShopCredentials(true);
    const headers = getHeaders(creds.cookieString, creds.userAgent);

    // 2. Perform a Phase 1 LOAD command on mapHandler.json
    const idProduct = 14543;
    console.log(`\n[Test] Sending Phase 1 LOAD command for product ${idProduct}...`);
    const loadPayload = {
      idProduct: idProduct,
      cdCommand: "LOAD",
      cdApplication: "PARTNER2",
      cdLanguage: "it",
    };

    const res = await axios.post("https://shop.ticketmaster.it/mapHandler.json", loadPayload, { headers, timeout: 15000 });
    const data = res.data;

    console.log("\n[Test] Response Status:", res.status);
    console.log("[Test] cdResponseCode:", data.cdResponseCode);

    if (data.cdResponseCode === "OK") {
      console.log("\n==================================================");
      console.log("🎉 SUCCESS! Live Shop IT E2E Harvester Test PASSED!");
      console.log(`⏱️ Performance ID: ${data.performanceInfo?.idPerformance}`);
      console.log(`🏷️ Event Name: ${data.performanceInfo?.nmProduct}`);
      console.log(`🎟️ Available sections count: ${data.venueSchemaViewList?.length || 0}`);
      console.log("==================================================\n");
      process.exit(0);
    } else {
      console.error("\n==================================================");
      console.error("❌ E2E TEST FAILED!");
      console.error("Response data details:", data);
      console.error("==================================================\n");
      process.exit(1);
    }

  } catch (err) {
    console.error("\n==================================================");
    console.error("❌ E2E TEST FAILED!");
    console.error(`💥 Error: ${err.message}`);
    if (err.response) {
      console.error("HTTP Status:", err.response.status);
      console.error("Headers:", err.response.headers);
      console.error("Body:", err.response.data);
    }
    console.error("==================================================\n");
    process.exit(1);
  }
}

main();
