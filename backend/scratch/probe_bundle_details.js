import fs from "fs";

const js = fs.readFileSync("scratch/bundle.js", "utf8");

// Let's find all occurrences of biglietti-web and print about 300 characters around each of them
let idx = js.indexOf("biglietti-web");
let count = 0;
while (idx !== -1) {
  console.log(`\n=================== MATCH ${count++} at index ${idx} ===================`);
  console.log(js.slice(idx - 150, idx + 250));
  idx = js.indexOf("biglietti-web", idx + 1);
}
