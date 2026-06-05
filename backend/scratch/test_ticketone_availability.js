import axios from "axios";
import fs from "fs";

// Test: Can we get seat row/number from the area-specific SeatMapHandler?
// The SeatMapHandler accepts areaId parameter. Each block has an areaId.
// When you click on a block in the seatmap, it loads that specific area with individual seat coordinates and labels.

// Block 20B has areaId = 134220913
// Let's try calling SeatMapHandler with that specific areaId to see if we can get individual seat info

const BASE_URL = "https://public-api.eventim.com/seatmap/api/SeatMapHandler";
const SIGNED_PARAMS = "a_systemId=59&a_promotionId=0&a_sessionId=ITT_NO_SESSION&timestamp=29673564&expiryTime=29673574&chash=UaMy1ICErI&signature=Xs1wzsJ6qDxlYK7XgbVNCnqHy4yZpP3EdGDp7GOws1g";

const apiHeaders = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.ticketone.it/event/eros-ramazzotti-una-storia-importante-world-tour-stadio-olimpico-20140535/",
  Origin: "https://www.ticketone.it",
};

async function main() {
  // Test various areaId values for block 20B
  const areaIds = [
    { name: "Overview (areaId=0)", areaId: 0 },
    { name: "Block 20B (areaId=134220913)", areaId: 134220913 },
    { name: "Block 20AD (areaId=134220981)", areaId: 134220981 },
  ];

  for (const { name, areaId } of areaIds) {
    const url = `${BASE_URL}?smcVersion=v6.1&version=v6.2.11&cType=web&cId=13&evId=20140535&a_holds=1&a_rowRules=1&${SIGNED_PARAMS}&fun=json&areaId=${areaId}`;
    
    console.log(`\n=== Testing ${name} ===`);
    try {
      const res = await axios.get(url, { headers: apiHeaders, timeout: 10000 });
      const data = res.data;
      console.log(`✅ Status: ${res.status}`);
      console.log(`Top-level keys: ${Object.keys(data).join(", ")}`);
      
      if (data.blocks) {
        console.log(`Blocks: ${data.blocks.length}`);
        for (const b of data.blocks.slice(0, 3)) {
          console.log(`  block "${b.name}" (${b.blockDescription}), areaBlocks: ${JSON.stringify(b.areaBlocks)}`);
          // Check if blocks have individual seats
          if (b.graphics?.[0]?.seats) {
            const seats = b.graphics[0].seats;
            console.log(`  → Has ${seats.length} individual seats!`);
            console.log(`  → Sample seat[0]: ${JSON.stringify(seats[0])}`);
          }
        }
      }
      
      if (data.individualSeats) {
        console.log(`individualSeats: ${data.individualSeats}`);
      }
    } catch (err) {
      console.log(`❌ Error: ${err.response?.status || "timeout"} - ${err.response?.data?.errorCode || err.message}`);
    }
  }

  // Now test the Mapping API with a specific area parameter 
  console.log("\n\n=== Testing Mapping API with area-specific parameters ===\n");
  
  // The mapping URL might accept areaId parameter too
  const mappingVariants = [
    { name: "Default mapping", url: `https://public-api.eventim.com/seatmap/api/public/mapping/web-13-20140535?${SIGNED_PARAMS}&a_holds=1&a_rowRules=1` },
    { name: "Area 20B mapping", url: `https://public-api.eventim.com/seatmap/api/public/mapping/web-13-20140535?${SIGNED_PARAMS}&a_holds=1&a_rowRules=1&areaId=134220913` },
  ];
  
  for (const v of mappingVariants) {
    console.log(`\n--- ${v.name} ---`);
    try {
      const res = await axios.get(v.url, { headers: apiHeaders, timeout: 10000 });
      const data = res.data;
      console.log(`✅ Status: ${res.status}, seats: ${data.seats?.length || 0}, pcs: ${data.priceCategories?.length || 0}`);
      
      // Check if this gives us different data structure with area-specific info
      if (data.seats?.length > 0) {
        const firstSeat = data.seats[0];
        console.log(`Seat format (first 3):`, data.seats.slice(0, 3).map(s => JSON.stringify(s)).join(", "));
        console.log(`Seat tuple length: ${firstSeat.length}`);
      }
    } catch (err) {
      console.log(`❌ ${err.response?.status || "timeout"} - ${err.response?.data?.errorCode || err.message}`);
    }
  }

  // Let's look at the seatmap data more carefully
  // The SeatMapHandler response (ticketone.md) has "blocks" with "graphics" but NO individual seats
  // When areaId=0 it's the overview level.
  // When areaId=<blockAreaId> it SHOULD return individual seat positions with labels.
  //
  // Since the SeatMapHandler returns 403 (signature expired), let's see what data
  // we actually NEED and if we can get it from Mapping + Availability alone.

  console.log("\n\n=== Analysis: What data do we have? ===\n");
  
  // Load the SeatMapHandler data we already have
  const seatmapData = JSON.parse(fs.readFileSync("/Users/isacancabuk/ticketmasteruk/ticketone.md", "utf8"));
  
  // Check a specific block to see if it has individual seat info at overview level
  const block20B = seatmapData.blocks.find(b => b.name === "20B");
  if (block20B) {
    console.log("Block 20B from SeatMapHandler (areaId=0, overview):");
    console.log(`  graphics[0] keys: ${Object.keys(block20B.graphics[0]).join(", ")}`);
    console.log(`  Has seats? ${!!block20B.graphics[0].seats}`);
    console.log(`  Has pcBlock? ${block20B.graphics[0].pcBlock?.length > 0}`);
    console.log(`  pcBlock: ${JSON.stringify(block20B.graphics[0].pcBlock)}`);
    console.log(`  holds: ${JSON.stringify(block20B.graphics[0].holds)}`);
    console.log(`  hull: ${block20B.graphics[0].hull}`);
    console.log(`  type: ${block20B.graphics[0].type}`);
  }

  // Check if ANY block at the overview level has individual seats
  let blocksWithSeats = 0;
  for (const b of seatmapData.blocks) {
    if (b.graphics?.[0]?.seats) blocksWithSeats++;
  }
  console.log(`\nBlocks with individual seats at overview level: ${blocksWithSeats} / ${seatmapData.blocks.length}`);
  
  // So the overview level only has blocks with polygon outlines.
  // Individual seats (with row/number labels) only come when you "zoom in" to a specific areaId.
  // That requires a fresh SeatMapHandler call with the block's areaId.
  
  console.log("\n=== CONCLUSION ===\n");
  console.log("1. SeatMapHandler (areaId=0) → block outlines, names, price categories (NO individual seats)");
  console.log("2. SeatMapHandler (areaId=134220913) → would give individual seats for block 20B (needs fresh signature)");
  console.log("3. Mapping API → seatId → priceCategory (NO block/section or row/seat info)");
  console.log("4. Availability API → seatId → status 0/1/2 (NO block/section or row/seat info)");
  console.log("");
  console.log("To get seat-level details (row, seat number), we MUST:");
  console.log("  a) Fetch the event page HTML (needs Akamai bypass → harvester)");
  console.log("  b) Extract the signed tokens (chash, signature, timestamp)");
  console.log("  c) Call SeatMapHandler with specific areaId for each block of interest");
  console.log("  d) That gives individual seat coordinates and labels");
  console.log("");
  console.log("ALTERNATIVE: We can get good enough data WITHOUT seat-level detail:");
  console.log("  - From Mapping + Availability APIs alone we can tell:");
  console.log("    • How many seats are available per price category");
  console.log("    • Which price categories have stock");
  console.log("    • The price of each category");
  console.log("  - We just can't tell which specific row/seat numbers are available");
}

main().catch(console.error);
