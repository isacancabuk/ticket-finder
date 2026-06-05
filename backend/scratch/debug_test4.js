import { fetchTicketOne } from "../src/fetchers/fetch-ticketone.js";

async function main() {
  const r = await fetchTicketOne({
    eventId: "20140535",
    section: "PLATEA",
    minSeats: 1,
    maxPrice: 5000,
    eventUrl: "https://www.ticketone.it/event/eros-ramazzotti-una-storia-importante-world-tour-stadio-olimpico-20140535/",
  });
  console.log("Test 4 full result:", JSON.stringify(r, null, 2));
}

main().catch(console.error);
