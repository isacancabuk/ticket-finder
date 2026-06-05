import axios from "axios";
import { readFile } from "fs/promises";
import path from "path";

const TOKEN_FILE = path.resolve("ticketone-tokens/ticketone-token-20140535.json");

function decodeSeats(seatArray) {
  const decoded = [];
  let cumulativeId = 0;
  let cumulativeCategory = 0;
  for (const entry of seatArray) {
    cumulativeId += entry[0];
    cumulativeCategory += entry[2];
    decoded.push({
      seatId: cumulativeId,
      categoryId: cumulativeCategory,
      pcs: entry[3] || [],
    });
  }
  return decoded;
}

async function main() {
  const fileContent = await readFile(TOKEN_FILE, "utf-8");
  const { tokens } = JSON.parse(fileContent);
  const { seatmapOptions, userAgent } = tokens;

  const activeHeaders = {
    "User-Agent": userAgent,
    Accept: "application/json, text/plain, */*",
    Referer: tokens.eventUrl,
    Origin: "https://www.ticketone.it",
  };

  const resolveUrl = (url, server) =>
    url.startsWith("http") ? url : `${server}${url}`;
  const mappingUrl = resolveUrl(seatmapOptions.mappingUrl, seatmapOptions.server);

  console.log("Fetching mapping...");
  const res = await axios.get(mappingUrl, { headers: activeHeaders });
  
  const decoded = decodeSeats(res.data.seats);
  
  // Print some seat IDs from different categories
  const categories = [0, 39332818, 39332819, 39332812, 39332809];
  for (const cat of categories) {
    const subset = decoded.filter(s => s.categoryId === cat).slice(0, 5);
    console.log(`\nCategory ${cat} sample seats:`);
    for (const seat of subset) {
      console.log(`  seatId: ${seat.seatId} (Hex: 0x${seat.seatId.toString(16)}, Binary: ${seat.seatId.toString(2)}), pcs: ${JSON.stringify(seat.pcs)}`);
    }
  }
}

main().catch(console.error);
