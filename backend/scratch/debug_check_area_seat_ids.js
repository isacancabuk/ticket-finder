import { getTicketOneTokens } from "../src/utils/ticketoneTokenProvider.js";
import axios from "axios";

const EVENT_URL = "https://www.ticketone.it/event/eros-ramazzotti-una-storia-importante-world-tour-stadio-olimpico-20140535/";

function decodeDeltaSeats(seatArray) {
  const decoded = [];
  let cumulativeId = 0;
  for (const entry of seatArray) {
    cumulativeId += entry[0];
    decoded.push({
      seatId: cumulativeId,
      field1: entry[1],
      field2: entry[2],
    });
  }
  return decoded;
}

// Decode seats from area-level rows structure
function decodeAreaRows(r) {
  const decoded = [];
  for (const row of r) {
    const rowId = row.i; // row label or row index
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
          pc: s[3] || []
        });
      }
    }
  }
  return decoded;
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

  // 1. Fetch global mapping
  const resolveUrl = (url, server) =>
    url.startsWith("http") ? url : `${server}${url}`;
  const mappingUrl = resolveUrl(seatmapOptions.mappingUrl, seatmapOptions.server);
  
  console.log("Fetching global mapping...");
  const mappingRes = await axios.get(mappingUrl, { headers: apiHeaders });
  const globalSeats = decodeDeltaSeats(mappingRes.data.seats);
  const globalSeatIds = new Set(globalSeats.map(s => s.seatId));
  console.log(`Decoded ${globalSeats.length} global seats.`);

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

  console.log("Fetching area-level for 49AD...");
  const areaRes = await axios.get(areaUrl, { headers: apiHeaders });
  const areaData = areaRes.data;
  
  console.log("areaData blocks length:", areaData.blocks?.length);
  if (areaData.blocks?.[0]) {
    console.log("block[0] keys:", Object.keys(areaData.blocks[0]));
    console.log("block[0] r count:", areaData.blocks[0].r?.length);
  }
  
  const block = areaData.blocks?.[0];
  if (!block || !block.r) {
    console.log("No block or r in area data");
    return;
  }

  const areaSeats = decodeAreaRows(block.r);
  console.log(`Decoded ${areaSeats.length} seats from area rows.`);
  console.log("Sample area seats:", areaSeats.slice(0, 5));

  // Check if area seatIds exist in global seats
  let matchCount = 0;
  const matchingGlobalSeats = [];
  for (const s of areaSeats) {
    if (globalSeatIds.has(s.seatId)) {
      matchCount++;
      const gs = globalSeats.find(g => g.seatId === s.seatId);
      matchingGlobalSeats.push({ areaSeat: s, globalSeat: gs });
    }
  }

  console.log(`Matching seats count: ${matchCount} out of ${areaSeats.length}`);
  if (matchCount > 0) {
    console.log("Sample matches:", matchingGlobalSeats.slice(0, 5));
  }
}

main().catch(console.error);
