import fs from "fs";

// Load data files
const webData = JSON.parse(fs.readFileSync("/Users/isacancabuk/ticketmasteruk/web.md", "utf8"));
const priceData = JSON.parse(fs.readFileSync("/Users/isacancabuk/ticketmasteruk/manifest-price.md", "utf8"));

const metadata = webData[0];
const categories = webData[1]; // e.g. [["CO", "#D9C448"], ["02", "#00D700"], ["01", "#E95677"]]
const blocks = webData[2];     // e.g. [["1409", "T1", "T1"], ...]
const seats = webData[3];      // e.g. [["1396", "1185", "0", "0", "0", "303897166", "F", "63", "10103", "1", "24", "345387", "330", "5071", "0"], ...]

console.log(`Number of blocks: ${blocks.length}`);
console.log(`Number of seats: ${seats.length}`);

// Map block index to block definition
console.log("\n--- Block Mappings ---");
blocks.forEach((b, idx) => {
  console.log(`Block index ${idx}: ID=${b[0]}, Label=${b[1]}, Descr=${b[2]}`);
});

// Let's examine a few seats to see how they reference blocks
console.log("\n--- Seat Samples (first 10) ---");
seats.slice(0, 10).forEach((s, idx) => {
  const blockIdx = parseInt(s[4], 10);
  const block = blocks[blockIdx];
  const blockLabel = block ? block[1] : "UNKNOWN";
  console.log(`Seat ${idx}: ID=${s[5]}, BlockIdx=${s[4]} (Label: ${blockLabel}), Row=${s[6]}, SeatNo=${s[7]}, Col10=${s[10]}, Col9=${s[9]}`);
});

// Let's see what unique values of Column 4 (BlockIndex) exist in the seats array
const uniqueBlockIndicesInSeats = new Set(seats.map(s => s[4]));
console.log("\nUnique Block Indices in Seats:", Array.from(uniqueBlockIndicesInSeats).sort());

// Let's check Column 10 (which seems to map to categories/tariffs) and compare with manifest-price.md
const uniqueCol10 = Array.from(new Set(seats.map(s => s[10])));
console.log("\nUnique Column 10 values in seats:", uniqueCol10);

// Let's see how Column 10 maps to category name or price
// Since categories are: CO, 02, 01 etc., does manifest-price.md or sub-array 1 or sub-array 5 have the index mapping?
// Sub-array 5 was [["FA", "FAUTEUIL"]].
// Let's print out what pricing fields are there in manifest-price.md
console.log("\n--- Prices in manifest-price.md ---");
priceData.forEach((p, idx) => {
  console.log(`Tariff ${idx}: codcatpl=${p.codcatpl}, llgcatpl=${p.llgcatpl}, mntplace=${p.mntplace}`);
});
