import {
  getViagogoHeaders,
  updateViagogoCookiesFromResponse,
} from "../shared/viagogoCookieStore.js";

/* ======================================================================
 * Constants & Helpers
 * ====================================================================== */
const STUBHUB_SEARCH_BASE = "https://www.stubhub.com/secure/search";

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

/** Parse Viagogo formatted date string (e.g. "18 Aug", "07 dec.", "6 Dec") into ISO date "YYYY-MM-DD" */
function parseViagogoDate(formattedDate) {
  if (!formattedDate) return null;

  const monthMap = {
    jan: 0, feb: 1, mar: 2, mrt: 2, apr: 3, may: 4, mei: 4, jun: 5,
    jul: 6, aug: 7, sep: 8, oct: 9, okt: 9, nov: 10, dec: 11
  };

  const parts = formattedDate.replace(/\./g, "").trim().split(/\s+/);
  if (parts.length < 2) return null;

  let day, monthStr;
  if (!isNaN(parts[0])) {
    day = parseInt(parts[0], 10);
    monthStr = parts[1].toLowerCase().slice(0, 3);
  } else {
    monthStr = parts[0].toLowerCase().slice(0, 3);
    day = parseInt(parts[1], 10);
  }

  const month = monthMap[monthStr];
  if (month == null || isNaN(day)) return null;

  const now = new Date();
  let year = now.getFullYear();

  // If month is earlier than current month, assume next year
  if (month < now.getMonth()) {
    year += 1;
  }

  const mm = String(month + 1).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${year}-${mm}-${dd}`;
}

/* ======================================================================
 * Fetch Search Events via Direct HTML Search Page (GET)
 * ====================================================================== */
async function viagogoSearchGet(query) {
  const searchUrl = `${STUBHUB_SEARCH_BASE}?q=${encodeURIComponent(query)}`;
  const headers = getViagogoHeaders({
    Accept:
      "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
  });

  const res = await fetch(searchUrl, { headers });
  updateViagogoCookiesFromResponse(res);

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    console.error(`[stubhub-search] Search GET returned ${res.status}:`, text.slice(0, 300));
    throw new Error(`StubHub search returned ${res.status}`);
  }

  const html = await res.text();
  const scriptMatch = html.match(
    /<script\s+id=["']index-data["'][^>]*>([\s\S]*?)<\/script>/i
  );

  if (!scriptMatch || !scriptMatch[1]) {
    console.warn("[stubhub-search] Could not find index-data script in search page HTML.");
    return [];
  }

  try {
    const data = JSON.parse(scriptMatch[1]);

    // 1. Check primary eventGrids ("0")
    const gridItems = data.eventGrids?.["0"]?.items || [];
    if (gridItems.length > 0) {
      return gridItems;
    }

    // 2. Fallback to performerGridSurface items
    const pg = data.performerGridSurface || {};
    const primaryItems = pg.primaryCountryGrid?.items || [];
    const restItems = pg.restGrid?.items || [];
    return [...primaryItems, ...restItems];
  } catch (err) {
    console.error("[stubhub-search] Failed to parse index-data JSON:", err.message);
    return [];
  }
}

function getEventTimestamp(item) {
  // 1. Check exact timestamp if provided by Viagogo common metadata
  const ts = item.eventMetadata?.common?.eventStartDateTime;
  if (typeof ts === "number" && ts > 0) return ts;
  if (typeof ts === "string" && !isNaN(Number(ts))) return Number(ts);

  // 2. Parse formatted date strings
  const isoDate = parseViagogoDate(
    item.formattedDate || item.formattedDateWithoutYear || item.formattedDateWithDayOfWeek
  );
  if (isoDate) {
    const time =
      item.formattedTime && item.formattedTime.includes(":")
        ? item.formattedTime
        : "00:00";
    const d = new Date(`${isoDate}T${time}:00Z`);
    if (!isNaN(d.getTime())) return d.getTime();
  }

  return Infinity;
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
  // 1. Try exact timestamp with venue timezone offset first
  let parsedDate = null;
  const rawTs = item.eventMetadata?.common?.eventStartDateTime;
  const numTs = typeof rawTs === "number" ? rawTs : Number(rawTs);
  if (numTs && numTs > 0) {
    const offsetMs = Number(item.eventMetadata?.common?.venueTimeZoneOffset || 0);
    const localDate = new Date(numTs + offsetMs);
    if (!isNaN(localDate.getTime())) {
      const yyyy = localDate.getUTCFullYear();
      const mm = String(localDate.getUTCMonth() + 1).padStart(2, "0");
      const dd = String(localDate.getUTCDate()).padStart(2, "0");
      parsedDate = `${yyyy}-${mm}-${dd}`;
    }
  }

  // 2. Fallback to parsing formatted date string
  if (!parsedDate) {
    parsedDate = parseViagogoDate(item.formattedDate || item.formattedDateWithoutYear);
  }

  // Use full clean StubHub SEO URL if available, stripping tracking query params
  let cleanUrl = null;
  if (item.url) {
    try {
      const u = new URL(item.url, "https://www.stubhub.com");
      cleanUrl = `${u.origin}${u.pathname}`;
    } catch {
      cleanUrl = item.url;
    }
  } else if (item.eventId) {
    cleanUrl = `https://www.stubhub.com/event/${item.eventId}`;
  }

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
    eventUrl: cleanUrl,
    isTbd: item.isTbd || false,
    countdown: item.eventCountdownMessage || null,
    eventDate: parsedDate || "",
  };
}

/* ======================================================================
 * Public API — fetchViagogoEvents(query, page, options)
 * ====================================================================== */
const PAGE_SIZE = 30;

export async function fetchViagogoEvents(query, page = 1, options = {}) {
  const { dateFrom = null, dateTo = null } = options;

  let rawItems = await viagogoSearchGet(query);

  // Sort chronologically by date & time
  rawItems.sort((a, b) => getEventTimestamp(a) - getEventTimestamp(b));

  // Filter by Date Range if specified
  if (dateFrom || dateTo) {
    const fromStr = dateFrom ? dateFrom.slice(0, 10) : "0000-00-00";
    const toStr = dateTo ? dateTo.slice(0, 10) : "9999-99-99";

    rawItems = rawItems.filter((item) => {
      const parsedDate = parseViagogoDate(item.formattedDate || item.formattedDateWithoutYear);
      if (!parsedDate) return true; // keep if date parsing fails
      return parsedDate >= fromStr && parsedDate <= toStr;
    });
  }

  const totalCount = rawItems.length;
  const totalPages = Math.ceil(totalCount / PAGE_SIZE) || 1;

  const startIdx = (page - 1) * PAGE_SIZE;
  const pageRows = rawItems.slice(startIdx, startIdx + PAGE_SIZE);

  const events = pageRows.map(normalizeEvent);

  const title = events[0]?.name || query;

  return {
    events,
    total: totalCount,
    pageSize: PAGE_SIZE,
    currentPage: page,
    totalPages,
    title,
  };
}
