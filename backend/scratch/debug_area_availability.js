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

  // Get overview
  const overviewUrl =
    `${seatmapOptions.server}/seatmap/api/SeatMapHandler` +
    `?smcVersion=v6.1&version=v6.2.11` +
    `&cType=${seatmapOptions.cType}&cId=${seatmapOptions.cId}` +
    `&evId=${seatmapOptions.evId}` +
    `&a_holds=1&a_rowRules=1` +
    seatmapOptions.additionalRequestParams +
    `&fun=json&areaId=0`;

  const overviewRes = await axios.get(overviewUrl, { headers: apiHeaders, timeout: 15000 });
  const allBlocks = overviewRes.data?.blocks || [];
  
  // Get 49AD and 47AS area details
  const block49 = allBlocks.find(b => b.name === "49AD");
  const block47 = allBlocks.find(b => b.name === "47AS");
  
  console.log("=== Checking area-level availability for 49AD ===");
  console.log(`areaId: ${block49.areaId}`);
  
  // Fetch area-level SeatMapHandler for 49AD
  const area49Url =
    `${seatmapOptions.server}/seatmap/api/SeatMapHandler` +
    `?smcVersion=v6.1&version=v6.2.11` +
    `&cType=${seatmapOptions.cType}&cId=${seatmapOptions.cId}` +
    `&evId=${seatmapOptions.evId}` +
    `&a_holds=1&a_rowRules=1` +
    seatmapOptions.additionalRequestParams +
    `&fun=json&areaId=${block49.areaId}`;

  const area49Res = await axios.get(area49Url, { headers: apiHeaders, timeout: 15000 });
  const area49Data = area49Res.data;
  
  console.log("individualSeats:", area49Data.individualSeats);
  console.log("pcs:", JSON.stringify(area49Data.pcs));
  console.log("blocks:", area49Data.blocks?.length);
  
  // Fetch area-level availability for 49AD
  // The area-level SeatMapHandler should have its own availability URL
  console.log("availabilityTimestamp:", area49Data.availabilityTimestamp);
  
  // The availability URL is area-specific — construct it
  const baseAvailUrl = seatmapOptions.availabilityUrl;
  console.log("baseAvailUrl:", baseAvailUrl);
  
  // Try to use the same availability URL — it might contain all areas
  const resolveUrl = (url, server) =>
    url.startsWith("http") ? url : `${server}${url}`;
  const availabilityUrl = resolveUrl(seatmapOptions.availabilityUrl, seatmapOptions.server);
  
  // Fetch global availability
  const availRes = await axios.get(availabilityUrl, { headers: apiHeaders, timeout: 15000 });
  const availData = availRes.data;
  const availabilityMap = decodeAvailability(availData.seats);
  
  // Now check: does the area-level response give us seat IDs?
  // Check area block's graphics for seats
  const areaBlock = area49Data.blocks?.[0];
  if (areaBlock) {
    const g = areaBlock.graphics?.[0];
    if (g) {
      console.log("\nArea block graphics keys:", Object.keys(g));
      if (g.seats) {
        console.log("Area-level seats count:", g.seats.length);
        console.log("First 5 area seats:", JSON.stringify(g.seats.slice(0, 5)));
        
        // Decode area-level seats
        const areaSeats = decodeDeltaSeats(g.seats);
        console.log("Decoded area seats:", areaSeats.length);
        console.log("First 5 decoded:", JSON.stringify(areaSeats.slice(0, 5)));
        
        // Check availability for these seats
        let availCount = 0;
        const availIds = [];
        for (const s of areaSeats) {
          const status = availabilityMap.get(s.seatId);
          if (status === 0) {
            availCount++;
            availIds.push(s.seatId);
          }
        }
        console.log(`Available seats in 49AD: ${availCount} of ${areaSeats.length}`);
        console.log("Available seat IDs:", availIds);
        
        // Check consecutive
        const sorted = availIds.sort((a, b) => a - b);
        let maxRun = 0, run = 1;
        for (let i = 1; i < sorted.length; i++) {
          if (sorted[i] === sorted[i-1] + 1) { run++; } else { maxRun = Math.max(maxRun, run); run = 1; }
        }
        maxRun = Math.max(maxRun, run);
        console.log(`Max consecutive run in 49AD: ${maxRun}`);
      }
      
      if (g.rows) {
        console.log("Area-level rows count:", g.rows.length);
        console.log("First row structure:", JSON.stringify(g.rows[0]).substring(0, 500));
      }
    }
  }
}

main().catch(console.error);
