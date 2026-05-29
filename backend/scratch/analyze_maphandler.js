import fs from "fs";

async function main() {
  const fileContent = fs.readFileSync("/Users/isacancabuk/ticketmasteruk/maphandler.md", "utf8");
  // The first line should be the JSON
  const firstLine = fileContent.split("\n")[0];
  
  // Try to parse the JSON
  try {
    const data = JSON.parse(firstLine);
    console.log("cdResponseCode:", data.cdResponseCode);
    console.log("Top-level keys in data:", Object.keys(data));
    if (data.performanceInfo) {
      console.log("\nKeys in performanceInfo:", Object.keys(data.performanceInfo));
      console.log("performanceInfo values (excluding svgData):");
      const copy = { ...data.performanceInfo };
      delete copy.svgData;
      console.log(JSON.stringify(copy, null, 2));
    }

    // Let's see if there are other keys in data
    for (const key of Object.keys(data)) {
      if (key !== "performanceInfo" && key !== "cdResponseCode") {
        console.log(`\nKey "${key}" type:`, typeof data[key]);
        if (Array.isArray(data[key])) {
          console.log(`Array length:`, data[key].length);
          console.log(`Sample item:`, JSON.stringify(data[key].slice(0, 3), null, 2));
        } else if (typeof data[key] === "object" && data[key] !== null) {
          console.log(`Object keys:`, Object.keys(data[key]));
          console.log(`Snippet:`, JSON.stringify(data[key]).slice(0, 500));
        } else {
          console.log(`Value:`, data[key]);
        }
      }
    }

  } catch (err) {
    console.error("JSON parse failed:", err.message);
  }
}

main().catch(console.error);
