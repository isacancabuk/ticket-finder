import fs from "fs";

const data = JSON.parse(fs.readFileSync("/Users/isacancabuk/ticketmasteruk/web.md", "utf8"));
const categories = data[1] || [];
const blocks = data[2] || [];
const seats = data[3] || [];

console.log("Categories in seatsData[1]:", categories);

const sampleSeats = seats.slice(0, 30);
sampleSeats.forEach((s, idx) => {
  const col2Val = parseInt(s[2], 10);
  const catCode = categories[col2Val] ? categories[col2Val][0] : "UNKNOWN";
  const blockIdx = parseInt(s[4], 10);
  const blockLabel = blocks[blockIdx] ? blocks[blockIdx][1] : "UNKNOWN";
  console.log(`Seat ${idx}: Block=${blockLabel}, Row=${s[6]}, SeatNo=${s[7]}, Col2=${s[2]} (Mapped Category: ${catCode}), Col10=${s[10]}`);
});

// Let's check if there is any other column that could be the category code index
const col2Values = new Set(seats.map(s => s[2]));
console.log("\nAll unique Col2 values in seats:", Array.from(col2Values));
