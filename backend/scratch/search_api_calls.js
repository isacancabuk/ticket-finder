import fs from "fs";

const js = fs.readFileSync("scratch/bundle.js", "utf8");

// Search for es.
const regex = /es\.[a-zA-Z0-9_$]+(?:\.[a-zA-Z0-9_$]+)*/g;
const matches = new Set();
let match;
while ((match = regex.exec(js)) !== null) {
  matches.add(match[0]);
}

console.log("Found es. usages:");
for (const m of matches) {
  if (m.includes("event") || m.includes("sale") || m.includes("detail") || m.includes("get") || m.includes("post")) {
    console.log("  ", m);
  }
}
