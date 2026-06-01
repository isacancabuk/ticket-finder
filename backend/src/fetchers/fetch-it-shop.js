import axios from "axios";
import { normalizeError } from "../utils/normalizeError.js";
import { getITShopCredentials } from "../utils/itShopCookieProvider.js";

function getHeaders(cookie, userAgent) {
  return {
    "User-Agent": userAgent,
    Accept: "application/json, text/plain, */*",
    "Content-Type": "application/json",
    Referer: "https://shop.ticketmaster.it/",
    Origin: "https://shop.ticketmaster.it",
    Cookie: cookie,
  };
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function matchesSection(seatSection, targetSection) {
  if (!targetSection) return true;
  if (!seatSection) return false;
  const targets = targetSection
    .split(/,+/)
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean);
  return targets.some(
    (target) =>
      seatSection.toUpperCase() === target ||
      seatSection.toUpperCase().startsWith(`${target}-`) ||
      seatSection.toUpperCase().endsWith(`-${target}`)
  );
}

export async function fetchITShop({ eventId, section, minSeats = 1, maxPrice }) {
  const start = Date.now();
  const idProduct = parseInt(eventId, 10);

  let creds = await getITShopCredentials();
  let headers = getHeaders(creds.cookieString, creds.userAgent);

  try {
    // -------------------------------------------------------------------------
    // Phase 1: Sending LOAD command to get performance ID, section views & prices
    // -------------------------------------------------------------------------
    console.log(`[fetch-it-shop] Sending LOAD command for product ${idProduct}...`);
    const loadPayload = {
      idProduct: idProduct,
      cdCommand: "LOAD",
      cdApplication: "PARTNER2",
      cdLanguage: "it",
    };

    let loadRes;
    try {
      loadRes = await axios.post(
        "https://shop.ticketmaster.it/mapHandler.json",
        loadPayload,
        { headers, timeout: 15000 }
      );
    } catch (err) {
      if (err.response?.status === 403 || err.response?.status === 412) {
        console.warn(`[fetch-it-shop] 🛡️ LOAD command got HTTP ${err.response.status}. Attempting cookie self-healing...`);
        creds = await getITShopCredentials(true); // force fresh credentials
        headers = getHeaders(creds.cookieString, creds.userAgent);
        console.log("[fetch-it-shop] 🔄 Retrying LOAD command with fresh session cookies...");
        loadRes = await axios.post(
          "https://shop.ticketmaster.it/mapHandler.json",
          loadPayload,
          { headers, timeout: 15000 }
        );
      } else {
        throw err;
      }
    }

    let loadData = loadRes.data;

    // Self-healing retry if response indicates session or parsing error
    if (!loadData || loadData.cdResponseCode !== "OK") {
      console.warn(
        `[fetch-it-shop] 🛡️ LOAD command returned non-OK response code: "${loadData?.cdResponseCode || "EMPTY"}". Triggering self-healing...`
      );
      creds = await getITShopCredentials(true); // force fresh credentials
      headers = getHeaders(creds.cookieString, creds.userAgent);
      console.log("[fetch-it-shop] 🔄 Retrying LOAD command with fresh session cookies...");
      loadRes = await axios.post(
        "https://shop.ticketmaster.it/mapHandler.json",
        loadPayload,
        { headers, timeout: 15000 }
      );
      loadData = loadRes.data;

      if (!loadData || loadData.cdResponseCode !== "OK") {
        throw new Error(
          `LOAD phase failed after retry with response code: ${loadData?.cdResponseCode || "EMPTY"}`
        );
      }
    }

    const performanceInfo = loadData.performanceInfo || {};
    const idPerformance = performanceInfo.idPerformance;
    const eventName = performanceInfo.nmProduct || "Ticketmaster IT Shop Event";

    if (!idPerformance) {
      throw new Error("LOAD response missing performanceInfo.idPerformance");
    }

    // Resolve target idVenueSchemaViews that match requested section filter
    const viewList = loadData.venueSchemaViewList || [];
    const matchedViews = viewList.filter((v) => matchesSection(v.cdSection, section));

    if (matchedViews.length === 0) {
      console.log(`[fetch-it-shop] Target section "${section}" not found in event layout.`);
      const latencyMs = Date.now() - start;
      return {
        success: true,
        isAvailable: false,
        foundPrice: null,
        priceExceeded: false,
        foundSection: null,
        placesCount: 0,
        eventName,
        latencyMs,
      };
    }

    // Map all prices globally
    const productItems = loadData.productItemInfoList || [];
    const priceMap = new Map(productItems.map((p) => [p.cdPriceSection, p]));

    // Quick initial availability filter (optimization)
    const availList = loadData.venueSchemaViewAvailabilityInfoList || [];
    const placesCount = availList.reduce((sum, item) => sum + (item.qtAvail || 0), 0);
    const activeViews = [];

    for (const view of matchedViews) {
      const availObj = availList.find(
        (a) => a.idVenueSchemaView === view.idVenueSchemaView
      );
      const qtAvail = availObj ? availObj.qtAvail : 0;
      if (qtAvail > 0) {
        activeViews.push({
          idVenueSchemaView: view.idVenueSchemaView,
          cdSection: view.cdSection,
        });
      }
    }

    if (activeViews.length === 0) {
      console.log(`[fetch-it-shop] All matching sections are currently SOLD OUT.`);
      const latencyMs = Date.now() - start;
      return {
        success: true,
        isAvailable: false,
        foundPrice: null,
        priceExceeded: false,
        foundSection: null,
        placesCount,
        eventName,
        latencyMs,
      };
    }

    // -------------------------------------------------------------------------
    // Phase 2: Fetch detailed seat maps for active sections
    // -------------------------------------------------------------------------
    let matchedSeats = [];

    for (const view of activeViews) {
      console.log(
        `[fetch-it-shop] Delaying 2 seconds before requesting seat map for Section ${view.cdSection}...`
      );
      await delay(2000);

      console.log(
        `[fetch-it-shop] Sending LOADVIEW command for Section ${view.cdSection} (idVenueSchemaView: ${view.idVenueSchemaView})...`
      );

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
        idVenueSchemaView: view.idVenueSchemaView,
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
        addSeatExtraInfo: false,
      };

      let viewRes;
      try {
        viewRes = await axios.post(
          "https://shop.ticketmaster.it/mapHandler.json",
          loadViewPayload,
          { headers, timeout: 15000 }
        );
      } catch (err) {
        if (err.response?.status === 403 || err.response?.status === 412) {
          console.warn(`[fetch-it-shop] 🛡️ LOADVIEW command got HTTP ${err.response.status}. Attempting cookie self-healing...`);
          creds = await getITShopCredentials(true); // force fresh credentials
          headers = getHeaders(creds.cookieString, creds.userAgent);
          console.log("[fetch-it-shop] 🔄 Retrying LOADVIEW command with fresh session cookies...");
          viewRes = await axios.post(
            "https://shop.ticketmaster.it/mapHandler.json",
            loadViewPayload,
            { headers, timeout: 15000 }
          );
        } else {
          throw err;
        }
      }

      let viewData = viewRes.data;

      // Self-healing retry if response indicates session or parsing error
      if (!viewData || viewData.cdResponseCode !== "OK") {
        console.warn(
          `[fetch-it-shop] LOADVIEW response not OK: "${viewData?.cdResponseCode || "EMPTY"}". Triggering self-healing...`
        );
        creds = await getITShopCredentials(true); // force fresh credentials
        headers = getHeaders(creds.cookieString, creds.userAgent);
        console.log("[fetch-it-shop] 🔄 Retrying LOADVIEW command with fresh session cookies...");
        viewRes = await axios.post(
          "https://shop.ticketmaster.it/mapHandler.json",
          loadViewPayload,
          { headers, timeout: 15000 }
        );
        viewData = viewRes.data;

        if (!viewData || viewData.cdResponseCode !== "OK") {
          console.warn(
            `[fetch-it-shop] LOADVIEW request failed after retry for section ${view.cdSection}`
          );
          continue;
        }
      }

      const seats = viewData.viewInfo?.seatInfoList || [];
      const statuses = viewData.viewInfo?.seatStatusInfoList || [];

      const statusMap = new Map(statuses.map((s) => [s.idSeat, s]));

      // Identify available seats
      const availableSeats = seats.filter((s) => {
        const stat = statusMap.get(s.idSeat);
        return stat && stat.idSeatStatus === 0;
      });

      // Enrich seats with pricing
      for (const seat of availableSeats) {
        const pInfo = priceMap.get(seat.cdPriceSection);
        if (pInfo) {
          const totalCostEur = (pInfo.amPrice || 0) + (pInfo.amFee || 0);
          matchedSeats.push({
            idSeat: seat.idSeat,
            idSeatNext: seat.idSeatNext,
            section: seat.cdSection.toUpperCase(),
            row: seat.cdRow,
            seat: parseInt(seat.cdSeat, 10),
            cheapestPrice: Math.round(totalCostEur * 100), // in Cents
            priceSection: seat.cdPriceSection,
            productName: pInfo.nmProductItem,
          });
        }
      }
    }

    const latencyMs = Date.now() - start;

    // -------------------------------------------------------------------------
    // Phase 3: Evaluate adjacency and price criteria
    // -------------------------------------------------------------------------
    let isAvailable = false;
    let foundPrice = null;
    let priceExceeded = false;
    const foundSectionsSet = new Set();

    // Group matching seats by section and row
    const groupedSeats = {};
    for (const seat of matchedSeats) {
      const key = `${seat.section}_${seat.row}`;
      if (!groupedSeats[key]) {
        groupedSeats[key] = [];
      }
      groupedSeats[key].push(seat);
    }

    // Filter to runs of adjacent seats using pointers
    const validSeatsInBudget = [];
    const validSeatsOverBudget = [];
    const availLookup = new Map(matchedSeats.map((s) => [s.idSeat, s]));

    for (const seat of matchedSeats) {
      let currentGroup = [seat];
      let currentSeat = seat;

      // Follow next pointers to build the adjacency chain
      while (currentGroup.length < minSeats) {
        const nextId = currentSeat.idSeatNext;
        if (nextId && availLookup.has(nextId)) {
          const nextSeat = availLookup.get(nextId);
          if (nextSeat.row === seat.row) {
            currentGroup.push(nextSeat);
            currentSeat = nextSeat;
          } else {
            break;
          }
        } else {
          break;
        }
      }

      if (currentGroup.length === minSeats) {
        // Evaluate budget constraint for the entire group
        const groupPrice = currentGroup[0].cheapestPrice; // Category price
        const isUnderBudget = !maxPrice || groupPrice <= maxPrice;

        if (isUnderBudget) {
          currentGroup.forEach((s) => validSeatsInBudget.push(s));
        } else {
          currentGroup.forEach((s) => validSeatsOverBudget.push(s));
        }
      }
    }

    if (validSeatsInBudget.length > 0) {
      isAvailable = true;

      // Find cheapest price within budget
      for (const seat of validSeatsInBudget) {
        if (foundPrice === null || seat.cheapestPrice < foundPrice) {
          foundPrice = seat.cheapestPrice;
        }
      }

      // Collect sections matching the cheapest price
      for (const seat of validSeatsInBudget) {
        if (seat.cheapestPrice === foundPrice) {
          foundSectionsSet.add(seat.section);
        }
      }
    } else if (validSeatsOverBudget.length > 0) {
      priceExceeded = true;

      // Find cheapest price over budget
      for (const seat of validSeatsOverBudget) {
        if (foundPrice === null || seat.cheapestPrice < foundPrice) {
          foundPrice = seat.cheapestPrice;
        }
      }

      // Collect sections matching the cheapest price
      for (const seat of validSeatsOverBudget) {
        if (seat.cheapestPrice === foundPrice) {
          foundSectionsSet.add(seat.section);
        }
      }
    }

    let foundSection = null;
    if (foundSectionsSet.size > 0) {
      foundSection = Array.from(foundSectionsSet).join(", ");
    }

    return {
      success: true,
      isAvailable,
      foundPrice,
      priceExceeded,
      foundSection,
      placesCount,
      eventName,
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    const normalized = normalizeError(err);
    return {
      success: false,
      errorMessage: `${normalized.category}: ${normalized.message}`,
      errorCategory: normalized.category,
      httpStatus: normalized.httpStatus,
      responseBody: normalized.responseBody,
      retryable: normalized.retryable,
      latencyMs,
    };
  }
}
