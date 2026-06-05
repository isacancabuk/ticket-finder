import { getTicketOneTokens } from "../src/utils/ticketoneTokenProvider.js";
import axios from "axios";

const EVENT_URL = "https://www.ticketone.it/event/eros-ramazzotti-una-storia-importante-world-tour-stadio-olimpico-20140535/";

async function main() {
  const tokens = await getTicketOneTokens(EVENT_URL);
  const { seatmapOptions, userAgent } = tokens;

  const apiHeaders = {
    "User-Agent": userAgent,
    Accept: "application/json, text/plain, */*",
    Referer: EVENT_URL,
    Origin: "https://www.ticketone.it",
  };

  const block49adAreaId = 134221574;
  const areaUrl =
    `${seatmapOptions.server}/seatmap/api/SeatMapHandler` +
    `?smcVersion=v6.1&version=v6.2.11` +
    `&cType=${seatmapOptions.cType}&cId=${seatmapOptions.cId}` +
    `&evId=${seatmapOptions.evId}` +
    `&a_holds=1&a_rowRules=1` +
    seatmapOptions.additionalRequestParams +
    `&fun=json&areaId=${block49adAreaId}`;

  console.log("Fetching area details...");
  const areaRes = await axios.get(areaUrl, { headers: apiHeaders, timeout: 15000 });
  const areaData = areaRes.data;

  console.log("=== areaData.rowRules ===");
  console.log(JSON.stringify(areaData.rowRules, null, 2));

  const block = areaData.blocks?.[0];
  if (block) {
    console.log("\n=== block.graphics ===");
    console.log(JSON.stringify(block.graphics, null, 2));
    
    console.log("\n=== first 5 block.r elements fully ===");
    console.log(JSON.stringify(block.r.slice(0, 5), null, 2));
  }
}

main().catch(console.error);
