import { convert } from "../../shared/fxService.js";
import {
  getViagogoHeaders,
  updateViagogoCookiesFromResponse,
  reloadViagogoCookiesFromDisk,
} from "../shared/viagogoCookieStore.js";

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

function resolveSectionsFromVenueConfig(targetSections, venueConfig) {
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
 * @returns {Promise<{items: Array, buyerCurrency: string|null, venueConfig: object|null, totalCount: number, availableTickets: number|null}>}
 */
// Cache for resolved short URL paths (short URL → full pathname)
const resolvedUrlPaths = new Map();

async function fetchQuantityPage(eventUrl, quantity, sectionIds = [], ticketClassIds = [], page = 1) {
  const url = new URL(eventUrl);

  // Clean out tracking/session params that can interfere with Viagogo API
  const TRACKING_PARAMS = ["qid", "iid", "index", "ut", "backUrl", "lt", "lg"];
  for (const p of TRACKING_PARAMS) {
    url.searchParams.delete(p);
  }

  // Short URL resolution is handled post-POST via res.url (see below)
  // If we already resolved this short URL before, apply the cached path
  if (/^\/E-\d+\/?$/.test(url.pathname)) {
    const cacheKey = `${url.origin}${url.pathname}`;
    if (resolvedUrlPaths.has(cacheKey)) {
      url.pathname = resolvedUrlPaths.get(cacheKey);
    }
  }

  url.searchParams.set("quantity", String(quantity));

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

  const payload = {
    BetterValueTickets: true,
    CurrentPage: page,
    EstimatedFees: true,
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
    PageSize: 50,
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
      Referer: url.toString(),
      Origin: url.origin,
      "sec-ch-ua": '"Chromium";v="131", "Not_A Brand";v="24"',
      "sec-ch-ua-mobile": "?0",
      "sec-ch-ua-platform": '"macOS"',
      "sec-fetch-dest": "empty",
      "sec-fetch-mode": "cors",
      "sec-fetch-site": "same-origin",
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    });

    const res = await fetch(url.toString(), {
      method: "POST",
      headers: postHeaders,
      body: JSON.stringify(payload),
    });

    updateViagogoCookiesFromResponse(res);

    // Cache resolved URL path from redirect (short /E-xxx → full path)
    if (res.url) {
      try {
        const finalUrl = new URL(res.url);
        const origPath = new URL(eventUrl).pathname.replace(/\/$/, "");
        if (finalUrl.pathname !== origPath && /^\/E-\d+\/?$/.test(origPath)) {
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

          return { items, buyerCurrency, totalCount, availableTickets, venueConfig, sectionPopupData };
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

          return { items, buyerCurrency, totalCount, availableTickets, venueConfig, sectionPopupData };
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
    "User-Agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  });

  const getRes = await fetch(url.toString(), {
    method: "GET",
    headers: getHeaders,
    redirect: "follow",
  });

  updateViagogoCookiesFromResponse(getRes);

  if (!getRes.ok) {
    throw new Error(`Viagogo returned HTTP ${getRes.status} for quantity=${quantity}`);
  }

  const html = await getRes.text();
  const scriptMatch = html.match(
    /<script\s+id=["']index-data["'][^>]*>([\s\S]*?)<\/script>/i
  );

  if (!scriptMatch || !scriptMatch[1]) {
    throw new Error("Could not find index-data script. Viagogo cookies may need refresh.");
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

  return { items, buyerCurrency, totalCount, availableTickets, venueConfig, sectionPopupData };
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

  const quantitiesToCheck = [];
  for (let q = minSeats; q <= minSeats + 3; q++) {
    quantitiesToCheck.push(q);
  }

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

  if (targetSections && eventId && venueConfigCache.has(eventId)) {
    const cachedConfig = venueConfigCache.get(eventId);
    const resolved = resolveSectionsFromVenueConfig(targetSections, cachedConfig);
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
        await sleep(1000);
      }

      console.log(`${TAG}    📡 quantity=${qty} kontrol ediliyor...`);

      let result;
      try {
        result = await fetchQuantityPage(
          eventUrl,
          qty,
          resolvedSectionIds,
          resolvedTicketClassIds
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
        totalListings = result.availableTickets ?? result.totalCount ?? items.length;
        console.log(`${TAG}    🎫 Toplam bilet: ${totalListings}`);
      }

      // Cache venue configuration if returned
      if (result.venueConfig && eventId) {
        venueConfigCache.set(eventId, result.venueConfig);
        if (targetSections && resolvedSectionIds.length === 0) {
          const resolved = resolveSectionsFromVenueConfig(targetSections, result.venueConfig);
          resolvedSectionIds = resolved.sectionIds;
          resolvedTicketClassIds = resolved.ticketClassIds;

          // Check how many target sections were resolved vs total targets
          const unresolvedCount = targetSections.length - resolvedSectionIds.length;
          hasUnresolvedTargets = unresolvedCount > 0;

          // If we just resolved sectionIds on the first iteration, re-fetch with targeted filter
          if (resolvedSectionIds.length > 0 && i === 0) {
            console.log(
              `${TAG}    🎯 Section ID çözümlendi: [${resolvedSectionIds.join(", ")}]${unresolvedCount > 0 ? ` (${unresolvedCount} target çözümlenemedi)` : ""} — Filtrelenmiş biletler çekiliyor...`
            );

            // Save unfiltered items for name-based matching if some targets weren't resolved
            const unfilteredItems = unresolvedCount > 0 ? [...items] : [];
            const unfilteredTotalCount = result.totalCount ?? items.length;

            try {
              const reResult = await fetchQuantityPage(
                eventUrl,
                qty,
                resolvedSectionIds,
                resolvedTicketClassIds
              );
              items = reResult.items || [];
              if (reResult.buyerCurrency) buyerCurrency = reResult.buyerCurrency;

              // Check if section filter worked by checking first item's sectionId
              const resolvedSet = new Set(resolvedSectionIds.map(Number));
              const firstSid = items.length > 0 ? items[0].sectionId : null;
              const filterWorked = firstSid != null && resolvedSet.has(Number(firstSid));

              // If section filter didn't work and URL is short format, resolve and retry
              if (!filterWorked && items.length > 0 && /^\/E-\d+\/?$/.test(new URL(eventUrl).pathname)) {
                console.log(`${TAG}    ⚠ Section filtresi çalışmadı — URL resolve ediliyor...`);
                try {
                  const resolveRes = await fetch(new URL(eventUrl).origin + new URL(eventUrl).pathname, {
                    method: "GET",
                    redirect: "follow",
                    headers: getViagogoHeaders({
                      Accept: "text/html,application/xhtml+xml",
                      "User-Agent":
                        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                    }),
                  });
                  if (resolveRes.ok && resolveRes.url) {
                    const resolvedPath = new URL(resolveRes.url).pathname;
                    const origPath = new URL(eventUrl).pathname;
                    if (resolvedPath !== origPath) {
                      // Cache resolved path
                      const cacheKey = `${new URL(eventUrl).origin}${origPath}`;
                      resolvedUrlPaths.set(cacheKey, resolvedPath);
                      console.log(`[viagogo] Short URL resolved: ${resolvedPath}`);

                      // Build full URL and retry
                      const fullUrl = new URL(eventUrl);
                      fullUrl.pathname = resolvedPath;
                      for (const p of ["qid", "iid", "index", "ut", "backUrl", "lt", "lg"]) {
                        fullUrl.searchParams.delete(p);
                      }
                      const retryResult = await fetchQuantityPage(
                        fullUrl.toString(),
                        qty,
                        resolvedSectionIds,
                        resolvedTicketClassIds
                      );
                      items = retryResult.items || [];
                      if (retryResult.buyerCurrency) buyerCurrency = retryResult.buyerCurrency;
                      console.log(`${TAG}    ✓ Retry: quantity=${qty} → ${items.length} listing bulundu`);
                    }
                  }
                } catch (resolveErr) {
                  console.warn(`${TAG}    ⚠ URL resolve/retry başarısız: ${resolveErr.message}`);
                }
              }
            } catch (reErr) {
              console.warn(`${TAG}    ⚠ Targeted refetch başarısız: ${reErr.message}`);
            }

            // If some targets weren't resolved, also scan unfiltered items + paginate for name-based matches
            if (unresolvedCount > 0) {
              // Add name-matched items from initial unfiltered page
              for (const uf of unfilteredItems) {
                const ufSection = uf.section || uf.sectionMapName || "";
                if (matchesSection(ufSection, targetSections)) {
                  // Don't duplicate items already in filtered results
                  const alreadyInItems = items.some(it => it.id === uf.id);
                  if (!alreadyInItems) {
                    items.push(uf);
                  }
                }
              }

              // Paginate unfiltered results to find more name-matched items
              const maxExtraPages = Math.min(Math.ceil(unfilteredTotalCount / 50), 5);
              for (let page = 2; page <= maxExtraPages; page++) {
                try {
                  const pageResult = await fetchQuantityPage(eventUrl, qty, [], [], page);
                  const pageItems = pageResult.items || [];
                  if (pageItems.length === 0) break;

                  let foundInPage = 0;
                  for (const pi of pageItems) {
                    const piSection = pi.section || pi.sectionMapName || "";
                    if (matchesSection(piSection, targetSections)) {
                      const alreadyInItems = items.some(it => it.id === pi.id);
                      if (!alreadyInItems) {
                        items.push(pi);
                        foundInPage++;
                      }
                    }
                  }
                  if (foundInPage > 0) {
                    console.log(`${TAG}    🔍 Filtresiz sayfa ${page}: ${foundInPage} ek eşleşen listing bulundu (name-based)`);
                  }
                } catch (pageErr) {
                  console.warn(`${TAG}    ⚠ Filtresiz sayfa ${page} başarısız: ${pageErr.message}`);
                  break;
                }
              }
              console.log(`${TAG}    ✓ Toplam items (filtered + name-matched): ${items.length}`);
            }
          }
        }
      }

      // For subsequent quantities (i > 0), if some targets weren't resolved,
      // also fetch a single unfiltered page and scan by name
      if (i > 0 && hasUnresolvedTargets && targetSections) {
        try {
          const unfilteredResult = await fetchQuantityPage(eventUrl, qty, [], []);
          const unfilteredItems = unfilteredResult.items || [];
          for (const uf of unfilteredItems) {
            const ufSection = uf.section || uf.sectionMapName || "";
            if (matchesSection(ufSection, targetSections)) {
              const alreadyInItems = items.some(it => it.id === uf.id);
              if (!alreadyInItems) items.push(uf);
            }
          }
        } catch (e) {
          // Ignore — this is a best-effort supplement
        }
      }

      console.log(`${TAG}    ✓ quantity=${qty} → ${items.length} listing bulundu`);

      // Evaluate listings
      let sectionListingsForQty = 0;

      // Log first few items' section names for debugging
      if (items.length > 0 && i === 0) {
        const sampleSections = items.slice(0, 3).map(it => 
          `"${it.section || ''}" / "${it.sectionMapName || ''}" / sectionId=${it.sectionId || '?'}`
        );
        console.log(`${TAG}    📋 İlk listing section'ları: ${sampleSections.join(" | ")}`);
      }

      // Build sectionId lookup set for fast item filtering
      const resolvedSet = resolvedSectionIds.length > 0
        ? new Set(resolvedSectionIds.map(Number))
        : null;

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

      // Supplement: check sectionPopupData for better prices that items might have missed.
      // sectionPopupData contains the min price for EVERY section for the current quantity,
      // whereas items are paginated and may not include all sections.
      const popupData = result.sectionPopupData;
      const cachedConfig = eventId ? venueConfigCache.get(eventId) : null;
      if (popupData && resolvedSectionIds.length > 0 && cachedConfig) {
        const popupResolvedSet = new Set(resolvedSectionIds.map(Number));
        for (const [popupKey, popup] of Object.entries(popupData)) {
          if (!popup.rawMinPrice) continue;
          // popupKey format: "{ticketClassId}_{sectionId}"
          const configEntry = cachedConfig[popupKey];
          if (!configEntry || !configEntry.sectionId) continue;
          if (!popupResolvedSet.has(Number(configEntry.sectionId))) continue;

          const popupSection = configEntry.sectionName || "";
          const popupRaw = popup.rawMinPrice;
          const popupCurrency = buyerCurrency || "TRY";
          const popupPerTicketEUR = await convert(popupRaw * 100, popupCurrency, "EUR");
          if (popupPerTicketEUR == null) continue;

          const popupTotalEUR = popupPerTicketEUR * qty;

          if (!bestMatch || popupTotalEUR < bestMatch.totalPrice) {
            console.log(`${TAG}    💡 PopupData: daha ucuz fiyat bulundu — ${popupSection} rawPrice=${popupRaw} (${popupCurrency})`);
            hasAnyMatchingSection = true;
            allMatchedSections.add(popupSection);
            sectionListingsForQty = Math.max(sectionListingsForQty, popup.count || 1);
            bestMatch = {
              totalPrice: popupTotalEUR,
              perTicketPrice: popupPerTicketEUR,
              rawPrice: popupRaw,
              currency: popupCurrency,
              section: popupSection,
              sections: new Set([popupSection]),
              quantity: qty,
            };
          } else if (bestMatch && popupTotalEUR === bestMatch.totalPrice && popupSection) {
            bestMatch.sections.add(popupSection);
          }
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
