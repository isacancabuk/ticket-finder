import fs from "fs";

const base32Chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Decode(str) {
  let bits = "";
  for (let i = 0; i < str.length; i++) {
    const char = str[i].toUpperCase();
    const val = base32Chars.indexOf(char);
    if (val === -1) continue;
    bits += val.toString(2).padStart(5, "0");
  }

  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes).toString("utf8");
}

function main() {
  let content = fs.readFileSync("/Users/isacancabuk/ticketmasteruk/status.md", "utf8");
  if (content.startsWith("http")) {
    content = content.substring(content.indexOf("\n") + 1);
  }
  const data = JSON.parse(content);

  console.log("Total onSale codes in status.md:", data.onSale.length);

  const decodedSeats = [];
  for (const code of data.onSale) {
    try {
      const decoded = base32Decode(code);
      if (decoded && decoded.includes(":")) {
        const [section, row, seat] = decoded.split(":");
        decodedSeats.push({ section, row: parseInt(row, 10), seat: parseInt(seat, 10), code });
      }
    } catch (e) {}
  }

  // Filter for B16
  const b16Seats = decodedSeats.filter(s => s.section === "B16");
  console.log("\nDecoded seats in B16:");
  // Sort by row, then seat
  b16Seats.sort((a, b) => a.row - b.row || a.seat - b.seat);
  
  // Group by row
  const rows = {};
  for (const s of b16Seats) {
    if (!rows[s.row]) rows[s.row] = [];
    rows[s.row].push(s.seat);
  }

  for (const r of Object.keys(rows)) {
    console.log(`Row ${r}:`, rows[r].sort((a,b)=>a-b));
  }
}

main();
