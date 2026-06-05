import { fetchTicketOne } from "../src/fetchers/fetch-ticketone.js";

const EVENT_URL = "https://www.ticketone.it/event/eros-ramazzotti-una-storia-importante-world-tour-stadio-olimpico-20140535/";

async function main() {
  console.log("=== Test 1: No section filter, no constraints ===\n");
  const r1 = await fetchTicketOne({
    eventId: "20140535",
    section: null,
    minSeats: 1,
    maxPrice: null,
    eventUrl: EVENT_URL,
  });
  console.log("Result:", JSON.stringify(r1, null, 2));
  
  console.log("\n\n=== Test 2: Section filter '20B' ===\n");
  const r2 = await fetchTicketOne({
    eventId: "20140535",
    section: "20B",
    minSeats: 1,
    maxPrice: null,
    eventUrl: EVENT_URL,
  });
  console.log("Result:", JSON.stringify(r2, null, 2));

  console.log("\n\n=== Test 3: Section filter 'CURVA', maxPrice=50€, minSeats=2 ===\n");
  const r3 = await fetchTicketOne({
    eventId: "20140535",
    section: "CURVA",
    minSeats: 2,
    maxPrice: 5000, // 50€ in cents
    eventUrl: EVENT_URL,
  });
  console.log("Result:", JSON.stringify(r3, null, 2));

  console.log("\n\n=== Test 4: Section filter 'PLATEA', maxPrice=50€ (should be priceExceeded) ===\n");
  const r4 = await fetchTicketOne({
    eventId: "20140535",
    section: "PLATEA",
    minSeats: 1,
    maxPrice: 5000, // 50€ in cents — Platea is €89+
    eventUrl: EVENT_URL,
  });
  console.log("Result:", JSON.stringify(r4, null, 2));
}

main().catch(console.error);
