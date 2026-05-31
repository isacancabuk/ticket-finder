import fs from "fs";

const js = fs.readFileSync("scratch/bundle.js", "utf8");

const idx = 215339;
const sub = js.slice(idx - 6000, idx);

console.log("Searching backwards for R state setters or declarations...");
const regexes = [
  /\[R,\s*[a-zA-Z0-9_$]+\]\s*=/g,
  /\bR\s*=\s*/g,
  /eventDetail\s*:\s*[a-zA-Z0-9_$]+/g
];

for (const r of regexes) {
  let match;
  let count = 0;
  while ((match = r.exec(sub)) !== null) {
    console.log(`Match ${count++} of ${r} at ${match.index}:`);
    console.log(sub.slice(match.index - 50, match.index + 150));
    if (count > 5) break;
  }
}
