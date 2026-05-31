import fs from "fs";

const js = fs.readFileSync("scratch/bundle.js", "utf8");

const idx = 96924;
const sub = js.slice(idx - 6000, idx + 100);
fs.writeFileSync("scratch/parent_code.js", sub);
console.log("Wrote code to scratch/parent_code.js");
