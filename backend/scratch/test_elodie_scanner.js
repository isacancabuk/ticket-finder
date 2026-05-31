import "dotenv/config";
import { fetchIT } from "../src/fetchers/fetch-it.js";
import { fetchITManifestSections } from "../src/manifests/fetchITManifestSections.js";

async function main() {
  const eventId = "99y94jbok7iu";
  console.log("==================================================");
  console.log(`Starting updated test for TM IT - Event ID: ${eventId}`);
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
    console.log(`Found Price: ${scanResult.foundPrice ? scanResult.foundPrice / 100 + " €" : "N/A"}`);
    console.log(`Price Exceeded: ${scanResult.priceExceeded}`);
    console.log(`Latency: ${scanResult.latencyMs} ms`);
  } else {
    console.error("❌ Scanner execution failed!");
    console.error(`Error: ${scanResult.errorMessage}`);
  }
}

main().catch(console.error);
