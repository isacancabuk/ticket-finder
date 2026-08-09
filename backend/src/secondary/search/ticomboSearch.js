import {
  getTicomboHeaders,
  updateTicomboCookiesFromResponse,
  TICOMBO_BASE,
} from "../shared/ticomboCookieStore.js";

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
 * Step 1 — Search Artist / Entity
 * ====================================================================== */
async function ticomboSuggestSearch(query) {
  const url = `${TICOMBO_BASE}/prod/discovery/search/entities?keyword=${encodeURIComponent(
    query
  )}&action=explore&type=artist&page=1&limit=15`;

  const headers = getTicomboHeaders();
  const res = await fetch(url, { method: "GET", headers });
  updateTicomboCookiesFromResponse(res);

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    console.warn(`[ticombo] Search returned ${res.status}: ${text.slice(0, 150)}`);
    throw new Error(`Ticombo search returned ${res.status}`);
  }

  const data = await res.json();
  const artist = data.payload?.results?.[0];

  if (!artist) {
    return null;
  }

  return {
    entityId: artist.entityId || artist.id,
    artistName: artist.name,
  };
}

/* ======================================================================
 * Step 2 — Fetch Events API
 * ====================================================================== */
async function ticomboEvents(entityId, dateFrom = null, dateTo = null) {
  let url = `${TICOMBO_BASE}/prod/discovery/search/events?lean=list&artistIds=${entityId}&allInPricing=true&page=1&limit=120&sort=upcoming`;

  if (dateFrom && dateTo) {
    try {
      const localStartDate = new Date(`${dateFrom.slice(0, 10)}T00:00:00.000Z`).getTime();
      const localEndDate = new Date(`${dateTo.slice(0, 10)}T23:59:59.059Z`).getTime();
      url = `${TICOMBO_BASE}/prod/discovery/search/events?keyword=&lean=list&artistIds=${entityId}&localStartDate=${localStartDate}&localEndDate=${localEndDate}&allInPricing=true&page=1&limit=120&sort=upcoming`;
    } catch {
      // Fallback to standard URL without timestamp parameters if date parsing fails
    }
  }

  const headers = getTicomboHeaders();
  const res = await fetch(url, { method: "GET", headers });
  updateTicomboCookiesFromResponse(res);

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    console.warn(`[ticombo] Events returned ${res.status}: ${text.slice(0, 150)}`);
    throw new Error(`Ticombo events returned ${res.status}`);
  }

  const data = await res.json();
  const results = data.payload?.results || [];

  // Filter out empty / "NO TICKETS NOW / SUBSCRIBE" dummy events
  const validEvents = results.filter((item) => {
    const inv = item.inventory || {};
    const listing = item.listing || {};
    
    // Check if tickets are available / pricing exists
    const hasTickets = inv.hasTickets === true || (inv.forSale != null && inv.forSale > 0) || (listing.availableTickets != null && listing.availableTickets > 0);
    const hasPrice = inv.startPrice != null || inv.finalStartPrice != null || listing.startPrice != null;

    return hasTickets || hasPrice;
  });

  // Deduplicate by date + city + venue in case duplicates remain
  const deduplicatedMap = new Map();

  for (const item of validEvents) {
    const dateStr = item.date?.start?.slice(0, 10) || item.date?.from?.slice(0, 10) || "";
    const cityStr = (item.location?.city || "").toLowerCase().trim();
    const venueStr = (item.venue?.name || item.location?.venue || "").toLowerCase().trim();
    const key = `${dateStr}_${cityStr}_${venueStr}`;

    const existing = deduplicatedMap.get(key);
    if (!existing) {
      deduplicatedMap.set(key, item);
    } else {
      // If candidate has active tickets while existing does not, swap
      const existingTickets = existing.inventory?.forSale || 0;
      const currentTickets = item.inventory?.forSale || 0;
      if (currentTickets > existingTickets) {
        deduplicatedMap.set(key, item);
      }
    }
  }

  return Array.from(deduplicatedMap.values());
}

/* ======================================================================
 * Normalize a Ticombo event item to the common frontend format
 * ====================================================================== */
function normalizeEvent(item) {
  let month = "";
  let day = "";
  let dayOfWeek = "";
  let time = "TBA";

  const dateRaw = item.date?.start || item.date?.from;
  if (dateRaw) {
    try {
      const d = new Date(dateRaw);
      if (!isNaN(d.getTime())) {
        month = d.toLocaleString("en", { month: "short" }).toUpperCase();
        day = String(d.getDate());
        dayOfWeek = d.toLocaleString("en", { weekday: "short" });
        if (!item.date?.tbdTime) {
          time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
        }
      }
    } catch {
      // Use fallback
    }
  }

  const loc = item.location || {};
  const venue = item.venue || {};
  const cc = loc.country || "";

  const inv = item.inventory || {};
  const listing = item.listing || {};
  const startPrice = inv.finalStartPrice || inv.startPrice || listing.finalStartPrice || listing.startPrice;
  const ticketCount = inv.forSale || listing.availableTickets;

  let ticketMessage = null;
  if (startPrice != null) {
    ticketMessage = `From €${Number(startPrice).toFixed(0)}`;
  } else if (ticketCount != null && ticketCount > 0) {
    ticketMessage = `${ticketCount} tickets`;
  }

  const safeUrlName = item.safeUrlName || item.translations?.[0]?.safeUrlName || "event";
  const eventId = item.eventId || item._id || item.id;
  const eventUrl = eventId
    ? `${TICOMBO_BASE}/en/music-tickets/${safeUrlName}/${eventId}?quantity=0`
    : `${TICOMBO_BASE}/en/discover/${safeUrlName}`;

  return {
    id: item.eventId,
    name: item.name || "Muse",
    month,
    day,
    dayOfWeek,
    time,
    countryFlag: countryCodeToFlag(cc),
    countryCode: cc,
    city: loc.city || "",
    country: loc.state ? `${loc.city}, ${loc.state}` : cc,
    venue: venue.name || loc.venue || "",
    ticketPercentage: null,
    ticketMessage,
    eventUrl,
    isTbd: Boolean(item.date?.tbdTime || item.date?.tbdDate),
    countdown: null,
  };
}

/* ======================================================================
 * Public API — fetchTicomboEvents(query, page, options)
 * ====================================================================== */
const PAGE_SIZE = 30;

export async function fetchTicomboEvents(query, page = 1, options = {}) {
  const { dateFrom = null, dateTo = null } = options;

  const artistInfo = await ticomboSuggestSearch(query);
  if (!artistInfo) {
    return {
      events: [],
      total: 0,
      pageSize: PAGE_SIZE,
      currentPage: page,
      totalPages: 0,
      title: null,
    };
  }

  const items = await ticomboEvents(artistInfo.entityId, dateFrom, dateTo);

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
    title: artistInfo.artistName,
  };
}
