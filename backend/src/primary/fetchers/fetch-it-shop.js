import axios from "axios";
import { normalizeError } from "../utils/normalizeError.js";
import { getITShopCredentials } from "../utils/itShopCookieProvider.js";
import { memoRequest } from "../utils/shortCache.js";

const MAP_HANDLER_URL = "https://shop.ticketmaster.it/mapHandler.json";

// Aynı etkinliğin sorguları (grup) LOAD / LOADVIEW yanıtlarını 30 sn paylaşır.
// Yalnızca "OK" yanıtlar cache'lenir; hata ve oturum sorunları her sorguda yeniden denenir.
async function cachedMapHandlerPost(payload, config) {
  const key = `itshop:${payload.cdApplication}:${payload.idProduct}:${payload.cdCommand}:${payload.idPerformance ?? ""}:${payload.idVenueSchemaView ?? ""}`;
  const { value, cached } = await memoRequest(key, () => axios.post(MAP_HANDLER_URL, payload, config), {
    keep: (res) => res?.data?.cdResponseCode === "OK",
  });
  return { res: value, fromCache: cached };
}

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

export async function fetchITShop({ eventId, section, minSeats = 1, maxPrice, eventUrl }) {
  const start = Date.now();
  const idProduct = parseInt(eventId, 10);

  // Directly delegate to HTML parsing mode if it is a category/HTML-only event URL
  if (eventUrl && eventUrl.includes("/tickets/")) {
    console.log(`[SCRAPER-IT-SHOP] 📝 Event detected as HTML-only (category page). Delegating directly to fetchITShopFromHTML...`);
    return fetchITShopFromHTML({ eventId, section, minSeats, maxPrice, eventUrl });
  }

  // Parse cdApplication from eventUrl
  let cdApplication = "PARTNER2";
  if (eventUrl && eventUrl.includes("/partner/")) {
    cdApplication = "PARTNER0";
  }

  let creds = await getITShopCredentials(cdApplication, eventUrl);
  let headers = {
    "User-Agent": creds.userAgent,
    Accept: "application/json, text/plain, */*",
    "Content-Type": "application/json",
    Referer: eventUrl || "https://shop.ticketmaster.it/",
    Origin: "https://shop.ticketmaster.it",
    Cookie: creds.cookieString,
  };

  // Aynı istek döngüsünde birden fazla force-refresh önleyici
  let selfHealingUsed = false;

  try {
    // -------------------------------------------------------------------------
    // Phase 1: Sending LOAD command to get performance ID, section views & prices
    // -------------------------------------------------------------------------
    console.log(`[SCRAPER-IT-SHOP] Sending LOAD command for product ${idProduct}...`);
    const loadPayload = {
      idProduct: idProduct,
      idProductItem: null,
      idProductItemSel: null,
      idPerformance: null,
      cdCommand: "LOAD",
      cdApplication: cdApplication,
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

    let loadRes;
    try {
      ({ res: loadRes } = await cachedMapHandlerPost(loadPayload, { headers, timeout: 15000 }));
    } catch (err) {
      if ((err.response?.status === 403 || err.response?.status === 412) && !selfHealingUsed) {
        console.warn(`[SCRAPER-IT-SHOP] 🛡️ LOAD command got HTTP ${err.response.status}. Attempting cookie self-healing...`);
        selfHealingUsed = true;
        creds = await getITShopCredentials(cdApplication, eventUrl, true); // force fresh credentials
        headers = {
          "User-Agent": creds.userAgent,
          Accept: "application/json, text/plain, */*",
          "Content-Type": "application/json",
          Referer: eventUrl || "https://shop.ticketmaster.it/",
          Origin: "https://shop.ticketmaster.it",
          Cookie: creds.cookieString,
        };
        console.log("[SCRAPER-IT-SHOP] 🔄 Retrying LOAD command with fresh session cookies...");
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

    // Self-healing: retry with fresh cookies if LOAD returns ANY non-OK response.
    // The mapHandler API can return various error codes (SESSION_EXPIRED, SESSION_INVALID,
    // INTERNAL, etc.) when the session/cookie is invalid or expired. All of these warrant
    // a cookie refresh attempt before giving up.
    if ((!loadData || loadData.cdResponseCode !== "OK") && !selfHealingUsed) {
      const failCode = loadData?.cdResponseCode || "EMPTY";
      console.warn(
        `[SCRAPER-IT-SHOP] 🛡️ LOAD command returned non-OK code: "${failCode}". Triggering cookie self-healing...`
      );
      selfHealingUsed = true;
      creds = await getITShopCredentials(cdApplication, eventUrl, true); // force fresh credentials
      headers = {
        "User-Agent": creds.userAgent,
        Accept: "application/json, text/plain, */*",
        "Content-Type": "application/json",
        Referer: eventUrl || "https://shop.ticketmaster.it/",
        Origin: "https://shop.ticketmaster.it",
        Cookie: creds.cookieString,
      };
      console.log("[SCRAPER-IT-SHOP] 🔄 Retrying LOAD command with fresh session cookies...");
      loadRes = await axios.post(
        "https://shop.ticketmaster.it/mapHandler.json",
        loadPayload,
        { headers, timeout: 15000 }
      );
      loadData = loadRes.data;
    }

    if (!loadData || loadData.cdResponseCode !== "OK") {
      const responseCode = loadData?.cdResponseCode || "EMPTY";
      // Only fall back to HTML for /tickets/ pages (which have HTML table structure).
      // Partner pages (/partner/) are map-based and have NO HTML tables, so HTML parsing always fails.
      if (eventUrl && eventUrl.includes("/tickets/")) {
        console.warn(
          `[SCRAPER-IT-SHOP] mapHandler LOAD phase did not return OK (received: "${responseCode}"). ` +
          `Attempting seamless HTML parsing fallback for /tickets/ page...`
        );
        return fetchITShopFromHTML({ eventId, section, minSeats, maxPrice, eventUrl });
      }
      // For partner pages, propagate error so scheduler can retry with fresh cookies
      throw new Error(`mapHandler LOAD returned "${responseCode}" — session may be expired or invalid`);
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
      console.log(`[SCRAPER-IT-SHOP] Target section "${section}" not found in event layout.`);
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
      console.log(`[SCRAPER-IT-SHOP] All matching sections are currently SOLD OUT.`);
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
        `[SCRAPER-IT-SHOP] Sending LOADVIEW command for Section ${view.cdSection} (idVenueSchemaView: ${view.idVenueSchemaView})...`
      );

      const loadViewPayload = {
        idProduct: idProduct,
        idProductItem: null,
        idProductItemSel: null,
        idPerformance: idPerformance,
        cdCommand: "LOADVIEW",
        cdApplication: cdApplication,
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
        let viewFromCache;
        ({ res: viewRes, fromCache: viewFromCache } = await cachedMapHandlerPost(loadViewPayload, { headers, timeout: 15000 }));
        // Hız beklemesi yalnızca gerçekten istek atıldıysa (sonraki bölüm isteğinden önce)
        if (!viewFromCache) await delay(2000);
      } catch (err) {
        if ((err.response?.status === 403 || err.response?.status === 412) && !selfHealingUsed) {
          console.warn(`[SCRAPER-IT-SHOP] 🛡️ LOADVIEW command got HTTP ${err.response.status}. Attempting cookie self-healing...`);
          selfHealingUsed = true;
          creds = await getITShopCredentials(cdApplication, eventUrl, true); // force fresh credentials
          headers = {
            "User-Agent": creds.userAgent,
            Accept: "application/json, text/plain, */*",
            "Content-Type": "application/json",
            Referer: eventUrl || "https://shop.ticketmaster.it/",
            Origin: "https://shop.ticketmaster.it",
            Cookie: creds.cookieString,
          };
          console.log("[SCRAPER-IT-SHOP] 🔄 Retrying LOADVIEW command with fresh session cookies...");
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

      // Self-healing: retry with fresh cookies on any non-OK LOADVIEW response
      if ((!viewData || viewData.cdResponseCode !== "OK") && !selfHealingUsed) {
        const failCode = viewData?.cdResponseCode || "EMPTY";
        console.warn(
          `[SCRAPER-IT-SHOP] 🛡️ LOADVIEW returned non-OK code: "${failCode}". Triggering cookie self-healing...`
        );
        selfHealingUsed = true;
        creds = await getITShopCredentials(cdApplication, eventUrl, true); // force fresh credentials
        headers = {
          "User-Agent": creds.userAgent,
          Accept: "application/json, text/plain, */*",
          "Content-Type": "application/json",
          Referer: eventUrl || "https://shop.ticketmaster.it/",
          Origin: "https://shop.ticketmaster.it",
          Cookie: creds.cookieString,
        };
        console.log("[SCRAPER-IT-SHOP] 🔄 Retrying LOADVIEW command with fresh session cookies...");
        viewRes = await axios.post(
          "https://shop.ticketmaster.it/mapHandler.json",
          loadViewPayload,
          { headers, timeout: 15000 }
        );
        viewData = viewRes.data;
      }

      if (!viewData || viewData.cdResponseCode !== "OK") {
        console.warn(
          `[SCRAPER-IT-SHOP] LOADVIEW request failed for section ${view.cdSection} with response code: ${viewData?.cdResponseCode || "EMPTY"}`
        );
        continue;
      }

      const seats = viewData.viewInfo?.seatInfoList || [];
      const statuses = viewData.viewInfo?.seatStatusInfoList || [];
      const statusMap = new Map(statuses.map((s) => [s.idSeat, s]));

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

/**
 * HTML Parsing Fallback Mode: fetches raw HTML of the event page and parses
 * available ticket categories, prices, and availability directly from the server-rendered markup.
 */
export async function fetchITShopFromHTML({ eventId, section, minSeats = 1, maxPrice, eventUrl }) {
  const start = Date.now();

  // Parse cdApplication from eventUrl
  let cdApplication = "PARTNER2";
  if (eventUrl && eventUrl.includes("/partner/")) {
    cdApplication = "PARTNER0";
  }

  // IMPORTANT: For /tickets/ pages, use the COMMON cookie pool (harvested from partner pages)
  // instead of creating per-event cookies. Incapsula issues fresh JS challenges for each new
  // event-specific cookie, but partner-page cookies are domain-wide and work for /tickets/ too.
  const cookieUrl = (eventUrl && eventUrl.includes("/tickets/")) ? null : eventUrl;

  /**
   * Detects whether the HTML response is an Incapsula block/challenge page.
   * Catches both:
   * - JS Challenge pages (small HTML with _Incapsula_Resource script, no real content)
   * - Block pages (contain "Incapsula" + "incident_id")
   */
  function isIncapsulaResponse(html) {
    if (!html || typeof html !== "string") return { blocked: true, reason: "invalid_response" };
    if (html.includes("_Incapsula_Resource")) return { blocked: true, reason: "js_challenge" };
    if (html.includes("Incapsula") && html.includes("incident_id")) return { blocked: true, reason: "incident_block" };
    if (html.includes("Request unsuccessful") && html.includes("Incapsula")) return { blocked: true, reason: "request_unsuccessful" };
    if (html.length < 500 && !html.includes("<tr") && !html.includes("<table")) return { blocked: true, reason: "empty_shell" };
    return { blocked: false, reason: null };
  }

  let creds = await getITShopCredentials(cdApplication, cookieUrl);
  let headers = {
    "User-Agent": creds.userAgent,
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
    "Accept-Language": "it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7",
    Referer: eventUrl || "https://shop.ticketmaster.it/",
    Origin: "https://shop.ticketmaster.it",
    Cookie: creds.cookieString,
  };

  try {
    console.log(`[fetch-it-shop-html] Fetching HTML content for category-based event: ${eventUrl}...`);
    
    let html = null;
    const MAX_FETCH_ATTEMPTS = 3;
    
    for (let attempt = 1; attempt <= MAX_FETCH_ATTEMPTS; attempt++) {
      let htmlRes;
      try {
        htmlRes = await axios.get(eventUrl, { headers, timeout: 15000 });
      } catch (err) {
        if (err.response?.status === 403 || err.response?.status === 412) {
          console.warn(`[fetch-it-shop-html] 🛡️ HTML fetch got HTTP ${err.response.status} (attempt ${attempt}/${MAX_FETCH_ATTEMPTS}). Attempting cookie self-healing...`);
          creds = await getITShopCredentials(cdApplication, cookieUrl, true);
          headers.Cookie = creds.cookieString;
          headers["User-Agent"] = creds.userAgent;
          if (attempt < MAX_FETCH_ATTEMPTS) continue;
          throw err;
        } else {
          throw err;
        }
      }

      const rawHtml = htmlRes.data;
      if (typeof rawHtml !== "string") {
        throw new Error("HTML response is not a valid string");
      }

      // Check if we got blocked by Incapsula/Imperva (JS challenge or block page)
      const blockCheck = isIncapsulaResponse(rawHtml);
      if (blockCheck.blocked) {
        console.warn(`[fetch-it-shop-html] 🛡️ Incapsula block detected (reason: ${blockCheck.reason}, html_length: ${rawHtml.length}, attempt ${attempt}/${MAX_FETCH_ATTEMPTS}). Triggering cookie self-healing...`);
        creds = await getITShopCredentials(cdApplication, cookieUrl, true);
        headers.Cookie = creds.cookieString;
        headers["User-Agent"] = creds.userAgent;
        if (attempt < MAX_FETCH_ATTEMPTS) {
          // Short delay before retry to let new cookies propagate
          await new Promise((r) => setTimeout(r, 2000));
          continue;
        }
        throw new Error(`HTML fetch blocked by Incapsula (reason: ${blockCheck.reason}) even after ${MAX_FETCH_ATTEMPTS} cookie refresh attempts.`);
      }

      // If we got here, the HTML is valid
      html = rawHtml;
      if (attempt > 1) {
        console.log(`[fetch-it-shop-html] ✅ Successfully fetched real HTML content on attempt ${attempt}.`);
      }
      break;
    }

    // Extract eventName from GTM/digitalData or <title>
    let eventName = "Ticketmaster IT Event";
    const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
    if (titleMatch) {
      eventName = titleMatch[1].replace(/\s*Tickets\s*\|\s*Ticketmaster\s*/gi, "").trim();
      // Keep only first part of event title before pipe
      eventName = eventName.split("|")[0].trim();
    }

    // Regex to find all ticket type rows: <tr class="tr-1-2"> ... </tr>
    const trRegex = /<tr class="tr-1-2">([\s\S]*?)<\/tr>/g;
    let match;
    const categories = [];

    while ((match = trRegex.exec(html)) !== null) {
      const block = match[1];

      // Extract Name
      const nameMatch = block.match(/<h3 class="text_h4">([\s\S]*?)<\/h3>/i);
      if (!nameMatch) continue;
      
      let name = nameMatch[1].replace(/<[^>]*>/g, "").trim();
      // Remove newline/br descriptions and keep clean category title
      name = name.split(/\r?\n|<br\s*\/?>/i)[0].trim();

      // Extract Price
      const priceMatch = block.match(/(\d+(?:\.\d+)?)\s* *€/);
      let priceCents = null;
      if (priceMatch) {
        priceCents = Math.round(parseFloat(priceMatch[1]) * 100);
      }

      // Extract Availability & Quantity
      const isUnavailable = block.includes("Currently not available") || block.includes("non disponibile");
      const hasSelect = block.includes("<select") || block.includes("idProductItemQta");
      const hasBuyBtn = block.includes("Buy Ticket") || block.includes("Acquista Biglietto") || block.includes("class=\"link_1\"");
      const isAvailable = !isUnavailable && (hasSelect || hasBuyBtn);

      let qty = 0;
      if (isAvailable) {
        const maxQtyMatch = block.match(/qtQtyMax="(\d+)"/i);
        if (maxQtyMatch) {
          qty = parseInt(maxQtyMatch[1], 10);
        } else {
          // Fallback: parse all option tags to find the highest value
          const optionRegex = /<option\s+value="(\d+)"/gi;
          let optMatch;
          let maxVal = 0;
          while ((optMatch = optionRegex.exec(block)) !== null) {
            const val = parseInt(optMatch[1], 10);
            if (val > maxVal) maxVal = val;
          }
          qty = maxVal > 0 ? maxVal : 6; // default to 6 if direct link buy button (package)
        }
      }

      categories.push({
        name,
        priceCents,
        isAvailable,
        qty
      });
    }

    console.log(`[fetch-it-shop-html] Parsed ${categories.length} ticket categories from HTML.`);

    if (categories.length === 0) {
      throw new Error("Could not parse any ticket categories from the HTML content.");
    }

    // -------------------------------------------------------------------------
    // Evaluate Availability and Budget limits
    // -------------------------------------------------------------------------
    let isAvailable = false;
    let foundPrice = null;
    let priceExceeded = false;
    const foundSectionsSet = new Set();

    const matchesSectionFilter = (catName) => {
      if (!section) return true;
      const targets = section.split(/,+/).map((t) => t.trim().toUpperCase()).filter(Boolean);
      const cleanCat = catName.toUpperCase();

      return targets.some((target) => {
        if (cleanCat === target) return true;

        // If target is single letter or short code (length <= 2), use strict boundary check to avoid sub-word matching (like S in Settore)
        if (target.length <= 2) {
          const regex = new RegExp(`(?:^|[^A-Z0-9°])${target}(?:$|[^A-Z0-9°])`);
          return regex.test(cleanCat);
        }

        // For longer descriptors, check substring inclusion
        return cleanCat.includes(target);
      });
    };

    const matchedCats = categories.filter((c) => matchesSectionFilter(c.name));

    // Calculate placesCount as the sum of available quantities of matched categories
    let placesCount = 0;
    for (const cat of matchedCats) {
      if (cat.isAvailable) {
        placesCount += cat.qty;
      }
    }

    if (matchedCats.length === 0) {
      console.log(`[fetch-it-shop-html] Target section "${section}" not found in event categories.`);
      return {
        success: true,
        isAvailable: false,
        foundPrice: null,
        priceExceeded: false,
        foundSection: null,
        placesCount: 0,
        eventName,
        latencyMs: Date.now() - start,
      };
    }

    // Evaluate budget and availability
    const availableCats = matchedCats.filter((c) => c.isAvailable);
    const availableUnderBudget = availableCats.filter((c) => c.priceCents !== null && (!maxPrice || c.priceCents <= maxPrice));

    if (availableUnderBudget.length > 0) {
      isAvailable = true;
      // Get cheapest price under budget
      for (const cat of availableUnderBudget) {
        if (foundPrice === null || cat.priceCents < foundPrice) {
          foundPrice = cat.priceCents;
        }
      }
      // Collect matching categories with cheapest price
      for (const cat of availableUnderBudget) {
        if (cat.priceCents === foundPrice) {
          foundSectionsSet.add(cat.name);
        }
      }
    } else if (availableCats.length > 0) {
      // Tickets are available but they all exceed the budget
      priceExceeded = true;
      for (const cat of availableCats) {
        if (cat.priceCents !== null && (foundPrice === null || cat.priceCents < foundPrice)) {
          foundPrice = cat.priceCents;
        }
      }
      for (const cat of availableCats) {
        if (cat.priceCents === foundPrice) {
          foundSectionsSet.add(cat.name);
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
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    const normalized = normalizeError(err);
    return {
      success: false,
      errorMessage: `${normalized.category}: ${normalized.message}`,
      errorCategory: normalized.category,
      httpStatus: normalized.httpStatus,
      responseBody: normalized.responseBody,
      retryable: normalized.retryable,
      latencyMs: Date.now() - start,
    };
  }
}
