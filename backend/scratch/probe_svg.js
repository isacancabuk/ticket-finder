import fs from "fs";

async function main() {
  const fileContent = fs.readFileSync("/Users/isacancabuk/ticketmasteruk/maphandler.md", "utf8");
  const data = JSON.parse(fileContent.split("\n")[0]);

  const svgText = data.performanceInfo.svgData;
  console.log("Searching for path4919 in SVG...");
  const index = svgText.indexOf('id="path4919"');
  if (index !== -1) {
    console.log("Found path4919! Context:");
    console.log(svgText.slice(index - 100, index + 300));
  } else {
    console.log("path4919 NOT found by exact id attribute. Searching for path4919 in whole SVG text...");
    const regex = new RegExp(`[^>]*path4919[^>]*`, "g");
    const matches = svgText.match(regex);
    console.log("Matches:", matches ? matches.slice(0, 5) : "none");
  }

  // Let's also check if there are other keys or files, wait:
  // Is it possible that the color mapping is not needed to just check availability?
  // Wait! In the UI/screenshots, when the user clicks 'Scegli i posti dalla mappa', they can see available sections in blue/color.
  // When they select a section, how is the price retrieved?
  // Let's see: if we want to run a query for a section like "151" (e.g. 1 Anello Arancio 151).
  // 1. We look up "151" in sectionInfoList to confirm it's valid.
  // 2. We find its idVenueSchemaView from venueSchemaViewList (where cdSection = "151" or v.nmVenueSchemaView contains "151").
  // 3. We check venueSchemaViewAvailabilityInfoList for that idVenueSchemaView to see qtAvail!
  //    - If qtAvail > 0, then seats are AVAILABLE!
  //    - If qtAvail === 0, then no seats are available.
  // Wait! That tells us the availability instantly!
  // But how do we know the PRICE of the section?
  // Let's check: if we click/select a section on the map, does the frontend make another request to `/mapHandler.json`?
  // Yes! The payload has:
  // "cdCommand": "LOAD" (this is the initial load).
  // What are the other commands?
  // Maybe when clicking a section, "cdCommand" becomes something else, or we load the seats of that section!
  // Wait, let's look at the payload fields:
  // - cdSection: null (initially)
  // - cdPriceSection: null
  // - isLoadSeats: null
  // - cdCommand: "LOAD"
  // If we want to check the seats in a section, we can make a POST request with:
  // - cdCommand: "LOAD_SEATS" or "LOAD" or "LOAD_SECTION"
  // - cdSection: "151"
  // - isLoadSeats: true
  // Let's check what the response of that would be! It would return the actual list of seats, rows, and prices in that section!
  // But wait! Is there any price info in `productItemInfoList` on the initial LOAD?
  // Yes! `productItemInfoList` has:
  // "nmProductItem": "1° Settore Num Platinum 1 / Full Price", "amPrice": 555.45, "cdPriceSection": "TA".
  // So all possible prices are already listed on the initial LOAD response!
  // We just need to associate the section with its `cdPriceSection` or `idProductItem`.
  // Let's find out if there's a simple relationship. Let's trace if we can find cdPriceSection for available sections!
}

main().catch(console.error);
