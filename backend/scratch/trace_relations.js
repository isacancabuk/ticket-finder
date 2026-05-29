import fs from "fs";

async function main() {
  const fileContent = fs.readFileSync("/Users/isacancabuk/ticketmasteruk/maphandler.md", "utf8");
  const data = JSON.parse(fileContent.split("\n")[0]);

  // Let's print unique colors from priceSectionList
  const priceColors = {};
  data.priceSectionList.forEach(ps => {
    priceColors[ps.cdColor] = ps.cdPriceSection + " (" + ps.nmPriceSection + ")";
  });
  console.log("Price section colors:", priceColors);

  // Let's print some items from venueSchemaViewList with their cdColor
  console.log("\nSome venueSchemaViewList items with their cdColor and matching priceSection:");
  data.venueSchemaViewList.slice(0, 10).forEach(vsv => {
    const match = priceColors[vsv.cdColor] || "No Match";
    console.log(`Section: ${vsv.cdSection} | Name: ${vsv.nmVenueSchemaView} | Color: ${vsv.cdColor} | PriceSection Match: ${match}`);
  });

  // Let's check if we have any active/available sections (qtAvail > 0)
  console.log("\nChecking sections with qtAvail > 0:");
  const availMap = {};
  data.venueSchemaViewAvailabilityInfoList.forEach(av => {
    if (av.qtAvail > 0) {
      availMap[av.idVenueSchemaView] = av.qtAvail;
    }
  });

  const availCount = Object.keys(availMap).length;
  console.log(`Found ${availCount} sections with qtAvail > 0.`);
  
  // Let's join available sections with venueSchemaViewList
  data.venueSchemaViewList.forEach(vsv => {
    if (availMap[vsv.idVenueSchemaView]) {
      const match = priceColors[vsv.cdColor] || "No Match";
      console.log(`Available Section: ${vsv.cdSection} | Name: ${vsv.nmVenueSchemaView} | Avail Qty: ${availMap[vsv.idVenueSchemaView]} | PriceSection Match: ${match}`);
    }
  });
}

main().catch(console.error);
