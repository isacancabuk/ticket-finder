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

  // Area-level query for 49AD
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
  const areaData = areaRes.data;
  
  console.log("=== Area-level data for 49AD ===");
  console.log("individualSeats:", areaData.individualSeats);
  console.log("pcs:", JSON.stringify(areaData.pcs));
  
  const block = areaData.blocks?.[0];
  if (block) {
    console.log("\nBlock name:", block.name);
    const g = block.graphics?.[0];
    if (g) {
      console.log("holds:", JSON.stringify(g.holds));
      console.log("pcBlock:", JSON.stringify(g.pcBlock));
      console.log("Graphics type:", g.type);
      
      // Seats at area level
      if (g.seats) {
        console.log("seats count:", g.seats.length);
        console.log("First 5 seats:", JSON.stringify(g.seats.slice(0, 5)));
      }
      if (g.rows) {
        console.log("rows count:", g.rows.length);
        console.log("First row:", JSON.stringify(g.rows[0]).substring(0, 300));
      }
    }
  }

  // Now check area-level for 47AS
  // First find 47AS areaId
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
  
  // Find areaId for 47AS
  const block47 = allBlocks.find(b => b.name === "47AS");
  const block48 = allBlocks.find(b => b.name === "48AS");
  console.log("\n47AS areaId:", block47?.areaId, "areaBlocks:", block47?.areaBlocks);
  console.log("48AS areaId:", block48?.areaId, "areaBlocks:", block48?.areaBlocks);
  console.log("49AD areaId:", block49adAreaId);
  
  // Check holds for overview level
  console.log("\n=== Overview-level holds ===");
  const g47 = block47?.graphics?.[0];
  const g48 = block48?.graphics?.[0];
  const g49 = allBlocks.find(b => b.name === "49AD")?.graphics?.[0];
  console.log("47AS holds:", JSON.stringify(g47?.holds));
  console.log("48AS holds:", JSON.stringify(g48?.holds));
  console.log("49AD holds:", JSON.stringify(g49?.holds));
  console.log("47AS pcBlock:", JSON.stringify(g47?.pcBlock), "count:", g47?.pcBlock?.[0]?.[2]);
  console.log("48AS pcBlock:", JSON.stringify(g48?.pcBlock), "count:", g48?.pcBlock?.[0]?.[2]);
  console.log("49AD pcBlock:", JSON.stringify(g49?.pcBlock), "count:", g49?.pcBlock?.[0]?.[2]);
}

main().catch(console.error);
