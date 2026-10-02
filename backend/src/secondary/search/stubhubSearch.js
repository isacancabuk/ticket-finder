import {
  getCookieString,
  updateCookiesFromResponse,
  generateHawkHeader,
  STUBHUB_BASE,
  SHSTORE,
  BROWSER_HEADERS,
  toQueryString,
  safeJsonParse,
} from "../shared/stubhubCookieStore.js";

/* ======================================================================
 * Simple in-memory search cache
 * ====================================================================== */
const searchCache = new Map();
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

function getCachedSearch(query) {
  const key = query.toLowerCase();
  const entry = searchCache.get(key);
  if (entry && Date.now() - entry.ts < CACHE_TTL) return entry.data;
  searchCache.delete(key);
  return null;
}

function setCachedSearch(query, data) {
  searchCache.set(query.toLowerCase(), { data, ts: Date.now() });
}

/** Convert ISO 3166-1 alpha-2 country code to flag emoji */
function countryCodeToFlag(cc) {
  if (!cc || cc.length !== 2) return "🏳️";
  return String.fromCodePoint(
    ...cc
      .toUpperCase()
      .split("")
      .map((c) => c.charCodeAt(0) + 127397)
  );
}

/* ======================================================================
 * Step 1 — Suggest Search (GET)
 * ====================================================================== */
async function stubhubSuggestSearch(query, retryCount = 0) {
  const cached = getCachedSearch(query);
  if (cached && retryCount === 0) return cached;

  const params = new URLSearchParams({
    term: query,
    sort: "popularity desc, eventDateLocal asc,",
    perfRows: "5",
    entityList: "event,performer,venue",
    minAvailableTickets: "1",
    includeNoneventEntities: "true",
    shstore: SHSTORE,
    point: "41.01384,28.94966",
    radius: "200",
    lang: "true",
    geoExpansion: "true",
    timeZoneOffsetInMinutes: "-180",
    withEventCount: "true",
    enablePopular: "false",
  });

  const url = `${STUBHUB_BASE}/bfx/api/search/suggest/v3?${toQueryString(params)}`;
  const currentCookie = getCookieString();

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        ...BROWSER_HEADERS,
        Cookie: currentCookie,
        Authorization: generateHawkHeader(url, "GET"),
      },
    });

    // Always update cookies from response headers
    updateCookiesFromResponse(res);

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      console.warn(
        `[stubhub] Search returned ${res.status}: ${text.slice(0, 150)} (attempt ${retryCount + 1})`
      );

      if (retryCount < 2) {
        console.log(`[stubhub] Retrying suggest search in 600ms...`);
        await new Promise((r) => setTimeout(r, 600));
        return stubhubSuggestSearch(query, retryCount + 1);
      }

      throw new Error(`StubHub search returned ${res.status}`);
    }

    const data = await safeJsonParse(res, "StubHub suggest search");
    const performer = (data.performers || []).find((p) => p.eventCount > 0);

    if (!performer) {
      return null;
    }

    const result = {
      performerId: performer.id,
      performerName: performer.name,
      eventCount: performer.eventCount,
    };

    setCachedSearch(query, result);
    return result;
  } catch (err) {
    if (retryCount < 2 && !err.message.includes("expected JSON")) {
      console.warn(`[stubhub] Search request error: ${err.message}. Retrying (attempt ${retryCount + 1})...`);
      await new Promise((r) => setTimeout(r, 600));
      return stubhubSuggestSearch(query, retryCount + 1);
    }
    throw err;
  }
}

/* ======================================================================
 * Step 2 — Catalog Events (GET)
 * ====================================================================== */
async function stubhubCatalogEvents(performerId, page = 0, dateFrom = null, dateTo = null, retryCount = 0) {
  const rows = 30;
  const start = page * rows;

  let dateLocal = "";
  if (dateFrom && dateTo) {
    const fromFormatted = dateFrom.slice(0, 16);
    const toFormatted = dateTo.slice(0, 16);
    dateLocal = `${fromFormatted} TO ${toFormatted}`;
  }

  const params = new URLSearchParams({
    shstore: SHSTORE,
    status: "active |contingent",
    spellCheck: "true",
    boostByCategory: "true",
    lang: "true",
    includeNonEventEntities: "true",
    edgeControlEnabled: "true",
    fieldList:
      "id,ticketInfo,distance,name,eventDateLocal,categories,groupings,performers,venue,eventInfoUrl,displayAttributes,description,imageUrl,createdDate,performersCollection,eventType,metaInfo,status",
    sourceId: "0 |1 |4001 |5001 |29001",
    radius: "50",
    excludeFromRadius: "false",
    geoExpansion: "true",
    start: String(start),
    rows: String(rows),
    minAvailableTickets: "0",
    sort: "eventDateLocal asc",
    reRankBy: "relevance",
    improvedRelevancy: "true",
    eventType: "Main|Festival|Season|Tailgate|Hospitality",
    performerId: String(performerId),
  });

  if (dateLocal) {
    params.set("dateLocal", dateLocal);
  }

  const url = `${STUBHUB_BASE}/bfx/api/search/catalog/events/v3/?${toQueryString(params)}`;
  const currentCookie = getCookieString();

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        ...BROWSER_HEADERS,
        Cookie: currentCookie,
        Authorization: generateHawkHeader(url, "GET"),
      },
    });

    // Always update cookies from response headers
    updateCookiesFromResponse(res);

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      console.warn(
        `[stubhub] Events returned ${res.status}: ${text.slice(0, 150)} (attempt ${retryCount + 1})`
      );

      if (retryCount < 2) {
        console.log(`[stubhub] Retrying catalog events in 600ms...`);
        await new Promise((r) => setTimeout(r, 600));
        return stubhubCatalogEvents(performerId, page, dateFrom, dateTo, retryCount + 1);
      }

      throw new Error(`StubHub events returned ${res.status}`);
    }

    return await safeJsonParse(res, "StubHub catalog events");
  } catch (err) {
    if (retryCount < 2 && !err.message.includes("expected JSON")) {
      console.warn(`[stubhub] Catalog events error: ${err.message}. Retrying (attempt ${retryCount + 1})...`);
      await new Promise((r) => setTimeout(r, 600));
      return stubhubCatalogEvents(performerId, page, dateFrom, dateTo, retryCount + 1);
    }
    throw err;
  }
}

/* ======================================================================
 * Normalize a StubHub event item to the common frontend format
 * ====================================================================== */
function normalizeEvent(item) {
  let month = "";
  let day = "";
  let dayOfWeek = "";
  let time = "TBA";

  // eventDateLocal is venue-local wall time ("2026-10-10T15:30:00+0200").
  // Read its components directly so the server's own timezone can't shift date/time.
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(item.eventDateLocal || "");
  if (m) {
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    month = d.toLocaleString("en", { month: "short", timeZone: "UTC" }).toUpperCase();
    day = String(Number(m[3]));
    dayOfWeek = d.toLocaleString("en", { weekday: "short", timeZone: "UTC" });
    time = `${m[4]}:${m[5]}`;
  }

  const venue = item.venue || {};
  const ticketInfo = item.ticketInfo || {};
  const cc = venue.country || "";

  let ticketMessage = null;
  if (ticketInfo.totalTickets) {
    ticketMessage = `${ticketInfo.totalTickets} tickets available`;
  }

  // Tournament grouping (e.g. "Bundesliga"); id 0 is StubHub's empty root grouping
  const grouping = (item.groupings || []).find((g) => g && g.id !== 0 && g.name);

  return {
    id: item.id,
    name: item.name || item.originalName || "",
    month,
    day,
    dayOfWeek,
    time,
    countryFlag: countryCodeToFlag(cc),
    countryCode: cc,
    city: venue.city || "",
    country: venue.country || "",
    venue: venue.name || "",
    ticketPercentage: null,
    ticketMessage,
    eventUrl: item.webURI ? `${STUBHUB_BASE}/${item.webURI}?priceWithFees=true` : null,
    isTbd: item.displayAttributes?.hideEventDate || false,
    countdown: null,
    minPrice: ticketInfo.minPrice,
    totalTickets: ticketInfo.totalTickets,
    currencyCode: ticketInfo.currencyCode,
    // Venue-local date ("2026-10-10T15:30:00+0200" → "2026-10-10"), independent of server TZ
    eventDate: item.eventDateLocal ? item.eventDateLocal.slice(0, 10) : "",
    league: grouping ? grouping.name.trim() : null,
  };
}

/* ======================================================================
 * Public API — fetchStubhubEvents(query, page, options)
 * ====================================================================== */
export async function fetchStubhubEvents(query, page = 1, options = {}) {
  const { dateFrom = null, dateTo = null } = options;

  const searchResult = await stubhubSuggestSearch(query);

  if (!searchResult) {
    return {
      events: [],
      total: 0,
      pageSize: 30,
      currentPage: page,
      totalPages: 0,
      title: null,
    };
  }

  const { performerId, performerName } = searchResult;

  const eventsData = await stubhubCatalogEvents(
    performerId,
    page - 1,
    dateFrom,
    dateTo
  );

  const items = eventsData.events || [];
  const totalCount = eventsData.numFound || 0;
  const pageSize = 30;
  const totalPages = Math.ceil(totalCount / pageSize);

  const events = items.map(normalizeEvent);

  return {
    events,
    total: totalCount,
    pageSize,
    currentPage: page,
    totalPages,
    title: performerName,
  };
}
