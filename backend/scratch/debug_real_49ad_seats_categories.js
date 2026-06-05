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
      field2: entry[2],
    });
  }
  return decoded;
}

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
  const { seatmapOptions, priceCategories, userAgent } = tokens;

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
  const mappingRes = await axios.get(mappingUrl, { headers: apiHeaders });
  const mappingData = mappingRes.data;
  const globalSeats = decodeDeltaSeats(mappingData.seats);
  
  const apiPriceCategories = mappingData.priceCategories || [];
  const idToPcIndex = new Map();
  for (let i = 0; i < apiPriceCategories.length; i++) {
    const pc = apiPriceCategories[i];
    if (!pc) continue;
    const rawId = pc.id || pc[0];
    if (rawId !== undefined) {
      idToPcIndex.set(String(rawId), i);
      const strId = String(rawId);
      if (strId.startsWith("p")) idToPcIndex.set(strId.substring(1), i);
      else idToPcIndex.set("p" + strId, i);
    }
  }

  const seatPcMap = new Map();
  let cumulativeCategory = 0;
  for (const seat of globalSeats) {
    cumulativeCategory += seat.field2;
    const pcIndex = idToPcIndex.get(String(cumulativeCategory));
    seatPcMap.set(seat.seatId, pcIndex);
  }

  // 2. Fetch availability
  const availabilityUrl = resolveUrl(seatmapOptions.availabilityUrl, seatmapOptions.server);
  const availRes = await axios.get(availabilityUrl, { headers: apiHeaders });
  const availabilityMap = decodeAvailability(availRes.data.seats);

  // 3. Fetch area-level for 49AD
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
  
  // Group by category and availability
  const catAvailCount = {};
  for (const s of seats) {
    const pcIndex = seatPcMap.get(s.seatId);
    const status = availabilityMap.get(s.seatId);
    const catName = apiPriceCategories[pcIndex]?.[1] || `Unknown (${pcIndex})`;
    
    if (!catAvailCount[catName]) {
      catAvailCount[catName] = { total: 0, available: 0 };
    }
    catAvailCount[catName].total++;
    if (status === 0) {
      catAvailCount[catName].available++;
    }
  }

  console.log("=== Category breakdown in 49AD ===");
  console.log(JSON.stringify(catAvailCount, null, 2));
}

main().catch(console.error);
