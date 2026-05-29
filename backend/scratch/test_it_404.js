import "dotenv/config";
import { fetchIT } from "../src/fetchers/fetch-it.js";

async function main() {
  const eventId = "fhypypo0vh9s";
  console.log(`Running fetchIT for 404 test with eventId: ${eventId}`);
  const result = await fetchIT({
    eventId,
    section: null,
    minSeats: 1,
  });

  console.log("\nResult:");
  console.log(JSON.stringify(result, null, 2));
}

main().catch(console.error);
