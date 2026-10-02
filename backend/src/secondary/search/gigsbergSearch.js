import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

/* ======================================================================
 * Cookie Loading — reads gigsbergEventsCookie from SecondaryCookies.env
 * ====================================================================== */
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const cookieFilePath = join(__dirname, "../../../SecondaryCookies.env");

let EVENTS_COOKIE = "";

try {
  const raw = readFileSync(cookieFilePath, "utf-8");
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    if (key === "gigsbergEventsCookie") EVENTS_COOKIE = val;
  }
} catch (err) {
  console.error(
    "[gigsberg] Failed to load SecondaryCookies.env:",
    err.message
  );
}

/* ======================================================================
 * Constants & Helpers
 * ====================================================================== */
const GIGSBERG_BASE = "https://www.gigsberg.com";
const SEARCH_API = "https://server.gigsberg.com/searchbar";

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
  Accept: "*/*",
  "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8,tr;q=0.7",
  "Accept-Encoding": "gzip, deflate, br, zstd",
  "Cache-Control": "no-cache",
  Pragma: "no-cache",
  Priority: "u=1, i",
  "sec-ch-ua":
    '"Not;A=Brand";v="8", "Chromium";v="150", "Google Chrome";v="150"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"macOS"',
  "Sec-Fetch-Dest": "empty",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Site": "same-origin",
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
    headers: {
      "User-Agent": BROWSER_HEADERS["User-Agent"],
      Accept: "application/json",
    },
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
    categoryPath: firstPerformer.url, // e.g. "/concert-tickets/rock/muse-tickets"
    performerId: firstPerformer.id,
    title: firstPerformer.label, // e.g. "Muse - Rock"
  };

  setCachedSearch(query, result);
  return result;
}

/* ======================================================================
 * Step 2 — Event Listing (GET with RSC header)
 *   GET https://www.gigsberg.com/concert-tickets/rock/muse-tickets?_rsc=1p5pl
 *   Response is a Next.js RSC stream (text/x-component) that embeds
 *   a JSON "events" object with { totalPages, totalCount, hasMore, rows }.
 *   We extract that block with a regex.
 * ====================================================================== */
async function gigsbergEvents(categoryPath, dateFrom = null, dateTo = null) {
  // Build query params
  const params = new URLSearchParams({ _rsc: "1p5pl" });
  if (dateFrom) params.set("fromDate", dateFrom);
  if (dateTo) params.set("toDate", dateTo);

  const url = `${GIGSBERG_BASE}${categoryPath}?${params.toString()}`;

  const res = await fetch(url, {
    method: "GET",
    headers: {
      ...BROWSER_HEADERS,
      Cookie: EVENTS_COOKIE,
      Referer: `${GIGSBERG_BASE}${categoryPath}`,
      Rsc: "1",
    },
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    console.error(
      `[gigsberg] Events returned ${res.status}:`,
      text.slice(0, 300)
    );
    throw new Error(`Gigsberg events returned ${res.status}`);
  }

  const body = await res.text();

  // The RSC stream embeds an "events" JSON object.
  // We find the outermost "events":{...} block and extract "rows" from it.
  // Strategy: find `"events":{"totalPages"` and match the JSON object.
  const eventsMatch = body.match(/"events"\s*:\s*(\{[\s\S]*?"rows"\s*:\s*\[[\s\S]*?\]\s*\})/);

  if (!eventsMatch) {
    console.warn("[gigsberg] Could not find events data in RSC stream");
    return { totalPages: 0, totalCount: 0, hasMore: false, rows: [] };
  }

  try {
    const eventsJson = JSON.parse(eventsMatch[1]);
    return eventsJson;
  } catch (err) {
    // Greedy regex may grab too much — try a more targeted extraction
    console.warn("[gigsberg] JSON parse failed, trying targeted extraction:", err.message);
    return extractEventsFromRSC(body);
  }
}

/**
 * Fallback: extract events from RSC stream by finding the rows array
 * and metadata fields individually.
 */
function extractEventsFromRSC(body) {
  // Find totalCount
  const totalCountMatch = body.match(/"totalCount"\s*:\s*(\d+)/);
  const totalCount = totalCountMatch ? parseInt(totalCountMatch[1], 10) : 0;

  // Find totalPages
  const totalPagesMatch = body.match(/"totalPages"\s*:\s*(\d+)/);
  const totalPages = totalPagesMatch ? parseInt(totalPagesMatch[1], 10) : 0;

  // Find hasMore
  const hasMoreMatch = body.match(/"hasMore"\s*:\s*(true|false)/);
  const hasMore = hasMoreMatch ? hasMoreMatch[1] === "true" : false;

  // Extract rows — find each event object in the rows array
  const rows = [];
  const rowPattern = /\{"eventId"\s*:\s*\d+[^}]*?"sellingFast"\s*:\s*(?:true|false)\s*\}/g;
  let match;
  while ((match = rowPattern.exec(body)) !== null) {
    try {
      rows.push(JSON.parse(match[0]));
    } catch {
      // Skip malformed entries
    }
  }

  return { totalPages, totalCount, hasMore, rows };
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
    id: item.eventId,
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

  const { categoryPath, title } = searchResult;

  // Convert ISO datestrings to YYYY-MM-DD for Gigsberg API
  // Frontend sends ISO like "2026-12-05T21:00:00.000Z"
  // Gigsberg expects "2026-12-06" (just the date part)
  let fromDate = null;
  let toDate = null;
  if (dateFrom && dateTo) {
    fromDate = dateFrom.slice(0, 10);
    toDate = dateTo.slice(0, 10);
  }

  // Step 2: fetch events from RSC stream
  const eventsData = await gigsbergEvents(categoryPath, fromDate, toDate);

  const allRows = eventsData.rows || [];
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
