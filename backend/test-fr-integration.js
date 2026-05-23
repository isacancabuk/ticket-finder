import "dotenv/config";
import prisma from "./src/prisma.js";
import { runQuery } from "./src/services/runQuery.js";
import { parseTicketmasterUrl } from "./src/utils/parseTicketmasterUrl.js";

async function runIntegrationTest() {
  console.log("=== STARTING TICKETMASTER FR INTEGRATION TEST ===");

  const testUrl = "https://www.ticketmaster.fr/fr/manifestation/tayc-billet/idmanif/659191";
  
  // 1. Test URL parsing
  console.log("\n1. Testing URL parsing...");
  try {
    const parsed = parseTicketmasterUrl(testUrl);
    console.log("✔ URL successfully parsed:", parsed);
    if (parsed.domain !== "FR" || parsed.eventId !== "659191") {
      throw new Error("Parsed domain or eventId is incorrect");
    }
  } catch (err) {
    console.error("❌ URL parsing failed:", err.message);
    process.exit(1);
  }

  // 2. Create a temporary query in the database
  console.log("\n2. Creating temporary query in database...");
  let tempQuery = null;
  try {
    tempQuery = await prisma.query.create({
      data: {
        domain: "FR",
        site: "TICKETMASTER",
        eventId: "659191",
        eventSlug: "tayc-billet",
        eventName: "Tayc Billet",
        eventUrl: testUrl,
        section: "T7", // Let's search inside Tribune block T7 where we found seats
        minSeats: 3,   // Consecutive 3 seats
        maxPrice: 9000, // 90.00 EUR (represented in cents)
        orderNo: "FR-TEST-001",
        status: "FINDING",
      },
    });
    console.log(`✔ Query created successfully in DB. ID: ${tempQuery.id}`);
  } catch (err) {
    console.error("❌ Failed to create query in DB:", err.message);
    process.exit(1);
  }

  // 3. Trigger the runQuery service
  console.log("\n3. Triggering runQuery execution...");
  try {
    const result = await runQuery(tempQuery.id);
    console.log("✔ runQuery execution finished!");
    console.log("   Status:", result.status);
    console.log("   Is Available:", result.isAvailable);
    console.log("   Found Price (cents):", result.foundPrice);
    console.log("   Found Section:", result.foundSection);
    
    // Check if checks/logs were successfully persisted
    const logs = await prisma.checkResult.findMany({
      where: { queryId: tempQuery.id },
    });
    console.log(`✔ CheckResults logs persisted: ${logs.length} entries`);
  } catch (err) {
    console.error("❌ runQuery execution failed:", err.message);
  } finally {
    // 4. Cleanup
    if (tempQuery) {
      console.log("\n4. Cleaning up temporary query...");
      try {
        await prisma.query.delete({ where: { id: tempQuery.id } });
        console.log("✔ Temporary query deleted, DB is clean!");
      } catch (delErr) {
        console.error("❌ Cleanup failed:", delErr.message);
      }
    }
  }

  console.log("\n=== TICKETMASTER FR INTEGRATION TEST COMPLETE ===");
  process.exit(0);
}

runIntegrationTest();
