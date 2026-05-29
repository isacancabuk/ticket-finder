import fs from "fs";

async function main() {
  const fileContent = fs.readFileSync("/Users/isacancabuk/ticketmasteruk/maphandler.md", "utf8");
  const data = JSON.parse(fileContent.split("\n")[0]);

  // Search for occurrence of "TA" in all objects/properties of data
  function search(obj, path = "") {
    if (obj === "TA") {
      console.log(`Found "TA" at path: ${path}`);
    }
    if (typeof obj === "object" && obj !== null) {
      for (const key of Object.keys(obj)) {
        search(obj[key], path ? `${path}.${key}` : key);
      }
    }
  }

  console.log("Searching for 'TA' in JSON data structure...");
  search(data);

  // Let's do the same for "RA"
  console.log("\nSearching for 'RA' in JSON data structure...");
  search(data, "");
}

main().catch(console.error);
