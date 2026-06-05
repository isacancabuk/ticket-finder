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
  
  const seats = decodeAreaRows(block.r);
  
  const statusGroups = { 0: [], 1: [], 2: [], undefined: [] };
  
  for (const s of seats) {
    const status = availabilityMap.get(s.seatId);
    statusGroups[status].push(s);
  }
  
  console.log(`=== 49AD seats grouped by status value ===`);
  console.log(`Status 0 count: ${statusGroups[0].length}`);
  console.log(`Status 1 count: ${statusGroups[1].length}`);
  console.log(`Status 2 count: ${statusGroups[2].length}`);
  console.log(`Status undefined count: ${statusGroups[undefined].length}`);
  
  console.log("\nSample seats for Status 1:");
  console.log(statusGroups[1].slice(0, 10));
  
  console.log("\nSample seats for Status 2:");
  console.log(statusGroups[2].slice(0, 10));
}

main().catch(console.error);
