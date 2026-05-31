import fs from "fs";

const js = fs.readFileSync("scratch/bundle.js", "utf8");

const idx = 196994;
const sub = js.slice(idx - 6000, idx);

console.log("Searching backwards for D patterns directly...");

// Find any [D or D = in sub
const regexes = [
  /\[D,/g,
  /\bD\s*=\s*/g,
  /\bD\b/g
];

for (const r of regexes) {
  let match;
  let count = 0;
  while ((match = r.exec(sub)) !== null) {
    console.log(`Match ${count++} of ${r} at ${match.index}:`);
    console.log(sub.slice(match.index - 50, match.index + 150));
    if (count > 5) break; // limit output
  }
}
