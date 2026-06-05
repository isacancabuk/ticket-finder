import { getTicketOneTokens } from "../src/utils/ticketoneTokenProvider.js";
import axios from "axios";

const EVENT_URL = "https://www.ticketone.it/event/eros-ramazzotti-una-storia-importante-world-tour-stadio-olimpico-20140535/";

async function main() {
  const tokens = await getTicketOneTokens(EVENT_URL, true);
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

  const areaRes = await axios.get(areaUrl, { headers: apiHeaders, timeout: 15000 });
  const block = areaRes.data.blocks?.[0];
  if (!block || !block.r) {
    console.log("No block or r");
    return;
  }

  console.log(`Total elements in r: ${block.r.length}`);
  for (let i = 0; i < Math.min(10, block.r.length); i++) {
    const row = block.r[i];
    console.log(`\n--- Element ${i} ---`);
    console.log("Keys:", Object.keys(row));
    console.log("i (rowId?):", row.i);
    console.log("g (graphics?) count:", row.g?.length);
    if (row.g?.[0]) {
      console.log("  g[0] keys:", Object.keys(row.g[0]));
      console.log("  g[0].i:", row.g[0].i);
      console.log("  g[0].s count:", row.g[0].s?.length);
      if (row.g[0].s?.[0]) {
        console.log("    g[0].s[0]:", JSON.stringify(row.g[0].s[0]));
      }
    }
  }
}

main().catch(console.error);
