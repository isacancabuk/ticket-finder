import fs from "fs";

const html = fs.readFileSync("scratch/elodie.html", "utf8");

// Case-insensitive search for token, publishId, eventScheduleId
const searchTerms = ["token", "publishid", "eventscheduleid", "channel"];

console.log("Searching case-insensitively in HTML...");
for (const term of searchTerms) {
  const regex = new RegExp(term, "gi");
  const count = (html.match(regex) || []).length;
  console.log(`Term "${term}": matched ${count} times`);
  
  if (count > 0) {
    let idx = html.toLowerCase().indexOf(term.toLowerCase());
    console.log(`  Context around first match:`, html.slice(idx - 100, idx + 150));
  }
}
