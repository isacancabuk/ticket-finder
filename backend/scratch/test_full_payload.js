import axios from "axios";
import { getITShopCredentials } from "../src/utils/itShopCookieProvider.js";

function getHeaders(cookie, userAgent) {
  return {
    "User-Agent": userAgent,
    Accept: "application/json, text/plain, */*",
    "Content-Type": "application/json",
    Referer: "https://shop.ticketmaster.it/partner/bruno-mars-the-romantic-tour_spm_15471.html",
    Origin: "https://shop.ticketmaster.it",
    Cookie: cookie,
  };
}

async function testFullPayload() {
  const creds = await getITShopCredentials();
  const headers = getHeaders(creds.cookieString, creds.userAgent);

  const fullPayload = {
    idProduct: 15471,
    idProductItem: null,
    idProductItemSel: null,
    idPerformance: null,
    cdCommand: "LOAD",
    cdApplication: "PARTNER0",
    cdLanguage: "it",
    cdFilter: "",
    cdValuta: null,
    mapMode: null,
    idHold: null,
    idHoldCode: null,
    cdDelivery: null,
    cdCard: null,
    cdCardCode: null,
    idVenueSchemaView: null,
    idSeat: null,
    idSeats: null,
    cdPriceSection: null,
    cdSection: null,
    qtSeats: null,
    seatSelectionInfos: null,
    isJoinedSeats: null,
    isLoadSeats: null,
    isSeason: false,
    isFiscal: null,
    idTicketNumberSeasonFreeTurn: null,
    idHoldCodeTo: null,
    seatInfoSelectedList: null,
    cdHoldCodeAlias: null
  };

  try {
    const res = await axios.post(
      "https://shop.ticketmaster.it/mapHandler.json",
      fullPayload,
      { headers, timeout: 15000 }
    );
    console.log("Full Payload Response Status:", res.status);
    console.log("Response Code:", res.data?.cdResponseCode);
    console.log("Response Description:", res.data?.cdResponseDescription);
    if (res.data?.cdResponseCode === "OK") {
      console.log("Event Name:", res.data?.performanceInfo?.nmProduct);
      console.log("Sections count:", res.data?.venueSchemaViewList?.length || 0);
    }
  } catch (err) {
    console.error("Error:", err.message);
  }
}

testFullPayload();
