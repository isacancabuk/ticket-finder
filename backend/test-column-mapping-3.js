import fs from "fs";

const data = JSON.parse(fs.readFileSync("/Users/isacancabuk/ticketmasteruk/web.md", "utf8"));
const blocks = data[2] || [];
const seats = data[3] || [];

// Group by Block and Row, count Column 10 values
const mapping = {};
seats.forEach(s => {
  const blockIdx = parseInt(s[4], 10);
  const blockName = blocks[blockIdx] ? blocks[blockIdx][1] : "UNKNOWN";
  const rowName = s[6];
  const catId = s[10];
  
  if (!mapping[blockName]) mapping[blockName] = {};
  if (!mapping[blockName][rowName]) mapping[blockName][rowName] = new Set();
  mapping[blockName][rowName].add(catId);
});

console.log("=== Block/Row to Column 10 mapping ===");
for (const blockName of Object.keys(mapping).sort()) {
  console.log(`Block: ${blockName}`);
  for (const rowName of Object.keys(mapping[blockName]).sort()) {
    const ids = Array.from(mapping[blockName][rowName]);
    console.log(`  Row ${rowName}: Column 10 IDs = [${ids.join(", ")}]`);
  }
}
