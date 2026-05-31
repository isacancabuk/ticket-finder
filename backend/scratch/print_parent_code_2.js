import fs from "fs";

const js = fs.readFileSync("scratch/bundle.js", "utf8");

const idx = 196994;
const sub = js.slice(idx - 3000, idx + 100);
fs.writeFileSync("scratch/parent_code_2.js", sub);
console.log("Wrote code to scratch/parent_code_2.js");
