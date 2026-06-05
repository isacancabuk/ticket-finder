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
    cumulativeCategory += entry[2]; // cumulative field2
    decoded.push({
      seatId: cumulativeId,
      categoryId: cumulativeCategory,
      blockIdNum: entry[3]?.[0] || null,
    });
  }
  return decoded;
}

function decodeAvailability(availArray) {
  const statusMap = new Map();
  let cumulativeId = 0;
  for (const entry of availArray) {
    cumulativeId += entry[0];
    statusMap.set(cumulativeId, entry[1]);
  }
  return statusMap;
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
  const availabilityUrl = resolveUrl(seatmapOptions.availabilityUrl, seatmapOptions.server);

  console.log("Fetching mapping & availability...");
  const [mappingRes, availRes] = await Promise.all([
    axios.get(mappingUrl, { headers: activeHeaders }),
    axios.get(availabilityUrl, { headers: activeHeaders }),
  ]);

  const decoded = decodeSeats(mappingRes.data.seats);
  const availabilityMap = decodeAvailability(availRes.data.seats);
  
  const categoryCounts = {};
  for (const seat of decoded) {
    const cid = seat.categoryId;
    if (!categoryCounts[cid]) {
      categoryCounts[cid] = { total: 0, avail: 0 };
    }
    categoryCounts[cid].total++;
    const status = availabilityMap.get(seat.seatId);
    if (status === 0) {
      categoryCounts[cid].avail++;
    }
  }
  
  console.log("Category counts and availability:");
  console.table(categoryCounts);
}

main().catch(console.error);
