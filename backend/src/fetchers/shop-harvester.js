import "dotenv/config";
import { getITShopCredentials } from "../utils/itShopCookieProvider.js";

async function main() {
  console.log(`\n${"═".repeat(70)}`);
  console.log("🎟️  TICKETMASTER IT SHOP Cookie Harvester (Manual Trigger)");
  console.log(`${"═".repeat(70)}\n`);

  try {
    const start = Date.now();
    // Call with forceRefresh = true to bypass cache and launch Chromium
    const creds = await getITShopCredentials(true);
    const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);

    console.log(`\n${"═".repeat(70)}`);
    console.log("✅ MANUAL COOKIE HARVEST COMPLETE!");
    console.log(`${"═".repeat(70)}`);
    console.log(`⏱️  Elapsed time: ${elapsedSec}s`);
    console.log(`🌐  User-Agent  : ${creds.userAgent}`);
    console.log(`📋  Cookie String Snippet:`);
    console.log(`    "${creds.cookieString.substring(0, 150)}..."`);
    console.log(`${"═".repeat(70)}\n`);
    process.exit(0);
  } catch (err) {
    console.error(`\n❌ Error harvesting cookies: ${err.message}`);
    if (err.stack) console.error(err.stack);
    process.exit(1);
  }
}

main();
