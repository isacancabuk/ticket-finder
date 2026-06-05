import { fetchITShop } from "../src/fetchers/fetch-it-shop.js";
import "dotenv/config";

async function testWeeknd() {
  console.log("=== STARTING THE WEEKND (14543) E2E SCAN TEST ===");
  const weekndUrl = "https://shop.ticketmaster.it/partner-02/biglietti/the-weeknd-after-hours-til-dawn-tour-25-luglio-2026-stadio-san-siro-milano-14543.html";
  
  try {
    const res = await fetchITShop({
      eventId: "14543",
      section: "161",
      minSeats: 1,
      eventUrl: weekndUrl
    });
    console.log("\nWeeknd Result:", JSON.stringify(res, null, 2));
  } catch (err) {
    console.error("Weeknd Test failed:", err.message);
  }
}

testWeeknd();
