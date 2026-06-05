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
  const tokens = await getTicketOneTokens(EVENT_URL);
  const { seatmapOptions, userAgent } = tokens;

  const apiHeaders = {
    "User-Agent": userAgent,
    Accept: "application/json, text/plain, */*",
    Referer: EVENT_URL,
    Origin: "https://www.ticketone.it",
  };

  // 1. Fetch area-level SeatMapHandler for 49AD's area
  const block49adAreaId = 134221574;
  const areaUrl =
    `${seatmapOptions.server}/seatmap/api/SeatMapHandler` +
    `?smcVersion=v6.1&version=v6.2.11` +
    `&cType=${seatmapOptions.cType}&cId=${seatmapOptions.cId}` +
    `&evId=${seatmapOptions.evId}` +
    `&a_holds=1&a_rowRules=1` +
    seatmapOptions.additionalRequestParams +
    `&fun=json&areaId=${block49adAreaId}`;

  console.log("Fetching area-level SeatMapHandler for areaId:", block49adAreaId);
  const areaRes = await axios.get(areaUrl, { headers: apiHeaders, timeout: 15000 });
  const areaData = areaRes.data;
  
  console.log("Area level response keys:", Object.keys(areaData));
  console.log("blocks count:", areaData.blocks?.length);
  if (areaData.blocks?.[0]) {
    console.log("First block name:", areaData.blocks[0].name);
    const g = areaData.blocks[0].graphics?.[0];
    if (g) {
      console.log("Graphics keys:", Object.keys(g));
      if (g.seats) {
        console.log("seats count:", g.seats.length);
        console.log("First 3 seats:", JSON.stringify(g.seats.slice(0, 3)));
      }
    }
  }

  // 2. Also check the mapping API structure — does it have block info?
  const resolveUrl = (url, server) =>
    url.startsWith("http") ? url : `${server}${url}`;
  const mappingUrl = resolveUrl(seatmapOptions.mappingUrl, seatmapOptions.server);

  const mappingRes = await axios.get(mappingUrl, { headers: apiHeaders, timeout: 15000 });
  const mappingData = mappingRes.data;
  
  console.log("\n=== Mapping API structure ===");
  console.log("Top keys:", Object.keys(mappingData));
  if (mappingData.blocks) {
    console.log("Has blocks in mapping:", mappingData.blocks.length);
    // Check if blocks have seat ranges
    const mb = mappingData.blocks[0];
    if (mb) {
      console.log("Block keys:", Object.keys(mb));
      console.log("First mapping block:", JSON.stringify(mb).substring(0, 500));
    }
  }
  
  if (mappingData.areas) {
    console.log("Has areas in mapping:", mappingData.areas.length);
    console.log("First area:", JSON.stringify(mappingData.areas[0]).substring(0, 500));
  }

  // 3. Check mapping data seats for block boundaries
  // Each seat has field1 — could this be blockId?
  const decoded = decodeDeltaSeats(mappingData.seats);
  
  // Find a few seats and see what field1 values look like
  console.log("\n=== Sample decoded seats (first 10) ===");
  for (let i = 0; i < 10; i++) {
    console.log(`seatId=${decoded[i].seatId}, field1=${decoded[i].field1}, field2=${decoded[i].field2}`);
  }
  
  // Check unique field1 values
  const uniqueField1 = new Set(decoded.map(s => s.field1));
  console.log(`\nUnique field1 values: ${uniqueField1.size}`);
  console.log("Sample field1:", [...uniqueField1].slice(0, 20));
}

main().catch(console.error);
