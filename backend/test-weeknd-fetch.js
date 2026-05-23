import "dotenv/config";
import { fetchFR } from "./src/fetchers/fetch-fr.js";

async function testWeeknd() {
  console.log("=== RUNNING LIVE fetchFR TEST FOR THE WEEKND (634674) ===");
  
  // Let's do a general search first
  console.log("--- TEST 1: General search (no section filter) ---");
  const result1 = await fetchFR({
    eventId: "634674",
    minSeats: 1
  });
  
  console.log("Result 1:", JSON.stringify(result1, null, 2));

  // Let's filter by block E21 (since the plan details showed E21 seats)
  console.log("\n--- TEST 2: Filter by Tribune 'E21' ---");
  const result2 = await fetchFR({
    eventId: "634674",
    section: "E21",
    minSeats: 1
  });
  
  console.log("Result 2:", JSON.stringify(result2, null, 2));

  process.exit(0);
}

testWeeknd().catch(err => {
  console.error("Test failed:", err);
  process.exit(1);
});
