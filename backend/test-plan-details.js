import fs from "fs";

const data = JSON.parse(fs.readFileSync("/Users/isacancabuk/ticketmasteruk/web.md", "utf8"));

console.log("=== Sub-array 0 ===");
console.log(JSON.stringify(data[0], null, 2));

console.log("\n=== Sub-array 1 ===");
console.log(JSON.stringify(data[1], null, 2));

console.log("\n=== Sub-array 4 ===");
console.log(JSON.stringify(data[4], null, 2));

console.log("\n=== Sub-array 5 ===");
console.log(JSON.stringify(data[5], null, 2));
