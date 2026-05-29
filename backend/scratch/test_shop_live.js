import "dotenv/config";
import axios from "axios";

const TM_IT_SHOP_COOKIE = process.env.TM_IT_SHOP_COOKIE || "";

if (!TM_IT_SHOP_COOKIE) {
  console.error("ERROR: TM_IT_SHOP_COOKIE is not defined in .env!");
  process.exit(1);
}

const headers = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Accept": "application/json, text/plain, */*",
  "Content-Type": "application/json",
  "Referer": "https://shop.ticketmaster.it/",
  "Origin": "https://shop.ticketmaster.it",
  "Cookie": TM_IT_SHOP_COOKIE
};

async function testShopLive() {
  const idProduct = 14543;
  const targetSection = "161";
  const ticketCount = 3;

  try {
    console.log("--------------------------------------------------");
    console.log("PHASE 1: Sending LOAD command to mapHandler.json...");
    console.log("--------------------------------------------------");

    const loadPayload = {
      idProduct: idProduct,
      cdCommand: "LOAD",
      cdApplication: "PARTNER2",
      cdLanguage: "it"
    };

    const loadRes = await axios.post("https://shop.ticketmaster.it/mapHandler.json", loadPayload, { headers, timeout: 15000 });
    const loadData = loadRes.data;

    if (loadData.cdResponseCode !== "OK") {
      console.error("LOAD Phase Failed! Response Code:", loadData.cdResponseCode);
      console.log("Response data:", loadData);
      return;
    }

    const performanceInfo = loadData.performanceInfo || {};
    const idPerformance = performanceInfo.idPerformance;
    console.log("Successfully loaded map metadata.");
    console.log("Active Performance ID:", idPerformance);

    // Find idVenueSchemaView for Section 161
    const viewList = loadData.venueSchemaViewList || [];
    const secView = viewList.find(x => x.cdSection === targetSection);

    if (!secView) {
      console.error(`Section ${targetSection} view not found in venueSchemaViewList!`);
      return;
    }

    const idVenueSchemaView = secView.idVenueSchemaView;
    console.log(`Venue Schema View for Section ${targetSection}:`, idVenueSchemaView);

    // Check broad availability count in this section
    const availList = loadData.venueSchemaViewAvailabilityInfoList || [];
    const secAvail = availList.find(x => x.idVenueSchemaView === idVenueSchemaView);
    const qtAvail = secAvail ? secAvail.qtAvail : 0;
    console.log(`Section ${targetSection} Availability Count (qtAvail):`, qtAvail);

    if (qtAvail === 0) {
      console.log(`Section ${targetSection} is marked as SOLD OUT.`);
      return;
    }

    console.log("\n--------------------------------------------------");
    console.log(`PHASE 2: Sending LOADVIEW command for Section ${targetSection}...`);
    console.log("--------------------------------------------------");

    const loadViewPayload = {
      idProduct: idProduct,
      idProductItem: null,
      idProductItemSel: null,
      idPerformance: idPerformance,
      cdCommand: "LOADVIEW",
      cdApplication: "PARTNER2",
      cdLanguage: "it",
      cdFilter: null,
      cdValuta: null,
      mapMode: null,
      idHold: performanceInfo.idHold || null,
      idHoldCode: null,
      cdDelivery: null,
      cdCard: null,
      cdCardCode: null,
      idVenueSchemaView: idVenueSchemaView,
      idSeat: null,
      idSeats: null,
      cdPriceSection: null,
      cdSection: null,
      qtSeats: null,
      seatSelectionInfos: null,
      isJoinedSeats: null,
      isLoadSeats: true,
      isSeason: null,
      isFiscal: null,
      idTicketNumberSeasonFreeTurn: null,
      idHoldCodeTo: null,
      seatInfoSelectedList: null,
      cdHoldCodeAlias: null,
      addSeatExtraInfo: false
    };

    // Delay 2 seconds to mimic real user interaction
    console.log("Delaying 2 seconds before requesting seat details...");
    await new Promise(resolve => setTimeout(resolve, 2000));

    const viewRes = await axios.post("https://shop.ticketmaster.it/mapHandler.json", loadViewPayload, { headers, timeout: 15000 });
    const viewData = viewRes.data;

    if (viewData.cdResponseCode !== "OK") {
      console.error("LOADVIEW Phase Failed! Response Code:", viewData.cdResponseCode);
      console.log("Response data:", viewData);
      return;
    }

    console.log("Successfully loaded seat status data.");
    const seats = viewData.viewInfo.seatInfoList || [];
    const statuses = viewData.viewInfo.seatStatusInfoList || [];
    console.log(`Total seats in geometry: ${seats.length}`);
    console.log(`Total items in transaction status list: ${statuses.length}`);

    // Map status array for rapid querying
    const statusMap = new Map(statuses.map(s => [s.idSeat, s]));

    // Identify actual available seats (idSeatStatus === 0)
    const availableSeats = seats.filter(s => {
      const stat = statusMap.get(s.idSeat);
      return stat && stat.idSeatStatus === 0;
    });

    console.log(`Actual available seats (purple): ${availableSeats.length}`);

    // Group available seats by Row
    const rowGroups = {};
    for (const seat of availableSeats) {
      if (!rowGroups[seat.cdRow]) {
        rowGroups[seat.cdRow] = [];
      }
      rowGroups[seat.cdRow].push(seat);
    }

    console.log("\n--------------------------------------------------");
    console.log(`PHASE 3: Searching for Adjacent Seating (Group of ${ticketCount})...`);
    console.log("--------------------------------------------------");

    const validGroups = [];
    const availLookup = new Map(availableSeats.map(s => [s.idSeat, s]));

    for (const seat of availableSeats) {
      let currentGroup = [seat];
      let currentSeat = seat;

      while (currentGroup.length < ticketCount) {
        const nextSeatId = currentSeat.idSeatNext;
        if (nextSeatId && availLookup.has(nextSeatId)) {
          const nextSeat = availLookup.get(nextSeatId);
          if (nextSeat.cdRow === seat.cdRow) {
            currentGroup.push(nextSeat);
            currentSeat = nextSeat;
          } else {
            break;
          }
        } else {
          break;
        }
      }

      if (currentGroup.length === ticketCount) {
        validGroups.push(currentGroup);
      }
    }

    console.log(`Found ${validGroups.length} valid adjacent seat groups of size ${ticketCount}!`);

    if (validGroups.length === 0) {
      console.log("No adjacent seat groups found of size:", ticketCount);
      return;
    }

    // Pull price mapping from load response
    const productItems = loadData.productItemInfoList || [];
    const priceMap = new Map(productItems.map(p => [p.cdPriceSection, p]));

    // Display top 5 adjacent seat options
    console.log("\nAdjacent Seat Options found:");
    validGroups.slice(0, 5).forEach((group, index) => {
      const first = group[0];
      const pInfo = priceMap.get(first.cdPriceSection) || {};
      const basePrice = pInfo.amPrice || 0;
      const commission = pInfo.amFee || 0;
      const totalTicketCost = basePrice + commission;

      console.log(`Option ${index + 1}:`);
      console.log(`  - Row: ${first.cdRow}`);
      console.log(`  - Seats: ${group.map(s => s.cdSeat).join(", ")}`);
      console.log(`  - Category: ${first.cdPriceSection} (${pInfo.nmProductItem || "Unknown Category"})`);
      console.log(`  - Single Ticket Cost: ${totalTicketCost.toFixed(2)} € (Base: ${basePrice.toFixed(2)} € + Fee: ${commission.toFixed(2)} €)`);
      console.log(`  - Total Cost for ${ticketCount} Tickets: ${(totalTicketCost * ticketCount).toFixed(2)} €`);
      console.log("  --------------------------------------------------");
    });

  } catch (error) {
    console.error("An unexpected error occurred during test execution:");
    if (error.response) {
      console.error(`HTTP Status: ${error.response.status}`);
      console.error("Response Headers:", error.response.headers);
      console.error("Response Body:", error.response.data);
    } else {
      console.error(error.message);
    }
  }
}

testShopLive();
