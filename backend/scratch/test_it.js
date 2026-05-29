import "dotenv/config";
import { fetchIT } from "../src/fetchers/fetch-it.js";
import { fetchITManifestSections } from "../src/manifests/fetchITManifestSections.js";

async function main() {
  const eventId = "iteoqn34abh2";
  console.log("==================================================");
  console.log(`Starting test for TM IT - Event ID: ${eventId}`);
  console.log("==================================================");

  // 1. Test Manifest helper
  console.log("\n[1/2] Fetching manifest sections...");
  const manifestResult = await fetchITManifestSections({ eventId });
  if (manifestResult.success) {
    console.log(`✅ Success! Found ${manifestResult.sections.length} sections.`);
    console.log("Top 10 sections sorted semantically:", manifestResult.sections.slice(0, 10));
  } else {
    console.error("❌ Manifest fetching failed:", manifestResult.error);
  }

  // Delay to satisfy the 3-second request throttling policy
  console.log("\nWaiting 3 seconds before running scanner to prevent rate limits...");
  await new Promise((r) => setTimeout(r, 3000));

  // 2. Test FetchIT scanner with broad availability (section = null)
  console.log("\n[2/2] Running fetchIT scanner (broad availability)...");
  const scanResult = await fetchIT({
    eventId,
    section: null,
    minSeats: 1,
  });

  if (scanResult.success) {
    console.log("✅ Scanner executed successfully!");
    console.log(`Event Name: ${scanResult.eventName}`);
    console.log(`Total placesCount (available seats): ${scanResult.placesCount}`);
    console.log(`Is Available: ${scanResult.isAvailable}`);
    console.log(`Found Price: ${scanResult.foundPrice / 100} €`);
    console.log(`Price Exceeded: ${scanResult.priceExceeded}`);
    console.log(`Latency: ${scanResult.latencyMs} ms`);
  } else {
    console.error("❌ Scanner execution failed!");
    console.error(`Error: ${scanResult.errorMessage}`);
  }

  // Delay to satisfy the 3-second request throttling policy
  console.log("\nWaiting 3 seconds before running price limit test...");
  await new Promise((r) => setTimeout(r, 3000));

  // 3. Test FetchIT scanner with price limit (maxPrice = 100.00 EUR / 10000 cents)
  console.log("\n[3/3] Running fetchIT scanner with maxPrice = 100.00 EUR (should trigger priceExceeded)...");
  const scanResult2 = await fetchIT({
    eventId,
    section: null,
    minSeats: 1,
    maxPrice: 10000,
  });

  if (scanResult2.success) {
    console.log("✅ Price limit scanner executed successfully!");
    console.log(`Is Available: ${scanResult2.isAvailable} (Expected: false)`);
    console.log(`Found Price: ${scanResult2.foundPrice / 100} €`);
    console.log(`Price Exceeded: ${scanResult2.priceExceeded} (Expected: true)`);
  } else {
    console.error("❌ Price limit scanner execution failed!");
    console.error(`Error: ${scanResult2.errorMessage}`);
  }

  // Delay to satisfy the 3-second request throttling policy
  console.log("\nWaiting 3 seconds before running consecutive seats test...");
  await new Promise((r) => setTimeout(r, 3000));

  // 4. Test FetchIT scanner with minSeats = 2, section = "B16 B7 B15"
  console.log("\n[4/4] Running fetchIT scanner with minSeats = 2, space-separated sections = 'B16 B7 B15'...");
  const scanResult3 = await fetchIT({
    eventId,
    section: "B16 B7 B15",
    minSeats: 2,
  });

  if (scanResult3.success) {
    console.log("✅ Consecutive seats scanner executed successfully!");
    console.log(`Is Available: ${scanResult3.isAvailable}`);
    console.log(`Found Price: ${scanResult3.foundPrice / 100} €`);
    console.log(`Found Section: ${scanResult3.foundSection}`);
  } else {
    console.error("❌ Consecutive seats scanner execution failed!");
    console.error(`Error: ${scanResult3.errorMessage}`);
  }
}

main().catch(console.error);
