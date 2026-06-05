import axios from "axios";
import { readFile } from "fs/promises";
import path from "path";

const TOKEN_FILE = path.resolve("ticketone-tokens/ticketone-token-20140535.json");

function decodeDeltaSeats(seatArray) {
  const decoded = [];
  let cumulativeId = 0;
  for (const entry of seatArray) {
    cumulativeId += entry[0];
    decoded.push({
      seatId: cumulativeId,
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
  
  const decodedSeats = decodeDeltaSeats(res.data.seats);
  
  const uniquePcsValues = new Set();
  for (const seat of decodedSeats) {
    for (const val of seat.pcs) {
      uniquePcsValues.add(val);
    }
  }
  
  console.log("Unique pcs values in seat data:", Array.from(uniquePcsValues).sort((a,b)=>a-b));
  console.log("Number of price categories in mapping:", res.data.priceCategories.length);
}

main().catch(console.error);
