import { fetchTicketOne } from "../src/fetchers/fetch-ticketone.js";

const EVENT_URL = "https://www.ticketone.it/event/eros-ramazzotti-una-storia-importante-world-tour-stadio-olimpico-20140535/";

async function main() {
  console.log("=== Test 1: 49AD, minSeats=2 (should be NO MATCH - scattered single seats) ===\n");
  const r1 = await fetchTicketOne({
    eventId: "20140535",
    section: "49AD",
    minSeats: 2,
    maxPrice: 3000, // 30€ limit
    eventUrl: EVENT_URL,
  });
  console.log("Result:", JSON.stringify(r1, null, 2));
  console.log(
    r1.isAvailable === false && r1.priceExceeded === false
      ? "✅ PASS: No false priceExceeded for scattered singles/unmet minSeats"
      : "❌ FAIL: Should NOT be priceExceeded when minSeats not met"
  );

  console.log("\n\n=== Test 2: 47AS,48AS, minSeats=2 (should FIND tickets) ===\n");
  const r2 = await fetchTicketOne({
    eventId: "20140535",
    section: "47AS,48AS",
    minSeats: 2,
    maxPrice: 3000,
    eventUrl: EVENT_URL,
  });
  console.log("Result:", JSON.stringify(r2, null, 2));

  console.log("\n\n=== Test 3: Compare placesCount between queries (should be SAME for same event) ===");
  console.log(`Test 1 placesCount: ${r1.placesCount}`);
  console.log(`Test 2 placesCount: ${r2.placesCount}`);
  console.log(
    r1.placesCount === r2.placesCount
      ? "✅ PASS: Same event → same total placesCount"
      : "❌ FAIL: placesCount differs between section-filtered queries for same event"
  );
}

main().catch(console.error);
