import fs from "fs";

const data = JSON.parse(fs.readFileSync("/Users/isacancabuk/ticketmasteruk/web.md", "utf8"));

console.log("Searching for occurrence of '24' or 24 outside of seats array...");
data.forEach((sub, idx) => {
  if (idx === 3) return; // skip seats
  const str = JSON.stringify(sub);
  if (str.includes('"24"') || str.includes(':24') || str.includes(',24')) {
    console.log(`Found '24' in subarray ${idx}!`);
    console.log(str.slice(0, 1000));
  }
});

console.log("\nSearching for occurrence of '96' or 96 outside of seats array...");
data.forEach((sub, idx) => {
  if (idx === 3) return; // skip seats
  const str = JSON.stringify(sub);
  if (str.includes('"96"') || str.includes(':96') || str.includes(',96')) {
    console.log(`Found '96' in subarray ${idx}!`);
    console.log(str.slice(0, 1000));
  }
});
