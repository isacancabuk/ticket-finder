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

  const mappingData = mappingRes.data;
  const availData = availRes.data;

  const decodedSeats = decodeDeltaSeats(mappingData.seats);
  const availabilityMap = decodeAvailability(availData.seats);

  console.log(`Total decoded seats: ${decodedSeats.length}`);
  console.log(`Availability status count: ${availabilityMap.size}`);

  const categories = mappingData.priceCategories || [];
  const stats = {};
  for (let i = 0; i < categories.length; i++) {
    stats[i] = { name: categories[i].name || categories[i][1], total: 0, avail: 0 };
  }

  for (const seat of decodedSeats) {
    for (const pcIndex of seat.pcs) {
      if (stats[pcIndex]) {
        stats[pcIndex].total++;
        if (availabilityMap.get(seat.seatId) === 0) {
          stats[pcIndex].avail++;
        }
      }
    }
  }

  console.log("\nPrice Category Stats:");
  console.table(stats);
}

main().catch(console.error);
