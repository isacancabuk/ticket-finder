import { convert } from "../../shared/fxService.js";
import {
  getViagogoHeaders,
  updateViagogoCookiesFromResponse,
} from "../shared/viagogoCookieStore.js";
import { refreshViagogoCookies } from "../shared/viagogoHarvester.js";

/** HTTP statuses returned when DataDome / AWS WAF blocks the request */
const BLOCKED_STATUSES = new Set([401, 403, 405, 429]);

/** Cache for venueConfigurations: eventId -> { sectionIdMap, ticketClassIdMap, venueConfig } */
const venueConfigCache = new Map();

/**
 * Sleep helper
 */
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Extract short event ID (e.g. "E-159995118" or "159995118") from URL.
 */
function extractEventId(eventUrl) {
  if (!eventUrl) return null;
  const m = eventUrl.match(/E-(\d+)/i) || eventUrl.match(/\/event\/(\d+)/i);
  return m ? m[1] : null;
}

/**
 * Section matching logic for Viagogo listing items.
 * Handles "SECTION 104" vs "104" and flexible substring/prefix matching.
 */
function matchesSection(itemSection, targetSections) {
  if (!targetSections || targetSections.length === 0) return true;
  const itemUpper = (itemSection || "").toUpperCase().trim();
  if (!itemUpper) return false;

  for (const target of targetSections) {
    if (itemUpper === target) return true;
    if (containsAsSegment(itemUpper, target)) return true;

    // Handle "SECTION 104" vs "104"
    const targetClean = target.replace(/^(SECTION|SECTOR|BLOCK|VAK)\s+/, "").trim();
    const itemClean = itemUpper.replace(/^(SECTION|SECTOR|BLOCK|VAK)\s+/, "").trim();
    if (targetClean && (itemUpper === targetClean || containsAsSegment(itemUpper, targetClean))) return true;
    if (itemClean && (target === itemClean || (containsAsSegment(target, itemClean) && itemClean.length >= targetClean.length))) return true;
  }

  return false;
}

/**
 * Resolve target section names to Viagogo sectionIds and ticketClassIds from venueConfiguration.
 */
/**
 * Check if str contains sub as a whole word/segment (not as a substring of a longer word).
 * E.g. "PARKETT 1 MITTE" containsWord "PARKETT 1 MITTE" → true
 *      "SECTION 1045" containsWord "104" → false
 */
function containsAsSegment(str, sub) {
  if (str === sub) return true;
  const idx = str.indexOf(sub);
  if (idx === -1) return false;
  const before = idx > 0 ? str[idx - 1] : " ";
  const after = idx + sub.length < str.length ? str[idx + sub.length] : " ";
  // Must be bounded by space, start/end, or non-alphanumeric
  return !/[A-Z0-9]/i.test(before) && !/[A-Z0-9]/i.test(after);
}

export function resolveSectionsFromVenueConfig(targetSections, venueConfig) {
  if (!targetSections || !venueConfig || typeof venueConfig !== "object") {
    return { sectionIds: [], ticketClassIds: [] };
  }

  const sectionIds = new Set();
  const ticketClassIds = new Set();

  for (const entry of Object.values(venueConfig)) {
    if (!entry.sectionName || !entry.sectionId) continue;
    const secNameUpper = String(entry.sectionName).toUpperCase().trim();

    for (const target of targetSections) {
      const targetClean = target.replace(/^(SECTION|SECTOR|BLOCK|VAK)\s+/, "").trim();
      const secClean = secNameUpper.replace(/^(SECTION|SECTOR|BLOCK|VAK)\s+/, "").trim();

      // Exact match (highest priority)
      if (secNameUpper === target || secClean === targetClean) {
        sectionIds.add(entry.sectionId);
        if (entry.ticketClassId) ticketClassIds.add(entry.ticketClassId);
        continue;
      }

      // venueConfig name contains target as a whole segment
      if (containsAsSegment(secNameUpper, target) || containsAsSegment(secClean, targetClean)) {
        sectionIds.add(entry.sectionId);
        if (entry.ticketClassId) ticketClassIds.add(entry.ticketClassId);
        continue;
      }

      // Reverse: target contains venueConfig name, but ONLY if venue name is at least as long
      // This prevents generic short names like "PARKETT" matching specific "PARKETT 1 MITTE"
      if (containsAsSegment(target, secClean) && secClean.length >= targetClean.length) {
        sectionIds.add(entry.sectionId);
        if (entry.ticketClassId) ticketClassIds.add(entry.ticketClassId);
      }
    }
  }

  return {
    sectionIds: Array.from(sectionIds),
    ticketClassIds: Array.from(ticketClassIds),
  };
}

/**
 * Fetch Viagogo event listings for a specific quantity and section filter.
 * Uses the official POST /IndexSh API with automatic fallback to GET HTML.
 *
 * @param {string} eventUrl - Viagogo event URL
 * @param {number} quantity - Ticket quantity to check
 * @param {Array<number|string>} sectionIds - Resolved section IDs (optional)
 * @param {Array<number|string>} ticketClassIds - Resolved ticket class IDs (optional)
 * @param {number} [page] - 1'den başlar
 * @param {object} [opts]
 * @param {boolean} [opts.estimatedFees=true]
 * @param {boolean} [opts.pageInUrl=false] - 2. ve sonraki sayfalarda sayfa numarasını URL'ye yaz (`?page=N`) ve
 *   `currency` parametresini gönderme. Aksi hâlde site 301 ile yönlendiriyor, istek GET'e dönüyor ve hep 1. sayfanın
 *   HTML'i geliyor (2026-12-07 doğrulandı). 1. sayfa değişmez (kategori adları yalnızca HTML yanıtta var).
 *   Yalnızca listing pricing kullanır; Secondary'nin davranışı değişmesin diye varsayılan kapalı.
 * @returns {Promise<{items: Array, buyerCurrency: string|null, venueConfig: object|null, totalCount: number, availableTickets: number|null}>}
 */
// Cache for resolved short URL paths (short URL → full pathname)
const resolvedUrlPaths = new Map();

/**
 * Normalize any Viagogo URL (viagogo.nl, viagogo.com, /E-xxx, etc.)
 * to an equivalent stubhub.com event URL.
 */
function normalizeToStubhubUrl(eventUrl) {
  if (!eventUrl) return eventUrl;
  const eventId = extractEventId(eventUrl);
  if (eventId) {
    // If it's already a full stubhub.com URL with SEO slug, keep its pathname
    try {
      const parsed = new URL(eventUrl);
      if (parsed.hostname.includes("stubhub.com") && parsed.pathname.includes("/event/")) {
        return eventUrl;
      }
    } catch {}
    return `https://www.stubhub.com/event/${eventId}`;
  }
  return eventUrl;
}

function extractSearchQueryFromUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    const segments = u.pathname.split("/").filter(Boolean);
    const eIdx = segments.findIndex((s) => /^E-\d+$/i.test(s));
    if (eIdx > 0) {
      const targetSeg = segments[eIdx - 1];
      const cleaned = targetSeg
        .replace(/(-Kaartjes|-Tickets|-billets|-tickets)/gi, "")
        .replace(/-/g, " ")
        .trim();
      if (cleaned.length > 2) return cleaned;
    }
  } catch {}
  return "";
}

async function resolveStubhubSeoPath(eventId, origUrlStr = "") {
  const keyword = extractSearchQueryFromUrl(origUrlStr);
  const query = keyword ? encodeURIComponent(keyword) : eventId;
  const searchUrl = `https://www.stubhub.com/search?q=${query}`;
  try {
    const res = await fetch(searchUrl, {
      headers: getViagogoHeaders({
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      }),
    });
    updateViagogoCookiesFromResponse(res);
    if (res.ok) {
      const html = await res.text();
      const scriptMatch = html.match(/<script\s+id=["']index-data["'][^>]*>([\s\S]*?)<\/script>/i);
      if (scriptMatch) {
        const data = JSON.parse(scriptMatch[1]);
        const items = data.eventGrids?.["0"]?.items || data.performerGridSurface?.primaryCountryGrid?.items || [];
        const match = items.find((x) => String(x.eventId) === String(eventId));
        if (match && match.url) {
          const path = new URL(match.url, "https://www.stubhub.com").pathname;
          return path;
        }
      }
    }
  } catch (err) {
    console.warn(`[viagogo] Search-based SEO resolution failed: ${err.message}`);
  }
  return null;
}

export async function fetchQuantityPage(eventUrl, quantity, sectionIds = [], ticketClassIds = [], page = 1, { estimatedFees = true, pageInUrl = false } = {}) {
  const targetUrlStr = normalizeToStubhubUrl(eventUrl);
  const url = new URL(targetUrlStr);

  // Clean out tracking/session params that can interfere with API
  const TRACKING_PARAMS = ["qid", "iid", "index", "ut", "backUrl", "lt", "lg"];
  for (const p of TRACKING_PARAMS) {
    url.searchParams.delete(p);
  }

  // Resolve short event URL (/event/xxx or /E-xxx) to full SEO pathname before POSTing.
  // StubHub/Viagogo API silently IGNORES section/ticketClass filters on short URLs!
  if (/^\/(event\/\d+|E-\d+)\/?$/i.test(url.pathname)) {
    const origShortPath = url.pathname.replace(/\/$/, "");
    const cacheKey = `${url.origin}${origShortPath}`;
    if (!resolvedUrlPaths.has(cacheKey)) {
      const eventId = extractEventId(eventUrl);
      try {
        const headRes = await fetch(`${url.origin}${origShortPath}`, {
          method: "GET",
          redirect: "manual",
          headers: getViagogoHeaders({
            Accept: "text/html,application/xhtml+xml",
          }),
        });
        updateViagogoCookiesFromResponse(headRes);
        const loc = headRes.headers.get("location");
        if (loc) {
          const resolvedPath = new URL(loc, url.origin).pathname;
          resolvedUrlPaths.set(cacheKey, resolvedPath);
          console.log(`[viagogo] 🔗 StubHub short URL resolved via redirect: ${origShortPath} → ${resolvedPath}`);
        }
      } catch (err) {
        console.warn(`[viagogo] ⚠ StubHub URL resolution failed: ${err.message}`);
      }

      // Fallback: If redirect returned 403 or no location, resolve via StubHub public search
      if (!resolvedUrlPaths.has(cacheKey) && eventId) {
        const searchPath = await resolveStubhubSeoPath(eventId, eventUrl);
        if (searchPath) {
          resolvedUrlPaths.set(cacheKey, searchPath);
          console.log(`[viagogo] 🔗 StubHub short URL resolved via search: ${origShortPath} → ${searchPath}`);
        }
      }
    }
    if (resolvedUrlPaths.has(cacheKey)) {
      url.pathname = resolvedUrlPaths.get(cacheKey);
    }
  }

  url.searchParams.set("quantity", String(quantity));
  url.searchParams.set("estimatedFees", "true");
  // pageInUrl ile 2. ve sonraki sayfalar JSON olarak istenir: `currency` URL'de olunca site 301 ile onu çıkaran adrese
  // yönlendiriyor, POST GET'e dönüyor ve hep 1. sayfanın HTML'i geliyor (2026-12-07). EUR cookie ve gövdeden gidiyor.
  const jsonPage = pageInUrl && page > 1;
  if (!jsonPage) url.searchParams.set("currency", "EUR");

  const secStr = sectionIds.length > 0 ? sectionIds.join(",") : "";
  const tcStr = ticketClassIds.length > 0 ? ticketClassIds.join(",") : "";

  url.searchParams.set("sections", secStr);
  url.searchParams.set("ticketClasses", tcStr);
  url.searchParams.set("rows", "");
  url.searchParams.set("seats", "");
  url.searchParams.set("seatTypes", "");
  url.searchParams.set("listingQty", "");
  url.searchParams.set("sortBy", "NEWPRICE");
  url.searchParams.set("sortDirection", "0");
  if (jsonPage) url.searchParams.set("page", String(page));

  const payload = {
    BetterValueTickets: true,
    BuyerCurrencyCode: "EUR",
    CurrencyCode: "EUR",
    CurrentPage: page,
    EstimatedFees: estimatedFees,
    ExcludeSoldListings: false,
    Favorites: false,
    HasFlexiblePricing: false,
    HideDuplicateTicketsV2: false,
    InstantDelivery: false,
    IsDirectFromPaidSearch: false,
    IsInitialQuantityChange: false,
    ListingNotes: "",
    Method: "IndexSh",
    NewListingsOnly: false,
    PageSize: 10,
    PriceDropListingsOnly: false,
    PriceOption: "",
    PriceRange: "",
    Quantity: quantity,
    RemoveObstructedView: false,
    Rows: "",
    SeatTypes: "",
    Seats: "",
    Sections: secStr,
    ShowAllTickets: true,
    SortBy: "NEWPRICE",
    SortDirection: 0,
    TicketClasses: tcStr,
  };

  // 1. Primary Strategy: POST /IndexSh API
  try {
    const postHeaders = getViagogoHeaders({
      "Content-Type": "application/json",
      Accept: "application/json, text/plain, */*",
      Referer: url.toString(),
      Origin: url.origin,
    });

    const res = await fetch(url.toString(), {
      method: "POST",
      headers: postHeaders,
      body: JSON.stringify(payload),
    });

    updateViagogoCookiesFromResponse(res);

    // Cache resolved URL path from redirect (short /event/xxx or /E-xxx → full path)
    if (res.url) {
      try {
        const finalUrl = new URL(res.url);
        const origPath = new URL(targetUrlStr).pathname.replace(/\/$/, "");
        if (finalUrl.pathname !== origPath && /^\/(event\/\d+|E-\d+)\/?$/i.test(origPath)) {
          const cacheKey = `${finalUrl.origin}${origPath}`;
          if (!resolvedUrlPaths.has(cacheKey)) {
            resolvedUrlPaths.set(cacheKey, finalUrl.pathname);
            console.log(`[viagogo] Short URL resolved from POST redirect: ${finalUrl.pathname}`);
          }
        }
      } catch { /* ignore URL parse errors */ }
    }

    if (res.ok) {
      const text = await res.text();
      const trimmed = text.trim();

      // Case A: JSON Response
      if (trimmed.startsWith("{") && trimmed.length > 5) {
        const data = JSON.parse(trimmed);
        if (data.items || data.totalCount != null || data.totalFilteredListings != null) {
          const items = data.items || data.grid?.items || [];
          const buyerCurrency = items[0]?.buyerCurrencyCode || data.buyerCurrencyCode || null;
          const totalCount = data.totalFilteredListings ?? data.totalCount ?? items.length;
          const availableTickets = data.availableTickets ?? null;
          const venueConfig = data.venueMapData?.venueConfiguration || null;
          const sectionPopupData = data.venueMapData?.sectionPopupData || null;

          // ticketClassPairs: ticket class id → ad (listing pricing için; Secondary kullanmaz)
          return { items, buyerCurrency, totalCount, availableTickets, venueConfig, sectionPopupData, ticketClassPairs: data.availableTicketClassPairs || null };
        }
        // JSON but not in expected format
        console.warn(`[viagogo] POST returned JSON but no items/totalCount. Keys: ${Object.keys(data).join(", ")}`);
      }

      // Case B: HTML Response (containing index-data)
      if (trimmed.startsWith("<") || trimmed.includes("index-data")) {
        const scriptMatch = trimmed.match(
          /<script\s+id=["']index-data["'][^>]*>([\s\S]*?)<\/script>/i
        );
        if (scriptMatch && scriptMatch[1]) {
          const indexData = JSON.parse(scriptMatch[1]);
          const grid = indexData?.grid || indexData || {};
          const items = grid.items || [];
          const buyerCurrency =
            items.length > 0 ? items[0].buyerCurrencyCode || null : null;
          const totalCount = grid.totalCount ?? items.length;
          const availableTickets = indexData?.availableTickets ?? null;
          const venueConfig =
            grid?.venueMapData?.venueConfiguration ||
            indexData?.grid?.venueMapData?.venueConfiguration ||
            indexData?.venueMapData?.venueConfiguration ||
            indexData?.venueConfiguration ||
            null;
          const sectionPopupData =
            grid?.venueMapData?.sectionPopupData ||
            indexData?.grid?.venueMapData?.sectionPopupData ||
            indexData?.venueMapData?.sectionPopupData ||
            null;

          return { items, buyerCurrency, totalCount, availableTickets, venueConfig, sectionPopupData, ticketClassPairs: grid?.availableTicketClassPairs || indexData?.availableTicketClassPairs || null };
        }
        console.warn(`[viagogo] POST returned HTML (${trimmed.length} chars) but no index-data script found`);
      }

      // Neither JSON nor HTML with index-data
      if (!trimmed.startsWith("{") && !trimmed.startsWith("<")) {
        console.warn(`[viagogo] POST returned unexpected response type (${trimmed.length} chars, starts with: "${trimmed.substring(0, 50)}...")`);
      }
    } else {
      console.warn(`[viagogo] POST returned HTTP ${res.status} for quantity=${quantity}`);
    }
  } catch (postErr) {
    console.warn(`[viagogo] POST API error for quantity=${quantity}:`, postErr.message);
  }

  // 2. Fallback Strategy: GET HTML Page & index-data extraction
  const getHeaders = getViagogoHeaders({
    Referer: eventUrl,
  });

  const getRes = await fetch(url.toString(), {
    method: "GET",
    headers: getHeaders,
    redirect: "follow",
  });

  updateViagogoCookiesFromResponse(getRes);

  if (!getRes.ok) {
    const err = new Error(`Viagogo returned HTTP ${getRes.status} for quantity=${quantity}`);
    err.blocked = BLOCKED_STATUSES.has(getRes.status);
    throw err;
  }

  const html = await getRes.text();
  const scriptMatch = html.match(
    /<script\s+id=["']index-data["'][^>]*>([\s\S]*?)<\/script>/i
  );

  if (!scriptMatch || !scriptMatch[1]) {
    const err = new Error("Could not find index-data script. Viagogo cookies may need refresh.");
    err.blocked = true;
    throw err;
  }

  let indexData;
  try {
    indexData = JSON.parse(scriptMatch[1]);
  } catch {
    throw new Error("Failed to parse index-data JSON");
  }

  const grid = indexData?.grid || indexData || {};
  const items = grid.items || [];
  const buyerCurrency =
    items.length > 0 ? items[0].buyerCurrencyCode || null : null;
  const totalCount = grid.totalCount ?? items.length;
  const availableTickets = indexData?.availableTickets ?? null;
  const venueConfig =
    grid?.venueMapData?.venueConfiguration ||
    indexData?.grid?.venueMapData?.venueConfiguration ||
    indexData?.venueMapData?.venueConfiguration ||
    indexData?.venueConfiguration ||
    null;
  const sectionPopupData =
    grid?.venueMapData?.sectionPopupData ||
    indexData?.grid?.venueMapData?.sectionPopupData ||
    indexData?.venueMapData?.sectionPopupData ||
    null;

  return { items, buyerCurrency, totalCount, availableTickets, venueConfig, sectionPopupData, ticketClassPairs: grid?.availableTicketClassPairs || indexData?.availableTicketClassPairs || null };
}

/**
 * fetchQuantityPage + bot korumasına takılırsa harvester ile cookie yenileyip bir kez tekrar dener.
 */
export async function fetchQuantityPageWithRefresh(TAG, ...args) {
  try {
    return await fetchQuantityPage(...args);
  } catch (err) {
    if (!err.blocked) throw err;
    console.warn(`${TAG}    🛡️ İstek bloklandı (${err.message}) — cookie yenileniyor`);
    const refreshed = await refreshViagogoCookies(TAG);
    if (!refreshed) throw err;
    console.log(`${TAG}    🔁 Yeni cookie'lerle tekrar deneniyor...`);
    return await fetchQuantityPage(...args);
  }
}

/**
 * Fetch Viagogo availability for an event across multiple quantities.
 *
 * Checks quantity = minSeats through minSeats+3, with 1-second delays.
 * Dynamically resolves target section names to Viagogo sectionIds & ticketClassIds,
 * querying the POST /IndexSh API to ensure 100% full stadium inventory coverage.
 *
 * @param {object} opts
 * @param {string} opts.eventUrl - Full Viagogo event URL
 * @param {string|null} opts.section - Target section(s), comma-separated. null = all sections.
 * @param {number} opts.minSeats - Minimum consecutive seats needed
 * @param {number|null} opts.maxPrice - Max price per ticket in EUR cents. null = no limit.
 * @returns {Promise<object>} Fetcher contract-compatible result
 */
export async function fetchViagogoAvailability({
  eventUrl,
  section = null,
  minSeats = 1,
  maxPrice = null,
}) {
  const start = Date.now();

  if (!eventUrl) {
    return {
      success: false,
      errorMessage: "eventUrl is required",
      errorCategory: "CONFIG_ERROR",
      retryable: false,
      latencyMs: Date.now() - start,
    };
  }

  // Parse target sections (comma or semicolon separated)
  const targetSections = section
    ? section
        .split(/[,;]+/)
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean)
    : null;

  // Check exclusively the requested minSeats quantity.
  // StubHub's API Quantity parameter returns all listings that can satisfy this quantity
  // (e.g. 2-packs, 4-packs with split=2, GA). Checking minSeats+1, minSeats+2, etc.
  // generates 4x redundant burst requests and triggers DataDome anti-bot blocks.
  const quantitiesToCheck = [minSeats];

  const eventId = extractEventId(eventUrl);
  const TAG = `[viagogo:${eventId ? `E-${eventId}` : eventUrl.slice(-20)}]`;

  console.log(
    `${TAG} 🚀 Kontrol başlıyor — section=${section || "ALL"} minSeats=${minSeats} maxPrice=${maxPrice ?? "∞"}`
  );
  console.log(`${TAG}    Kontrol edilecek quantity'ler: [${quantitiesToCheck.join(", ")}]`);

  let bestMatch = null;
  let totalListings = 0;
  let sectionListings = 0;
  let allMatchedSections = new Set();
  let hasAnyMatchingSection = false;
  let buyerCurrency = null;

  // Retrieve cached or initial sectionIds & ticketClassIds
  let resolvedSectionIds = [];
  let resolvedTicketClassIds = [];
  let hasUnresolvedTargets = false;

  let activeVenueConfig = eventId && venueConfigCache.has(eventId) ? venueConfigCache.get(eventId) : null;

  if (targetSections && eventId && activeVenueConfig) {
    const resolved = resolveSectionsFromVenueConfig(targetSections, activeVenueConfig);
    resolvedSectionIds = resolved.sectionIds;
    resolvedTicketClassIds = resolved.ticketClassIds;
    hasUnresolvedTargets = resolvedSectionIds.length < targetSections.length;
  }

  let successfulFetches = 0;
  let lastErrorMsg = null;

  try {
    for (let i = 0; i < quantitiesToCheck.length; i++) {
      const qty = quantitiesToCheck[i];

      if (i > 0) {
        await sleep(1500);
      }

      console.log(`${TAG}    📡 quantity=${qty} kontrol ediliyor...`);

      let result;
      try {
        // ALWAYS fetch unfiltered (empty sectionIds) first!
        // Unfiltered requests return venueMapData (venueConfiguration + sectionPopupData)
        // which contains the exact ground-truth minimum price for EVERY section in the stadium.
        // Filtered requests (sections=...) suppress venueMapData, force RECOMMENDED sort order,
        // and return at most 8-10 featured items, hiding cheaper sections (e.g. R, Z, G vs O).
        result = await fetchQuantityPageWithRefresh(
          TAG,
          eventUrl,
          qty,
          [],
          []
        );
        successfulFetches++;
      } catch (err) {
        lastErrorMsg = err.message;
        console.warn(`${TAG}    ⚠ quantity=${qty} başarısız: ${err.message}`);
        continue;
      }

      let items = result.items || [];
      if (result.buyerCurrency) buyerCurrency = result.buyerCurrency;

      if (totalListings === 0) {
        // Prioritize totalCount / totalFilteredListings (the listing count matching the website)
        // rather than stadium-wide seat totals, so trend charts remain stable and consistent.
        totalListings = result.totalCount ?? result.totalFilteredListings ?? result.availableTickets ?? items.length;
        console.log(`${TAG}    🎫 Toplam bilet: ${totalListings}`);
      }

      // Cache & resolve venue configuration
      if (result.venueConfig && eventId) {
        venueConfigCache.set(eventId, result.venueConfig);
      }
      activeVenueConfig = result.venueConfig || (eventId ? venueConfigCache.get(eventId) : null);

      if (targetSections && activeVenueConfig) {
        const resolved = resolveSectionsFromVenueConfig(targetSections, activeVenueConfig);
        resolvedSectionIds = resolved.sectionIds;
        resolvedTicketClassIds = resolved.ticketClassIds;
        const unresolvedCount = targetSections.length - resolvedSectionIds.length;
        hasUnresolvedTargets = unresolvedCount > 0;
      }

      // When resolvedSectionIds are available, check if we actually need a targeted fetch:
      // If the unfiltered response already returned listings matching targetSections,
      // we already have verified listings for the user's sections.
      // Only do a targeted fetch if NO items matching targetSections were found in the unfiltered response.
      const alreadyHasMatchingTarget = targetSections && items.some((it) => {
        const byId = resolvedSectionIds.length > 0 && it.sectionId != null && resolvedSectionIds.map(Number).includes(Number(it.sectionId));
        const byName = matchesSection(it.section || it.sectionMapName || "", targetSections);
        return byId || byName;
      });

      if (resolvedSectionIds.length > 0 && !alreadyHasMatchingTarget) {
        try {
          await sleep(1500); // 1.5s delay to prevent burst detection
          const filteredResult = await fetchQuantityPage(
            eventUrl,
            qty,
            resolvedSectionIds,
            resolvedTicketClassIds
          );
          if (filteredResult.items && filteredResult.items.length > 0) {
            let addedCount = 0;
            for (const fi of filteredResult.items) {
              if (!items.some((it) => it.id === fi.id)) {
                items.push(fi);
                addedCount++;
              }
            }
            if (filteredResult.buyerCurrency) buyerCurrency = filteredResult.buyerCurrency;
            if (addedCount > 0) {
              console.log(`${TAG}    🎯 Hedef section filtresinden ${addedCount} ek listing eklendi`);
            }
          }
        } catch (fErr) {
          console.warn(`${TAG}    ⚠ Targeted fetch başarısız: ${fErr.message}`);
        }
      }

      // If some targets weren't in venueConfig (e.g. "OB 17" sub-sections in Karol G),
      // scan deeper unfiltered pages for name-based matches (which ARE NEWPRICE sorted)
      // Only do this if we STILL haven't found any matching targets
      if (hasUnresolvedTargets && !alreadyHasMatchingTarget && i === 0) {
        const unfilteredTotalCount = result.totalCount ?? items.length;
        const maxExtraPages = Math.min(Math.ceil(unfilteredTotalCount / 50), 3);
        for (let page = 2; page <= maxExtraPages; page++) {
          try {
            await sleep(1500);
            const pageResult = await fetchQuantityPage(eventUrl, qty, [], [], page);
            const pageItems = pageResult.items || [];
            if (pageItems.length === 0) break;

            let foundInPage = 0;
            for (const pi of pageItems) {
              const piSection = pi.section || pi.sectionMapName || "";
              if (matchesSection(piSection, targetSections)) {
                const alreadyInItems = items.some((it) => it.id === pi.id);
                if (!alreadyInItems) {
                  items.push(pi);
                  foundInPage++;
                }
              }
            }
            if (foundInPage > 0) {
              console.log(
                `${TAG}    🔍 Filtresiz sayfa ${page}: ${foundInPage} ek eşleşen listing bulundu (name-based)`
              );
              break;
            }
          } catch {
            break;
          }
        }
      }

      console.log(`${TAG}    ✓ quantity=${qty} → ${items.length} listing bulundu`);

      // Evaluate listings
      let sectionListingsForQty = 0;

      // Build sectionId lookup set for fast item filtering
      const resolvedSet = resolvedSectionIds.length > 0
        ? new Set(resolvedSectionIds.map(Number))
        : null;

      // Log resolved target sections and matched items on first iteration
      if (i === 0) {
        if (targetSections && resolvedSectionIds.length > 0) {
          console.log(`${TAG}    🗺️ Harita: ${resolvedSectionIds.length}/${targetSections.length} hedef bölüm haritada eşleşti`);
        }
        if (targetSections) {
          const matchedSample = items
            .filter((it) => {
              const byId = resolvedSet && it.sectionId != null && resolvedSet.has(Number(it.sectionId));
              const byName = matchesSection(it.section || it.sectionMapName || "", targetSections);
              return byId || byName;
            })
            .slice(0, 3)
            .map((it) => `"${it.section || ''}"`);
          if (matchedSample.length > 0) {
            console.log(`${TAG}    📋 Sayfa 1 eşleşenleri: ${matchedSample.join(" | ")}`);
          }
        } else if (items.length > 0) {
          const sampleSections = items
            .slice(0, 3)
            .map((it) => `"${it.section || ''}" (id=${it.sectionId || '?'})`);
          console.log(`${TAG}    📋 İlk listing'ler: ${sampleSections.join(" | ")}`);
        }
      }

      for (const item of items) {
        const itemSection = item.section || item.sectionMapName || "";

        // Section filter strategy:
        // Accept item if it matches by sectionId OR by name-based matchesSection.
        // This handles cases where some target sections aren't in venueConfig
        // (e.g. "OB 17" sub-sections that only appear as item names, not in venueConfiguration).
        if (targetSections) {
          const matchesBySectionId = resolvedSet && item.sectionId != null && resolvedSet.has(Number(item.sectionId));
          const matchesByName = matchesSection(itemSection, targetSections);
          if (!matchesBySectionId && !matchesByName) {
            continue;
          }
        }

        // Quantity / seated together check
        if (item.availableQuantities && Array.isArray(item.availableQuantities)) {
          if (!item.availableQuantities.includes(qty)) {
            continue;
          }
        } else if (item.availableTickets != null && item.availableTickets < qty) {
          continue;
        }

        sectionListingsForQty++;
        hasAnyMatchingSection = true;
        allMatchedSections.add(itemSection);

        const perTicketRaw = item.rawPrice;
        if (perTicketRaw == null) continue;

        const perTicketCurrency = item.buyerCurrencyCode || buyerCurrency || "TRY";
        const perTicketEUR = await convert(
          perTicketRaw * 100,
          perTicketCurrency,
          "EUR"
        );

        if (perTicketEUR == null) continue;

        const totalPriceEUR = perTicketEUR * qty;

        if (!bestMatch || totalPriceEUR < bestMatch.totalPrice) {
          bestMatch = {
            totalPrice: totalPriceEUR,
            perTicketPrice: perTicketEUR,
            rawPrice: perTicketRaw,
            currency: perTicketCurrency,
            section: itemSection,
            sections: new Set([itemSection]),
            quantity: qty,
          };
        } else if (bestMatch && totalPriceEUR === bestMatch.totalPrice && itemSection) {
          bestMatch.sections.add(itemSection);
        }
      }

      // Check sectionPopupData: contains ground-truth listing counts and section presence
      // for sections in the stadium for the current quantity.
      // NOTE: popupData.rawMinPrice is NEVER used to set bestMatch because it does NOT guarantee
      // that the listing can be purchased at the current `qty` (e.g. a 2-ticket bundle will appear
      // in popupData even when checking qty=1, which would falsely report a per-ticket price as a 1-ticket purchase).
      // Real purchasing availability and total pricing must always come from verified `items`.
      const popupData = result.sectionPopupData;
      const configForPopup = activeVenueConfig || (eventId ? venueConfigCache.get(eventId) : null);
      if (popupData && configForPopup) {
        const popupResolvedSet = targetSections && resolvedSectionIds.length > 0
          ? new Set(resolvedSectionIds.map(Number))
          : null;

        let popupMatchingListings = 0;

        for (const [popupKey, popup] of Object.entries(popupData)) {
          if (!popup.rawMinPrice) continue;
          // popupKey format: "{ticketClassId}_{sectionId}"
          const configEntry = configForPopup[popupKey] ||
            Object.values(configForPopup).find((c) => String(c.sectionId) === String(popupKey.split("_")[1]));
          if (!configEntry || !configEntry.sectionId) continue;

          const popupSection = configEntry.sectionName || "";

          // STRICT FILTER: If user specified targetSections, ONLY match sections that match targetSections!
          // Match by resolved sectionId OR by section name. If neither matches, SKIP IT!
          // This prevents stadium categories (e.g. Category 3, Upper Tier) from matching a specific section query (e.g. "115").
          if (targetSections) {
            const matchesById = popupResolvedSet && popupResolvedSet.has(Number(configEntry.sectionId));
            const matchesByName = matchesSection(popupSection, targetSections);
            if (!matchesById && !matchesByName) {
              continue;
            }
          }

          hasAnyMatchingSection = true;
          allMatchedSections.add(popupSection);
          popupMatchingListings += (popup.count || 1);
        }

        if (popupMatchingListings > 0) {
          sectionListingsForQty = Math.max(sectionListingsForQty, popupMatchingListings);
        }
      }

      if (sectionListingsForQty > sectionListings) {
        sectionListings = sectionListingsForQty;
      }
    }

    // Build result
    const latencyMs = Date.now() - start;
    const elapsed = (latencyMs / 1000).toFixed(1);

    if (successfulFetches === 0) {
      console.warn(`${TAG} ⚠ Tüm quantity istekleri başarısız oldu (${lastErrorMsg})`);
      return {
        success: false,
        errorMessage: lastErrorMsg ? `Viagogo fetch error: ${lastErrorMsg}` : "Viagogo istekleri başarısız (Cookie yenilenmeli)",
        errorCategory: "HTTP_ERROR",
        httpStatus: 403,
        retryable: true,
        latencyMs,
      };
    }

    if (!hasAnyMatchingSection) {
      console.log(
        `${TAG} 🔍 Sonuç: Section eşleşmesi yok — toplam=${totalListings} bilet (${elapsed}s)`
      );
      return {
        success: true,
        isAvailable: false,
        foundPrice: null,
        priceExceeded: false,
        placesCount: targetSections ? 0 : totalListings,
        totalPlacesCount: totalListings,
        foundSection: null,
        foundQuantity: null,
        viagogoPrice: null,
        viagogoCurrency: buyerCurrency || "EUR",
        latencyMs,
      };
    }

    if (bestMatch) {
      const priceExceeded = maxPrice != null && bestMatch.totalPrice > maxPrice;
      const totalStr = `${(bestMatch.totalPrice / 100).toFixed(2)} EUR`;
      const perTicketStr = `${(bestMatch.perTicketPrice / 100).toFixed(2)} EUR`;
      const emoji = priceExceeded ? "💰" : "✅";
      const statusWord = priceExceeded ? "FİYAT AŞILDI" : "BULUNDU";
      const foundSectionStr = bestMatch.sections.size > 0
        ? [...bestMatch.sections].join(", ")
        : (bestMatch.section || [...allMatchedSections].join(", "));

      console.log(
        `${TAG} ${emoji} Sonuç: ${statusWord} — toplam=${totalStr} (bilet başı=${perTicketStr} × ${bestMatch.quantity}) ` +
          `section=${foundSectionStr} listings=${sectionListings} toplam=${totalListings} (${elapsed}s)`
      );

      return {
        success: true,
        isAvailable: !priceExceeded,
        foundPrice: bestMatch.totalPrice,
        priceExceeded,
        placesCount: sectionListings,
        totalPlacesCount: totalListings,
        foundSection: foundSectionStr,
        foundQuantity: bestMatch.quantity,
        viagogoPrice: bestMatch.totalPrice,
        viagogoCurrency: bestMatch.currency,
        latencyMs,
      };
    }

    return {
      success: true,
      isAvailable: false,
      foundPrice: null,
      priceExceeded: false,
      placesCount: sectionListings,
      totalPlacesCount: totalListings,
      foundSection: [...allMatchedSections].join(", "),
      foundQuantity: null,
      viagogoPrice: null,
      viagogoCurrency: buyerCurrency || "EUR",
      latencyMs,
    };
  } catch (err) {
    console.error(`${TAG} 💥 Hata:`, err.message);
    return {
      success: false,
      errorMessage: `Viagogo fetch error: ${err.message}`,
      errorCategory: "FETCH_ERROR",
      retryable: true,
      latencyMs: Date.now() - start,
    };
  }
}
