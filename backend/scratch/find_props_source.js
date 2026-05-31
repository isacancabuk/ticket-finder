import fs from "fs";

const js = fs.readFileSync("scratch/bundle.js", "utf8");

// Search for publishId
let idx = js.indexOf("publishId");
let count = 0;
while (idx !== -1) {
  console.log(`\n=================== MATCH ${count++} at index ${idx} ===================`);
  console.log(js.slice(idx - 150, idx + 250));
  idx = js.indexOf("publishId", idx + 1);
}
