import fs from "fs";

async function main() {
  const fileContent = fs.readFileSync("/Users/isacancabuk/ticketmasteruk/maphandler.md", "utf8");
  const data = JSON.parse(fileContent.split("\n")[0]);

  console.log("Keys in a venueSchemaViewList item:", Object.keys(data.venueSchemaViewList[0]));
  console.log("Sample items from venueSchemaViewList:");
  console.log(JSON.stringify(data.venueSchemaViewList.slice(0, 3), null, 2));

  // Let's search if any venueSchemaViewList item has a non-null cdPriceSection or similar
  console.log("\nSearching for mapping fields in venueSchemaViewList...");
  const sample = data.venueSchemaViewList.find(x => x.cdPriceSection || x.cdPriceSectionFiscal || x.idHold);
  if (sample) {
    console.log("Found item with mapping:", sample);
  } else {
    console.log("No items in venueSchemaViewList have cdPriceSection or idHold directly.");
  }

  // Let's print out all top-level keys again and inspect their full first item
  for (const key of Object.keys(data)) {
    if (Array.isArray(data[key]) && data[key].length > 0) {
      console.log(`\n--- First item of key: "${key}" ---`);
      console.log(JSON.stringify(data[key][0], null, 2));
    }
  }
}

main().catch(console.error);
