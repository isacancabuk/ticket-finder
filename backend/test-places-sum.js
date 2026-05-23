import fs from "fs";

const data = JSON.parse(fs.readFileSync("/Users/isacancabuk/ticketmasteruk/web.md", "utf8"));
const seats = data[3] || [];

const counts = {};
seats.forEach(s => {
  const isAvailable = s[9] === "1";
  if (isAvailable) {
    const catId = s[10];
    counts[catId] = (counts[catId] || 0) + 1;
  }
});

console.log("=== Available seats counts by Column 10 ID ===");
Object.keys(counts).sort((a, b) => counts[b] - counts[a]).forEach(catId => {
  console.log(`Category ID ${catId}: ${counts[catId]} available seats`);
});

console.log("\n=== Seance Pricing Grid Categories (nbPlaces) ===");
console.log("CARRE OR (CO): 181 places");
console.log("CATEGORIE 1 (01): 162 places");
console.log("CATEGORIE 2 (02): 218 places");
console.log("DEBOUT (DE): 395 places");
console.log("CATEGORIE 3 (03): 2 places");
