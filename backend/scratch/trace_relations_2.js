import fs from "fs";

async function main() {
  const fileContent = fs.readFileSync("/Users/isacancabuk/ticketmasteruk/maphandler.md", "utf8");
  const data = JSON.parse(fileContent.split("\n")[0]);

  console.log("Keys in a sectionShapeList item:", Object.keys(data.sectionShapeList[0]));
  console.log("Sample sectionShapeList items:");
  console.log(JSON.stringify(data.sectionShapeList.slice(0, 5), null, 2));

  console.log("\nKeys in a sectionInfoList item:", Object.keys(data.sectionInfoList[0]));
  console.log("Sample sectionInfoList items:");
  console.log(JSON.stringify(data.sectionInfoList.slice(0, 5), null, 2));

  // Let's search if there's any other property that maps cdSection to cdPriceSection
  console.log("\nSearching for any mapping fields...");
  let foundMapping = false;
  for (const item of data.sectionShapeList) {
    if (item.cdPriceSection) {
      console.log("Found cdPriceSection in sectionShapeList item:", item);
      foundMapping = true;
      break;
    }
  }

  for (const item of data.sectionInfoList) {
    if (item.cdPriceSection) {
      console.log("Found cdPriceSection in sectionInfoList item:", item);
      foundMapping = true;
      break;
    }
  }

  // Let's check the svgData in inkscape SVG file.
  // Often the SVG paths contain class or id like "cdSection_151" or have style attributes that define color,
  // or the color of the SVG path elements corresponds to the color in priceSectionList!
  console.log("\nSearching SVG data references in JSON...");
  const svgText = data.performanceInfo.svgData;
  console.log("SVG Text length:", svgText.length);
  // Let's print the first 2000 chars of SVG
  console.log("First 1000 chars of SVG:\n", svgText.slice(0, 1000));
}

main().catch(console.error);
