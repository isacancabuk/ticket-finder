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
      field1: entry[1],
      field2: entry[2],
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
  
  const uniqueField1 = new Set();
  const uniqueField2 = new Set();
  
  for (const seat of decodedSeats) {
    uniqueField1.add(seat.field1);
    uniqueField2.add(seat.field2);
  }
  
  console.log("Unique field1 values:", Array.from(uniqueField1));
  console.log("Unique field2 values (first 20):", Array.from(uniqueField2).slice(0, 20));
  console.log("Total unique field2 values count:", uniqueField2.size);
}

main().catch(console.error);
