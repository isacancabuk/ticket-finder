import "dotenv/config";
import prisma from "../src/prisma.js";

async function main() {
  console.log("Fetching all queries from database...");
  const queries = await prisma.query.findMany({
    select: {
      id: true,
      domain: true,
      eventName: true,
      section: true,
      orderNo: true,
    }
  });

  console.log(`Found ${queries.length} queries total.`);
  console.log("\nQueries with non-null sections:");
  for (const q of queries) {
    if (q.section) {
      console.log(`- ID: ${q.id} | Domain: ${q.domain} | OrderNo: ${q.orderNo} | Section: "${q.section}" | Event: ${q.eventName}`);
    }
  }
}

main().catch(console.error).finally(() => prisma.$disconnect());
