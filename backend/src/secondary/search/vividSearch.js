import {
  getVividHeaders,
  updateVividCookiesFromResponse,
  VIVID_BASE,
} from "../shared/vividCookieStore.js";

/** Convert ISO 3166-1 alpha-2 country code to flag emoji */
function countryCodeToFlag(cc) {
  if (!cc || cc.length !== 2) return "🏳️";
  return String.fromCodePoint
    ? String.fromCodePoint(
        ...cc
          .toUpperCase()
          .split("")
          .map((c) => c.charCodeAt(0) + 127397)
      )
    : "🏳️";
}

/* ======================================================================
 * Step 1 — Search performer
 * ====================================================================== */
async function vividSuggestSearch(query) {
  const url = `${VIVID_BASE}/hermes/api/v1/search-suggestions?query=${encodeURIComponent(
    query
  )}&includeIpAddress=false&radius=8045000`;

  const headers = getVividHeaders();
  const res = await fetch(url, { method: "GET", headers });
  updateVividCookiesFromResponse(res);

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    console.warn(`[vivid] Search returned ${res.status}: ${text.slice(0, 150)}`);
    throw new Error(`Vivid search returned ${res.status}`);
  }

  const data = await res.json();
  const performer = data.performers?.[0];

  if (!performer) {
    return null;
  }

  return {
    performerId: performer.id,
    performerName: performer.name,
  };
}

/* ======================================================================
 * Step 2 — Productions (Events) API
 * ====================================================================== */
async function vividEvents(performerId, dateFrom = null, dateTo = null) {
  let url = `${VIVID_BASE}/hermes/api/v1/productions?page=1&pageSize=100&performerId=${performerId}&currency=EUR&countryCode=TR`;

  if (dateFrom && dateTo) {
    const startDate = dateFrom.slice(0, 10);
    const endDate = dateTo.slice(0, 10);
    url += `&startDate=${startDate}&endDate=${endDate}`;
  }

  const headers = getVividHeaders();
  const res = await fetch(url, { method: "GET", headers });
  updateVividCookiesFromResponse(res);

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    console.warn(`[vivid] Events returned ${res.status}: ${text.slice(0, 150)}`);
    throw new Error(`Vivid events returned ${res.status}`);
  }

  const data = await res.json();
  return data.items || [];
}

/* ======================================================================
 * Normalize a Vivid event item to the common frontend format
 * ====================================================================== */
function normalizeEvent(item) {
  let month = "";
  let day = "";
  let dayOfWeek = "";
  let time = "TBA";

  if (item.localDate) {
    try {
      const datePart = item.localDate.slice(0, 19);
      const d = new Date(datePart);
      if (!isNaN(d.getTime())) {
        month = d.toLocaleString("en", { month: "short" }).toUpperCase();
        day = String(d.getDate());
        dayOfWeek = d.toLocaleString("en", { weekday: "short" });
        time = datePart.slice(11, 16);
      }
    } catch {
      // Use fallback
    }
  }

  const venue = item.venue || {};
  const cc = venue.countryCode || "";

  let ticketMessage = null;
  const eurMinPrice = item.localPrices?.minPrice || item.localPrices?.minAipPrice;
  if (eurMinPrice != null) {
    ticketMessage = `From €${Math.round(eurMinPrice)}`;
  } else if (item.minPrice != null) {
    ticketMessage = `From $${item.minPrice}`;
  } else if (item.listingCount) {
    ticketMessage = `${item.listingCount} listings`;
  }

  const webPath = item.webPath || item.organicUrl || "";
  const eventUrl = webPath ? `${VIVID_BASE}${webPath}` : null;

  return {
    id: item.id,
    name: item.name || "",
    month,
    day,
    dayOfWeek,
    time,
    countryFlag: countryCodeToFlag(cc),
    countryCode: cc,
    city: venue.city || "",
    country: venue.state ? `${venue.city}, ${venue.state}` : (venue.countryCode || ""),
    venue: venue.name || "",
    ticketPercentage: null,
    ticketMessage,
    eventUrl,
    isTbd: Boolean(item.dateTbd || item.timeTbd),
    countdown: null,
  };
}

/* ======================================================================
 * Public API — fetchVividEvents(query, page, options)
 * ====================================================================== */
const PAGE_SIZE = 30;

export async function fetchVividEvents(query, page = 1, options = {}) {
  const { dateFrom = null, dateTo = null } = options;

  const performerInfo = await vividSuggestSearch(query);
  if (!performerInfo) {
    return {
      events: [],
      total: 0,
      pageSize: PAGE_SIZE,
      currentPage: page,
      totalPages: 0,
      title: null,
    };
  }

  const items = await vividEvents(performerInfo.performerId, dateFrom, dateTo);

  const totalCount = items.length;
  const totalPages = Math.ceil(totalCount / PAGE_SIZE);

  const startIdx = (page - 1) * PAGE_SIZE;
  const pageRows = items.slice(startIdx, startIdx + PAGE_SIZE);

  const events = pageRows.map(normalizeEvent);

  return {
    events,
    total: totalCount,
    pageSize: PAGE_SIZE,
    currentPage: page,
    totalPages,
    title: performerInfo.performerName,
  };
}
