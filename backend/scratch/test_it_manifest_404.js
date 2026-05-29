import "dotenv/config";
import { fetchITManifestSections } from "../src/manifests/fetchITManifestSections.js";

async function main() {
  const eventId = "fhypypo0vh9s";
  console.log(`Running fetchITManifestSections for 404 test with eventId: ${eventId}`);
  const result = await fetchITManifestSections({ eventId });

  console.log("\nResult:");
  console.log(JSON.stringify(result, null, 2));
}

main().catch(console.error);
