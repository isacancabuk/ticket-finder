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
      field1: entry[1],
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
  
  // Group by categoryId and see what pcs values they have
  const catToPcs = {};
  for (const seat of decoded) {
    const cid = seat.categoryId;
    if (!catToPcs[cid]) catToPcs[cid] = new Set();
    for (const p of seat.pcs) catToPcs[cid].add(p);
  }
  
  console.log("Category ID to pcs values:");
  for (const [cid, pcsSet] of Object.entries(catToPcs)) {
    console.log(`Category ${cid}:`, Array.from(pcsSet).sort((a,b)=>a-b));
  }
}

main().catch(console.error);
