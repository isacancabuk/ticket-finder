import fs from "fs";

const data = JSON.parse(fs.readFileSync("/Users/isacancabuk/ticketmasteruk/web.md", "utf8"));
const seats = data[3] || [];

const columnMaps = {};
for (let colIdx = 0; colIdx < 15; colIdx++) {
  columnMaps[colIdx] = new Set();
}

seats.forEach(s => {
  s.forEach((val, idx) => {
    columnMaps[idx].add(val);
  });
});

console.log("=== Seat Array Column Analysis ===");
for (let colIdx = 0; colIdx < 15; colIdx++) {
  const vals = Array.from(columnMaps[colIdx]);
  console.log(`Column ${colIdx}: count = ${vals.length}, examples = [${vals.slice(0, 10).join(", ")}]`);
}
