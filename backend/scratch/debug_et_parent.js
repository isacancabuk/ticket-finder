import fs from "fs";

const js = fs.readFileSync("scratch/bundle.js", "utf8");

const targets = [
  "configId:null==",
  "configId:",
  "publishId:",
  "token:"
];

for (const t of targets) {
  const idx = js.indexOf(t);
  console.log(`Target "${t}": index = ${idx}`);
  if (idx !== -1) {
    console.log(`  Context:`, js.slice(idx - 100, idx + 100));
  }
}
