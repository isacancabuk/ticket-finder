import fs from "fs";

async function main() {
  const fileContent = fs.readFileSync("/Users/isacancabuk/ticketmasteruk/maphandler.md", "utf8");
  const data = JSON.parse(fileContent.split("\n")[0]);

  const priceColors = {};
  data.priceSectionList.forEach(ps => {
    priceColors[ps.cdColor] = ps.cdPriceSection + " (" + ps.nmPriceSection + ")";
  });

  let matchedCount = 0;
  data.venueSchemaViewList.forEach(vsv => {
    const match = priceColors[vsv.cdColor];
    if (match) {
      matchedCount++;
      console.log(`Section: ${vsv.cdSection} | Name: ${vsv.nmVenueSchemaView} | Color: ${vsv.cdColor} | PriceSection: ${match}`);
    }
  });

  console.log(`\nMatched ${matchedCount} out of ${data.venueSchemaViewList.length} sections in venueSchemaViewList.`);
}

main().catch(console.error);
