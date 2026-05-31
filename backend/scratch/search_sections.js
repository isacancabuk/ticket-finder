import fs from "fs";

const html = fs.readFileSync("scratch/elodie.html", "utf8");

// Common Italian venue sections/zones
const keywords = ["Platea", "Tribuna", "Gradinata", "Anello", "Settore", "Gold", "Stante", "Unipol", "Arena"];

console.log("Searching for keywords in HTML...");
for (const kw of keywords) {
  const count = (html.match(new RegExp(kw, "gi")) || []).length;
  console.log(`Keyword "${kw}": matched ${count} times`);
  if (count > 0) {
    const idx = html.toLowerCase().indexOf(kw.toLowerCase());
    console.log(`  Context around first match:`, html.slice(idx - 100, idx + 150));
  }
}
