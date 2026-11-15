/**
 * Ticketmaster Primary Event Search Service
 * 
 * Fetches and normalizes event listings across Ticketmaster domains
 * (UK, DE, NL, ES, FR, etc.) using SSR hydration data and the artist events API.
 * 
 * Architecture:
 * 1. Fetches Next.js search page (https://www.ticketmaster.co.uk/search?q={query})
 * 2. Extracts __NEXT_DATA__ JSON containing RTK Query cache (topSuggestions & searchEvents)
 * 3. Identifies matching attraction (artist) and fetches complete multi-country tour events
 * 4. Gracefully falls back to direct searchEvents and continental domains (e.g. ticketmaster.de)
 * 5. Normalizes all dates, venues, URLs, and country codes to match system standard
 */

/* ======================================================================
 * Helpers
 * ====================================================================== */

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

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

/** Extract clean event date (YYYY-MM-DD) from ISO date string */
function extractEventDate(isoDateStr) {
  if (!isoDateStr) return null;
  const cleaned = String(isoDateStr).trim();
  const match = cleaned.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

/** Extract event time (HH:mm) from ISO date string */
function extractEventTime(isoDateStr) {
  if (!isoDateStr) return "TBA";
  const cleaned = String(isoDateStr).trim();
  if (cleaned.length >= 16 && cleaned.includes("T")) {
    return cleaned.slice(11, 16);
  }
  return "TBA";
}

/** Clean up tracking parameters from Ticketmaster URL */
function cleanTicketmasterUrl(rawUrl, defaultDomain = "https://www.ticketmaster.co.uk") {
  if (!rawUrl) return "";
  try {
    const parsed = new URL(rawUrl, defaultDomain);
    // Keep origin + pathname
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return String(rawUrl).split("?")[0];
  }
}

/** Fetch Next.js SSR search page and extract __NEXT_DATA__ queries */
async function fetchNextDataQueries(searchUrl) {
  const res = await fetch(searchUrl, {
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9,de;q=0.8,nl;q=0.8,fr;q=0.8",
    },
  });

  if (!res.ok) {
    throw new Error(`Ticketmaster search HTTP error ${res.status} for ${searchUrl}`);
  }

  const html = await res.text();
  const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!match) {
    return { queries: {}, html };
  }

  try {
    const nextData = JSON.parse(match[1]);
    const queries = nextData.props?.pageProps?.initialReduxState?.api?.queries || {};
    return { queries, html };
  } catch (err) {
    console.error("[ticketmasterSearch] Failed to parse __NEXT_DATA__:", err.message);
    return { queries: {}, html };
  }
}

/** Normalize raw Ticketmaster event to system standard format */
function normalizeTicketmasterEvent(ev, defaultCountry = "GB") {
  const rawDate = ev.dates?.startDate || ev.dates?.localDate || "";
  const eventDate = extractEventDate(rawDate);
  const time = extractEventTime(rawDate);

  const countryCode = (ev.venue?.countryCode || ev.venue?.country || defaultCountry).toUpperCase();
  const seanceMatch = (ev.url || "").match(/\/idseance\/(\d+)/);

  return {
    id: String(ev.id || ""),
    name: ev.title || ev.name || "",
    eventDate: eventDate || "",
    time,
    dayOfWeek: "",
    city: ev.venue?.city || "",
    venue: ev.venue?.name || "",
    countryCode,
    countryFlag: countryCodeToFlag(countryCode),
    country: ev.venue?.countryName || countryCode,
    eventUrl: cleanTicketmasterUrl(ev.url),
    seanceId: seanceMatch ? seanceMatch[1] : null,
    isAvailable: !ev.soldOut && !ev.cancelled,
    isCancelled: Boolean(ev.cancelled),
    isSoldOut: Boolean(ev.soldOut),
  };
}

/* ======================================================================
 * Core Ticketmaster Search Implementation
 * ====================================================================== */

// Artist events API sayfa sınırı (20 etkinlik / sayfa → en fazla 200 etkinlik)
const ARTIST_MAX_PAGES = 10;

/**
 * Searches Ticketmaster for artists, events, and tours.
 * 
 * @param {string} query - Artist or event name (e.g. "Muse", "Oasis")
 * @param {object} options - Search options (dateFrom, dateTo, domain)
 * @returns {Promise<Array<object>>} Array of normalized event objects
 */
export async function searchTicketmasterRaw(query, options = {}) {
  const { dateFrom = null, dateTo = null, preferredDomain = "co.uk" } = options;
  const trimmed = (query || "").trim();
  if (!trimmed) return [];

  const domainsToTry = [preferredDomain, preferredDomain === "co.uk" ? "de" : "co.uk"];
  let rawEvents = [];

  for (const tld of domainsToTry) {
    const baseUrl = `https://www.ticketmaster.${tld}`;
    const searchUrl = `${baseUrl}/search?q=${encodeURIComponent(trimmed)}`;

    try {
      const { queries } = await fetchNextDataQueries(searchUrl);

      let foundArtistId = null;
      let matchedAttractionTitle = null;

      // 1. Look for topSuggestions attraction
      for (const [k, v] of Object.entries(queries)) {
        if (k.includes("topSuggestions") && Array.isArray(v.data?.results)) {
          const attractions = v.data.results.filter((r) => r.suggestionType === "ATTRACTION");

          // Exact match preferred
          const exact = attractions.find(
            (r) => r.title && r.title.toLowerCase() === trimmed.toLowerCase()
          );
          // Partial match or highest count
          const fallback = attractions.find((r) => r.url && r.url.includes("/artist/"));

          const chosen = exact || fallback;
          if (chosen && chosen.url) {
            const m = chosen.url.match(/\/artist\/(\d+)/);
            if (m) {
              foundArtistId = m[1];
              matchedAttractionTitle = chosen.title;
            }
          }
        }
      }

      // 2. Fetch full artist events across Europe if artist ID found.
      //    API sayfa başına 20 etkinlik veriyor ve önce bu domain'in ülkesini sıralıyor; diğer ülkelerin
      //    tarihleri (ör. co.uk'ta Fransa) sonraki sayfalarda kalıyor. `total`'a kadar tüm sayfalar okunur.
      if (foundArtistId) {
        try {
          const artistApiUrl = `${baseUrl}/api/search/events/artist/${foundArtistId}`;
          const collected = [];
          for (let page = 1; page <= ARTIST_MAX_PAGES; page++) {
            const artistRes = await fetch(page === 1 ? artistApiUrl : `${artistApiUrl}?page=${page}`, {
              headers: {
                "User-Agent": USER_AGENT,
                Accept: "application/json",
              },
            });
            if (!artistRes.ok) break;
            const artistJson = await artistRes.json();
            const pageEvents = Array.isArray(artistJson.events) ? artistJson.events : [];
            collected.push(...pageEvents);
            if (pageEvents.length === 0 || !(collected.length < (artistJson.total || 0))) break;
          }
          if (collected.length > 0) {
            rawEvents = collected;
            break; // Found events, no need to check other domain
          }
        } catch (apiErr) {
          console.warn(`[ticketmasterSearch] Artist events API error on ${tld}:`, apiErr.message);
        }
      }

      // 3. Fallback to direct searchEvents from __NEXT_DATA__
      if (rawEvents.length === 0) {
        for (const [k, v] of Object.entries(queries)) {
          if (k.includes("searchEvents") && Array.isArray(v.data?.events) && v.data.events.length > 0) {
            rawEvents = v.data.events;
            break;
          }
        }
      }

      if (rawEvents.length > 0) {
        break; // Events successfully found
      }
    } catch (domainErr) {
      console.warn(`[ticketmasterSearch] Search error on ${tld}:`, domainErr.message);
    }
  }

  // Normalize all events
  let events = rawEvents.map((ev) => normalizeTicketmasterEvent(ev));

  // Date range filtering (YYYY-MM-DD)
  if (dateFrom || dateTo) {
    const fromStr = dateFrom ? dateFrom.slice(0, 10) : "0000-00-00";
    const toStr = dateTo ? dateTo.slice(0, 10) : "9999-99-99";

    events = events.filter((ev) => {
      if (!ev.eventDate) return true; // keep if unknown
      return ev.eventDate >= fromStr && ev.eventDate <= toStr;
    });
  }

  // Sort chronologically
  events.sort((a, b) => {
    if (!a.eventDate) return 1;
    if (!b.eventDate) return -1;
    return a.eventDate.localeCompare(b.eventDate);
  });

  // Deduplicate by eventId or unique URL
  const seen = new Set();
  events = events.filter((ev) => {
    const key = ev.id || ev.eventUrl;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return events;
}

/* ======================================================================
 * Public API — Standard Pagination Wrapper (fetchTicketmasterEvents)
 * ====================================================================== */

const PAGE_SIZE = 30;

/**
 * Searches Ticketmaster events with standard pagination and options.
 * Matches the interface of fetchViagogoEvents, fetchStubhubEvents, etc.
 * 
 * @param {string} query - Search term
 * @param {number} [page=1] - 1-based page number
 * @param {object} [options={}] - Search options (dateFrom, dateTo, domain)
 */
export async function fetchTicketmasterEvents(query, page = 1, options = {}) {
  const eventsList = await searchTicketmasterRaw(query, options);

  const totalCount = eventsList.length;
  const totalPages = Math.ceil(totalCount / PAGE_SIZE) || 1;

  const startIdx = (page - 1) * PAGE_SIZE;
  const pageRows = eventsList.slice(startIdx, startIdx + PAGE_SIZE);

  const title = pageRows[0]?.name || query;

  return {
    events: pageRows,
    total: totalCount,
    pageSize: PAGE_SIZE,
    currentPage: page,
    totalPages,
    title,
  };
}

// Aliases for convenience
export const ticketmasterSearch = fetchTicketmasterEvents;
export const searchTicketmaster = fetchTicketmasterEvents;
