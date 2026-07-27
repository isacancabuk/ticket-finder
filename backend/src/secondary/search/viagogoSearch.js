import { readFileSync } from "fs";
import { randomUUID } from "crypto";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

/* ======================================================================
 * Cookie Loading — reads SecondaryCookies.env once at startup
 * ====================================================================== */
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const cookieFilePath = join(__dirname, "../../../SecondaryCookies.env");

let SEARCH_COOKIE = "";
let RESULT_COOKIE = "";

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
    if (key === "searchCookie") SEARCH_COOKIE = val;
    if (key === "searchResultCookie") RESULT_COOKIE = val;
  }
  console.log("[viagogo] Cookies loaded from SecondaryCookies.env");
} catch (err) {
  console.error(
    "[viagogo] Failed to load SecondaryCookies.env:",
    err.message
  );
}

/** Extract _rvt token from a cookie string for X-Csrf-Token header */
function extractRvt(cookieStr) {
  const m = cookieStr.match(/(?:^|;\s*)_rvt=([^;]+)/);
  return m ? m[1] : "";
}

const SEARCH_RVT = extractRvt(SEARCH_COOKIE);
const RESULT_RVT = extractRvt(RESULT_COOKIE);

/* ======================================================================
 * Constants & Helpers
 * ====================================================================== */
const VIAGOGO_BASE = "https://www.viagogo.nl";

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
  Accept: "*/*",
  "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8,tr;q=0.7",
  "Cache-Control": "no-cache",
  Pragma: "no-cache",
  "Priority": "u=1, i",
  "sec-ch-ua": '"Not;A=Brand";v="8", "Chromium";v="150", "Google Chrome";v="150"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"macOS"',
  "sec-fetch-dest": "empty",
  "sec-fetch-mode": "cors",
  "sec-fetch-site": "same-origin",
};

/**
 * Safely parse a fetch response as JSON.
 * If Viagogo returns HTML (bot challenge, expired cookies, etc.),
 * log a diagnostic and throw a clear error.
 */
async function safeJsonParse(res, label) {
  const ct = res.headers.get("content-type") || "";

  if (!ct.includes("json")) {
    const preview = (await res.text()).slice(0, 300);
    console.error(
      `[viagogo] ${label} returned non-JSON (${res.status}, content-type: ${ct}):`,
      preview
    );
    throw new Error(
      `${label}: expected JSON but got ${ct || "unknown"} (status ${res.status}). ` +
        "Cookies may be expired — refresh SecondaryCookies.env."
    );
  }

  return res.json();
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

/** Parse "Only 3% of tickets left" -> 3 */
function parseTicketPercentage(msg) {
  if (!msg) return null;
  const m = msg.match(/(\d+)%/);
  return m ? parseInt(m[1], 10) : null;
}

/* ======================================================================
 * Simple in-memory search cache (avoids re-hitting step-1 on pagination)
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
 * Step 1 — Grouped Search (POST)
 * ====================================================================== */
async function viagogoSearch(query) {
  const cached = getCachedSearch(query);
  if (cached) return cached;

  const searchGuid = randomUUID().toUpperCase();

  const body = new URLSearchParams({
    text: query,
    searchGuid,
    searchType: "2",
    appName: "viagogo-home.js",
  });

  const res = await fetch(
    `${VIAGOGO_BASE}/search/groupedsearch?FormatDate=true`,
    {
      method: "POST",
      headers: {
        ...BROWSER_HEADERS,
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        Cookie: SEARCH_COOKIE,
        Origin: VIAGOGO_BASE,
        Referer: `${VIAGOGO_BASE}/`,
        "X-Csrf-Token": SEARCH_RVT,
      },
      body: body.toString(),
    }
  );

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    console.error(`[viagogo] Search returned ${res.status}:`, text.slice(0, 300));
    throw new Error(`Viagogo search returned ${res.status}`);
  }

  const data = await safeJsonParse(res, "Viagogo search");

  // First group with entity=5 holds category results
  const categoryGroup = data.resultsWithMetadata?.find(
    (r) => r.results?.entity === 5
  );

  if (!categoryGroup?.results?.results?.length) {
    return null;
  }

  const first = categoryGroup.results.results[0];
  const pathOnly = (first.url || "").split("?")[0];

  const result = {
    categoryPath: pathOnly,
    categoryId: first.id,
    title: first.title,
    totalEvents: first.numberRelationships,
  };

  setCachedSearch(query, result);
  return result;
}

/* ======================================================================
 * Step 2 — Event Listing (POST with empty body, params in URL)
 * ====================================================================== */
async function viagogoEvents(categoryPath, categoryId, pageIndex = 0, dateFrom = null, dateTo = null) {
  // If date filter is active, use dates=4 with from/to; otherwise dates=0 with null
  const datesParam = dateFrom && dateTo
    ? `4,${dateFrom},${dateTo}`
    : "0,null,null";
  const fromParam = dateFrom || "null";
  const toParam = dateTo || "null";

  const params = new URLSearchParams({
    gridFilterType: "0",
    homeAwayFilterType: "0",
    sortBy: "0",
    dates: datesParam,
    location: "38.963745,35.243322",
    nearbyGridRadius: "50",
    venueIdFilterType: "0",
    eventViewType: "0",
    round: "0",
    opponentCategoryId: "0",
    passLengthType: "0",
    timeOfDayType: "0",
    eventBooleanFilters: JSON.stringify({
      "0": 0,
      "1": 0,
      "2": 0,
      "4": 0,
      "5": 0,
    }),
    pageIndex: String(pageIndex),
    primaryPage: String(pageIndex),
    restPage: String(pageIndex + 1),
    method: "GetListEvents",
    categoryId: String(categoryId),
    searchGuid: "null",
    auth: "null",
    paidSearchLocation: "null",
    from: fromParam,
    to: toParam,
    lat: "38.963745",
    lon: "35.243322",
    cc: "TR",
    genreId: "undefined",
    radiusFrom: "80467",
    radiusTo: "null",
    eventCountryType: "0",
  });

  const url = `${VIAGOGO_BASE}${categoryPath}?${params.toString()}`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      ...BROWSER_HEADERS,
      "Content-Type": "application/json",
      Cookie: RESULT_COOKIE,
      Origin: VIAGOGO_BASE,
      Referer: `${VIAGOGO_BASE}${categoryPath}`,
      "X-Csrf-Token": RESULT_RVT,
    },
    body: "",
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    console.error(`[viagogo] Events returned ${res.status}:`, text.slice(0, 300));
    throw new Error(`Viagogo events returned ${res.status}`);
  }

  return safeJsonParse(res, "Viagogo events");
}

/* ======================================================================
 * Normalize a Viagogo event item to the common frontend format
 * ====================================================================== */
function normalizeEvent(item) {
  const [day = "", month = ""] = (item.formattedDate || "").split(" ");

  const merchMsg =
    item.highPriorityMerchandisingMessage?.message?.message || null;
  const ticketPercentage = parseTicketPercentage(merchMsg);

  const locParts = (item.formattedVenueLocation || "").split(", ");
  const city = locParts[0] || item.venueCity || "";
  const country = locParts.slice(1).join(", ") || item.countryName || "";

  return {
    id: item.eventId,
    name: item.name,
    month,
    day,
    dayOfWeek: item.dayOfWeek || "",
    time: item.formattedTime || "TBA",
    countryFlag: countryCodeToFlag(item.countryCode),
    countryCode: item.countryCode || "",
    city,
    country,
    venue: item.venueName || "",
    ticketPercentage,
    ticketMessage: merchMsg,
    eventUrl: item.url || null,
    isTbd: item.isTbd || false,
    countdown: item.eventCountdownMessage || null,
  };
}

/* ======================================================================
 * Public API — fetchViagogoEvents(query, page)
 *   page is 1-indexed (default 1)
 *   Returns: { events, total, pageSize, currentPage, totalPages, title }
 * ====================================================================== */
export async function fetchViagogoEvents(query, page = 1, options = {}) {
  const { dateFrom = null, dateTo = null } = options;

  // Step 1: search for category
  const searchResult = await viagogoSearch(query);

  if (!searchResult) {
    return {
      events: [],
      total: 0,
      pageSize: 6,
      currentPage: page,
      totalPages: 0,
      title: null,
    };
  }

  const { categoryPath, categoryId, title } = searchResult;

  // Step 2: fetch events (convert 1-indexed page to 0-indexed pageIndex)
  const eventsData = await viagogoEvents(categoryPath, categoryId, page - 1, dateFrom, dateTo);

  const grid = eventsData.restGrid || {};
  const items = grid.items || [];
  const totalCount = grid.totalCount || 0;
  const pageSize = grid.pageSize || 6;
  const totalPages = Math.ceil(totalCount / pageSize);

  const events = items.map(normalizeEvent);

  return {
    events,
    total: totalCount,
    pageSize,
    currentPage: page,
    totalPages,
    title,
  };
}
