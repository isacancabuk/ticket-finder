import { fetchTicketOneManifestSections } from "../src/manifests/fetchTicketOneManifestSections.js";

const EVENT_URL = "https://www.ticketone.it/event/eros-ramazzotti-una-storia-importante-world-tour-stadio-olimpico-20140535/";

async function main() {
  console.log("=== Fetching TicketOne Manifest Sections ===");
  const result = await fetchTicketOneManifestSections({
    eventId: "20140535",
    eventUrl: EVENT_URL,
  });

  console.log("Success:", result.success);
  if (result.success) {
    console.log(`Found ${result.sections.length} sections.`);
    console.log("First 10 sections preview:");
    console.log(JSON.stringify(result.sections.slice(0, 10), null, 2));
    
    // Verify each section object format
    const malformed = result.sections.filter(s => typeof s !== 'object' || !s.code || !s.name);
    if (malformed.length > 0) {
      console.error("❌ ERROR: Some sections are not objects with {code, name}!", malformed);
    } else {
      console.log("✅ SUCCESS: All sections are correct {code, name} objects!");
    }
  } else {
    console.error("❌ Failed:", result.error);
  }
}

main().catch(console.error);
