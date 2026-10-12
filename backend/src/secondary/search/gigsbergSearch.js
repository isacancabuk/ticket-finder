/* ======================================================================
 * Constants & Helpers
 * ====================================================================== */
const GIGSBERG_BASE = "https://www.gigsberg.com";
const GIGSBERG_SERVER = "https://server.gigsberg.com";
const SEARCH_API = `${GIGSBERG_SERVER}/searchbar`;
const EVENTS_API = `${GIGSBERG_SERVER}/events/search`;

// server.gigsberg.com rejects requests without x-website-domain (HTTP 500)
const API_HEADERS = {
  Accept: "application/json",
  "x-website-domain": "www.gigsberg.com",
  Origin: GIGSBERG_BASE,
  Referer: `${GIGSBERG_BASE}/`,
};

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

/* ======================================================================
 * Step 1 — Keyword Search (GET)
 *   GET https://server.gigsberg.com/searchbar?keyword=muse
 *   Returns: { performers, events, venues, tours, cities }
 *   We pick the first performer and use its `url` path.
 * ====================================================================== */
async function gigsbergSearch(query) {
  const cached = getCachedSearch(query);
  if (cached) return cached;

  const url = `${SEARCH_API}?keyword=${encodeURIComponent(query)}`;

  const res = await fetch(url, {
    method: "GET",
    headers: API_HEADERS,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    console.error(
      `[gigsberg] Search returned ${res.status}:`,
      text.slice(0, 300)
    );
    throw new Error(`Gigsberg search returned ${res.status}`);
  }

  const data = await res.json();

  // First check performers (category-level results)
  const firstPerformer = (data.performers || [])[0];
  if (!firstPerformer) {
    return null;
  }

  const result = {
    performerId: firstPerformer.id,
    title: firstPerformer.label, // e.g. "Muse - Rock"
  };

  setCachedSearch(query, result);
  return result;
}

/* ======================================================================
 * Step 2 — Event Listing (JSON API, no cookie required)
 *   GET https://server.gigsberg.com/events/search?performerId=151&pageSize=100
 *   fromDate/toDate are rejected by the API when in the past, so date
 *   filtering is done client-side on the returned rows.
 * ====================================================================== */
const API_PAGE_SIZE = 100;
const API_MAX_PAGES = 10;

async function gigsbergEvents(performerId) {
  const rows = [];

  for (let pageNumber = 1; pageNumber <= API_MAX_PAGES; pageNumber++) {
    const params = new URLSearchParams({
      performerId: String(performerId),
      pageSize: String(API_PAGE_SIZE),
      pageNumber: String(pageNumber),
    });

    const res = await fetch(`${EVENTS_API}?${params}`, { headers: API_HEADERS });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      console.error(
        `[gigsberg] Events returned ${res.status}:`,
        text.slice(0, 300)
      );
      throw new Error(`Gigsberg events returned ${res.status}`);
    }

    const data = await res.json();
    rows.push(...(data.rows || []));
    if (!data.hasMore) break;
  }

  return rows;
}

/* ======================================================================
 * Normalize a Gigsberg event item to the common frontend format
 * ====================================================================== */
function normalizeEvent(item) {
  // eventDate is "DD/MM/YYYY" format
  let month = "";
  let day = "";
  let dayOfWeek = "";
  let time = "TBA";

  if (item.eventDate) {
    try {
      const [dd, mm, yyyy] = item.eventDate.split("/");
      const d = new Date(`${yyyy}-${mm}-${dd}T${item.eventTime || "00:00:00"}`);
      month = d.toLocaleString("en", { month: "short" }).toUpperCase();
      day = String(d.getDate());
      dayOfWeek = d.toLocaleString("en", { weekday: "short" });
    } catch {
      // Use raw values
      day = item.eventDate.split("/")[0] || "";
    }
  }

  if (item.eventTime) {
    // eventTime is "HH:MM:SS" — show as "HH:MM"
    time = item.eventTime.slice(0, 5);
  }

  const cc = item.countryCode || "";

  return {
    id: item.id,
    name: item.eventName || "",
    month,
    day,
    dayOfWeek,
    time,
    countryFlag: countryCodeToFlag(cc),
    countryCode: cc,
    city: item.cityName || "",
    country: item.countryName || "",
    venue: item.venueName || "",
    ticketPercentage: null,
    ticketMessage: item.sellingFast ? "Selling Fast!" : null,
    eventUrl: item.url ? `${GIGSBERG_BASE}${item.url}` : null,
    isTbd: false,
    countdown: null,
    eventDate: /^\d{2}\/\d{2}\/\d{4}$/.test(item.eventDate || "")
      ? item.eventDate.split("/").reverse().join("-")
      : "",
  };
}

/* ======================================================================
 * Public API — fetchGigsbergEvents(query, page, options)
 *   page is 1-indexed (default 1)
 *   Returns: { events, total, pageSize, currentPage, totalPages, title }
 *
 *   NOTE: Gigsberg RSC endpoint returns ALL events in a single response
 *   (no server-side pagination observed). We do client-side pagination
 *   to keep the interface consistent with Viagogo/StubHub.
 * ====================================================================== */
const PAGE_SIZE = 30; // Match StubHub's page size

export async function fetchGigsbergEvents(query, page = 1, options = {}) {
  const { dateFrom = null, dateTo = null } = options;

  // Step 1: search for performer
  const searchResult = await gigsbergSearch(query);

  if (!searchResult) {
    return {
      events: [],
      total: 0,
      pageSize: PAGE_SIZE,
      currentPage: page,
      totalPages: 0,
      title: null,
    };
  }

  const { performerId, title } = searchResult;

  let allRows = await gigsbergEvents(performerId);

  // Client-side date filter (eventDate is "DD/MM/YYYY", dateFrom/dateTo are ISO)
  if (dateFrom && dateTo) {
    const from = dateFrom.slice(0, 10);
    const to = dateTo.slice(0, 10);
    allRows = allRows.filter((r) => {
      const iso = (r.eventDate || "").split("/").reverse().join("-");
      return iso >= from && iso <= to;
    });
  }

  const totalCount = allRows.length;
  const totalPages = Math.ceil(totalCount / PAGE_SIZE);

  // Client-side pagination
  const startIdx = (page - 1) * PAGE_SIZE;
  const pageRows = allRows.slice(startIdx, startIdx + PAGE_SIZE);

  const events = pageRows.map(normalizeEvent);

  return {
    events,
    total: totalCount,
    pageSize: PAGE_SIZE,
    currentPage: page,
    totalPages,
    title: title.split(" - ")[0] || title, // "Muse - Rock" → "Muse"
  };
}
