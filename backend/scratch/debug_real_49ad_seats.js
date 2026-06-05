import { getTicketOneTokens } from "../src/utils/ticketoneTokenProvider.js";
import axios from "axios";

const EVENT_URL = "https://www.ticketone.it/event/eros-ramazzotti-una-storia-importante-world-tour-stadio-olimpico-20140535/";

function decodeAreaRows(r) {
  const decoded = [];
  for (const row of r) {
    const rowId = row.i;
    for (const gEl of row.g || []) {
      let cumulativeId = 0;
      for (const s of gEl.s || []) {
        cumulativeId += s[0];
        decoded.push({
          seatId: cumulativeId,
          rowId,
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

  // 1. Fetch availability
  const resolveUrl = (url, server) =>
    url.startsWith("http") ? url : `${server}${url}`;
  const availabilityUrl = resolveUrl(seatmapOptions.availabilityUrl, seatmapOptions.server);
  const availRes = await axios.get(availabilityUrl, { headers: apiHeaders });
  const availabilityMap = decodeAvailability(availRes.data.seats);

  // 2. Fetch area-level for 49AD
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
  
  // Group by row
  const rowMap = {};
  for (const s of seats) {
    const status = availabilityMap.get(s.seatId);
    const statusText = status === 0 ? "AVAILABLE" : status === 1 ? "SOLD" : "HELD";
    if (!rowMap[s.rowId]) rowMap[s.rowId] = [];
    rowMap[s.rowId].push({ seatId: s.seatId, status: statusText });
  }

  console.log("\n=== Rows in 49AD ===");
  let totalAvailable = 0;
  for (const [rowId, rowSeats] of Object.entries(rowMap)) {
    const avail = rowSeats.filter(s => s.status === "AVAILABLE");
    totalAvailable += avail.length;
    console.log(`Row ${rowId}: total=${rowSeats.length}, available=${avail.length} (${avail.map(s => s.seatId).join(", ")})`);
  }
  console.log(`Total available in 49AD: ${totalAvailable}`);
}

main().catch(console.error);
