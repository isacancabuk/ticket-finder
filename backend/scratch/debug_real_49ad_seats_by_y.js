import { getTicketOneTokens } from "../src/utils/ticketoneTokenProvider.js";
import axios from "axios";

const EVENT_URL = "https://www.ticketone.it/event/eros-ramazzotti-una-storia-importante-world-tour-stadio-olimpico-20140535/";

function decodeAreaRows(r) {
  const decoded = [];
  for (const row of r) {
    const rowId = row.i;
    for (const gEl of row.g || []) {
      let cumulativeId = 0;
      let cumulativeX = 0;
      let cumulativeY = 0;
      for (const s of gEl.s || []) {
        cumulativeId += s[0];
        cumulativeX += s[1];
        cumulativeY += s[2];
        decoded.push({
          seatId: cumulativeId,
          rowId,
          x: cumulativeX,
          y: cumulativeY,
        });
      }
    }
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
  const tokens = await getTicketOneTokens(EVENT_URL);
  const { seatmapOptions, userAgent } = tokens;

  const apiHeaders = {
    "User-Agent": userAgent,
    Accept: "application/json, text/plain, */*",
    Referer: EVENT_URL,
    Origin: "https://www.ticketone.it",
  };

  const resolveUrl = (url, server) =>
    url.startsWith("http") ? url : `${server}${url}`;
  const availabilityUrl = resolveUrl(seatmapOptions.availabilityUrl, seatmapOptions.server);
  const availRes = await axios.get(availabilityUrl, { headers: apiHeaders });
  const availabilityMap = decodeAvailability(availRes.data.seats);

  const block49adAreaId = 134221574;
  const areaUrl =
    `${seatmapOptions.server}/seatmap/api/SeatMapHandler` +
    `?smcVersion=v6.1&version=v6.2.11` +
    `&cType=${seatmapOptions.cType}&cId=${seatmapOptions.cId}` +
    `&evId=${seatmapOptions.evId}` +
    `&a_holds=1&a_rowRules=1` +
    seatmapOptions.additionalRequestParams +
    `&fun=json&areaId=${block49adAreaId}`;

  const areaRes = await axios.get(areaUrl, { headers: apiHeaders });
  const block = areaRes.data.blocks?.[0];
  if (!block || !block.r) {
    console.log("No block or r data");
    return;
  }

  const seats = decodeAreaRows(block.r);
  console.log(`Total seats in 49AD: ${seats.length}`);
  
  // Group by absolute Y coordinate
  const yMap = {};
  for (const s of seats) {
    const status = availabilityMap.get(s.seatId);
    const statusText = status === 0 ? "AVAILABLE" : status === 1 ? "SOLD" : "HELD";
    if (!yMap[s.y]) yMap[s.y] = [];
    yMap[s.y].push({ seatId: s.seatId, x: s.x, status: statusText });
  }

  console.log("\n=== Rows in 49AD grouped by absolute Y coordinate ===");
  let totalAvailable = 0;
  const sortedY = Object.keys(yMap).map(Number).sort((a, b) => b - a); // top to bottom
  
  for (const y of sortedY) {
    const rowSeats = yMap[y];
    const avail = rowSeats.filter(s => s.status === "AVAILABLE");
    totalAvailable += avail.length;
    
    // Check consecutive in this y-row
    const availSorted = avail.sort((a, b) => a.x - b.x); // sort left to right by x coordinate
    
    let maxRun = 0, run = 1;
    if (availSorted.length > 0) {
      for (let i = 1; i < availSorted.length; i++) {
        // Since seats are sorted by x, if they are adjacent, their x diff should be around seatSize (54 or 67)
        // Let's also check if their seatIds are consecutive (id + 1)
        if (availSorted[i].seatId === availSorted[i - 1].seatId + 1) {
          run++;
        } else {
          maxRun = Math.max(maxRun, run);
          run = 1;
        }
      }
      maxRun = Math.max(maxRun, run);
    }
    
    console.log(`y=${y}: total=${rowSeats.length}, available=${avail.length}, maxConsecutiveRun=${maxRun} (${avail.map(s => `${s.seatId}(x:${s.x})`).join(", ")})`);
  }
  console.log(`\nTotal available: ${totalAvailable}`);
}

main().catch(console.error);
