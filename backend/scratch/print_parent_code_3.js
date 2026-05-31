import fs from "fs";

const js = fs.readFileSync("scratch/bundle.js", "utf8");

const idx = 215339;
const sub = js.slice(idx - 2000, idx + 100);
fs.writeFileSync("scratch/parent_code_3.js", sub);
console.log("Wrote code to scratch/parent_code_3.js");
