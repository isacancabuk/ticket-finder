import fs from "fs";

const js = fs.readFileSync("scratch/bundle.js", "utf8");

// Search for all occurrences of eventDetail in bundle.js
const regex = /eventDetail/gi;
const count = (js.match(regex) || []).length;
console.log(`Matched "eventDetail" ${count} times in bundle.js.`);

let idx = js.toLowerCase().indexOf("eventdetail");
while (idx !== -1) {
  console.log(`\nMatch at ${idx}:`);
  console.log(js.slice(idx - 150, idx + 250));
  idx = js.toLowerCase().indexOf("eventdetail", idx + 1);
}
