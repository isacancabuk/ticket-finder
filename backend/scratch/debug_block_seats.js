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

  // Fetch block-level data for 49AD
  const seatMapUrl =
    `${seatmapOptions.server}/seatmap/api/SeatMapHandler` +
    `?smcVersion=v6.1&version=v6.2.11` +
    `&cType=${seatmapOptions.cType}&cId=${seatmapOptions.cId}` +
    `&evId=${seatmapOptions.evId}` +
    `&a_holds=1&a_rowRules=1` +
    seatmapOptions.additionalRequestParams +
    `&fun=json&areaId=0`;

  const seatMapRes = await axios.get(seatMapUrl, { headers: apiHeaders, timeout: 15000 });
  const blocks = seatMapRes.data?.blocks || [];

  // Find 49AD block
  const targetBlocks = blocks.filter(b => 
    b.name && (b.name.toUpperCase().includes("49AD") || b.name.toUpperCase().includes("47AS") || b.name.toUpperCase().includes("48AS"))
  );

  for (const block of targetBlocks) {
    console.log(`\n=== Block: ${block.name} ===`);
    console.log("Keys:", Object.keys(block));
    const graphics = block.graphics?.[0];
    if (graphics) {
      console.log("Graphics keys:", Object.keys(graphics));
      console.log("pcBlock:", JSON.stringify(graphics.pcBlock));
      // Check if there's seat range info
      if (graphics.seats) {
        console.log(`seats count: ${graphics.seats.length}`);
        console.log("First 3 seats sample:", JSON.stringify(graphics.seats.slice(0, 3)));
      }
      if (graphics.seatIdStart !== undefined) console.log("seatIdStart:", graphics.seatIdStart);
      if (graphics.seatIdEnd !== undefined) console.log("seatIdEnd:", graphics.seatIdEnd);
      if (block.seatIdStart !== undefined) console.log("block.seatIdStart:", block.seatIdStart);
      if (block.seatIdEnd !== undefined) console.log("block.seatIdEnd:", block.seatIdEnd);
      if (block.id !== undefined) console.log("block.id:", block.id);
      if (block.blockId !== undefined) console.log("block.blockId:", block.blockId);
    }
  }

  // Also fetch a single block to see full structure
  const block49 = blocks.find(b => b.name && b.name.toUpperCase() === "49AD");
  if (block49) {
    console.log("\n=== Full 49AD block structure ===");
    console.log(JSON.stringify(block49, null, 2).substring(0, 3000));
  }
}

main().catch(console.error);
