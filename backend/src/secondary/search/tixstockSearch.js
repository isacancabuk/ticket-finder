/**
 * TixStock Search Module (via Algolia Public Search API)
 *
 * TixStock uses Algolia's public search API on tx-trade.com / tixstock.com.
 * Requires no cookies, WAF tokens, or session headers.
 */

const ALGOLIA_URL =
  "https://f7og3i0bkj-dsn.algolia.net/1/indexes/*/queries?x-algolia-agent=Algolia%20for%20JavaScript%20(4.18.0)%3B%20Browser&x-algolia-application-id=F7OG3I0BKJ&x-algolia-api-key=d30249901497557fd15833ffb79a02a6";

const TIXSTOCK_BASE = "https://tx-trade.com";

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

/** Parse country code and name from venue string (e.g. "Hallenstadion Zürich, Zürich, Switzerland" or "Englewood, United States") */
function parseVenueInfo(venueStr, cityStr) {
  if (!venueStr) return { venue: "", city: cityStr || "", country: "", countryCode: "", countryFlag: "🏳️" };

  const parts = venueStr.split(",").map((p) => p.trim());
  let countryName = "";
  let extractedCity = cityStr || "";

  if (parts.length >= 2) {
    countryName = parts[parts.length - 1];
    if (!extractedCity && parts.length >= 3) {
      extractedCity = parts[parts.length - 2];
    }
  }

  const countryMap = {
    "united states": "US",
    "united kingdom": "GB",
    "uk": "GB",
    "switzerland": "CH",
    "germany": "DE",
    "france": "FR",
    "spain": "ES",
    "italy": "IT",
    "netherlands": "NL",
    "australia": "AU",
    "poland": "PL",
    "austria": "AT",
    "belgium": "BE",
    "sweden": "SE",
    "turkey": "TR",
    "türkiye": "TR"
  };

  const countryCode = countryMap[countryName.toLowerCase()] || "";
  const countryFlag = countryCodeToFlag(countryCode);

  return {
    venue: venueStr,
    city: extractedCity,
    country: countryName,
    countryCode,
    countryFlag
  };
}

/**
 * Normalize an Algolia event hit to the common frontend Secondary event format
 */
function normalizeEvent(hit) {
  let month = "";
  let day = "";
  let dayOfWeek = "";
  let time = "TBA";
  let isoDate = null;

  if (hit.event_date_local) {
    try {
      const d = new Date(hit.event_date_local * 1000);
      if (!isNaN(d.getTime())) {
        // event_date_local encodes venue-local wall time as epoch → read as UTC
        isoDate = d.toISOString().slice(0, 10);
        month = d.toLocaleString("en", { month: "short", timeZone: "UTC" }).toUpperCase();
        day = String(d.getUTCDate());
        dayOfWeek = d.toLocaleString("en", { weekday: "short", timeZone: "UTC" });
        time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
      }
    } catch {}
  }

  const { city, country, countryCode, countryFlag, venue } = parseVenueInfo(hit.venue_name, hit.city);

  const eventUrl = `${TIXSTOCK_BASE}/events/${hit.id}`;

  return {
    id: hit.id,
    name: hit.name || "Event",
    month,
    day,
    dayOfWeek,
    time,
    countryFlag,
    countryCode,
    city,
    country,
    venue,
    ticketPercentage: null,
    ticketMessage: null,
    eventUrl,
    isTbd: false,
    countdown: null,
    minPrice: null,
    ticketCount: 0,
    imageUrl: "",
    eventDate: isoDate,
    eventCountry: country,
    mapUrl: hit.map_url || null
  };
}

/**
 * Search events on TixStock by event name
 *
 * @param {string} query - Search query (e.g. "muse")
 * @param {number} [page=1] - Page number (1-indexed)
 * @param {object} [options={}] - Options ({ dateFrom, dateTo })
 */
export async function fetchTixstockEvents(query, page = 1, options = {}) {
  const { dateFrom = null, dateTo = null } = options;

  console.log(
    `[tixstock] Searching query="${query}", page=${page}` +
      (dateFrom ? `, dateFrom=${dateFrom}` : "") +
      (dateTo ? `, dateTo=${dateTo}` : "")
  );

  let filterStr = `is_source_tixstock=1`;
  const nowUnix = Math.floor(Date.now() / 1000);

  if (dateFrom || dateTo) {
    const fromSec = dateFrom ? Math.floor(new Date(`${dateFrom.slice(0, 10)}T00:00:00.000Z`).getTime() / 1000) : nowUnix;
    const toSec = dateTo ? Math.floor(new Date(`${dateTo.slice(0, 10)}T23:59:59.999Z`).getTime() / 1000) : 2147483647;
    filterStr += ` AND event_date_local:${fromSec} TO ${toSec}`;
  } else {
    filterStr += ` AND (event_date_local >= ${nowUnix} OR event_date_local = 0)`;
  }

  const payload = {
    requests: [
      {
        indexName: "events",
        query: query,
        params: `hitsPerPage=50&attributesToHighlight=[]&attributesToRetrieve=id,name,event_date_local,event_date_utc,venue_name,city,map_url&filters=${encodeURIComponent(filterStr)}`
      }
    ]
  };

  try {
    const res = await fetch(ALGOLIA_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      console.warn(`[tixstock] Search returned ${res.status}: ${text.slice(0, 150)}`);
      throw new Error(`TixStock search returned ${res.status}`);
    }

    const data = await res.json();
    const resultObj = data.results?.[0] || {};
    const hits = resultObj.hits || [];

    const normalizedEvents = hits.map(normalizeEvent);

    // Preserve Algolia relevance ranking order (exact event name matches rank first)

    const pageSize = 30;
    const totalCount = normalizedEvents.length;
    const totalPages = Math.ceil(totalCount / pageSize) || 1;
    const startIdx = (page - 1) * pageSize;
    const pageEvents = normalizedEvents.slice(startIdx, startIdx + pageSize);

    console.log(`[tixstock] Returning ${pageEvents.length} events (total: ${totalCount}) for query="${query}"`);

    return {
      events: pageEvents,
      total: totalCount,
      pageSize,
      currentPage: page,
      totalPages,
      hasMore: page < totalPages,
    };
  } catch (err) {
    console.error("[tixstock] Search error:", err.message);
    throw err;
  }
}
