/**
 * TixStock General Search (Explore Events by City & Date Range)
 *
 * Uses Algolia's public search API on tx-trade.com / tixstock.com.
 * Supports filtering by city name, country, and date range.
 */

const ALGOLIA_URL =
  "https://f7og3i0bkj-dsn.algolia.net/1/indexes/*/queries?x-algolia-agent=Algolia%20for%20JavaScript%20(4.18.0)%3B%20Browser&x-algolia-application-id=F7OG3I0BKJ&x-algolia-api-key=d30249901497557fd15833ffb79a02a6";

const TIXSTOCK_BASE = "https://tx-trade.com";

const CITY_TRANSLATIONS = {
  // France & Paris Metropolitan Area (Stade de France & Paris La Défense Arena)
  paris: ["Paris", "Saint-Denis", "Nanterre", "Boulogne-Billancourt"],
  "saint-denis": ["Saint-Denis", "Paris"],
  "saint denis": ["Saint-Denis", "Paris"],
  "saint-dennis": ["Saint-Denis", "Paris"],
  "saint dennis": ["Saint-Denis", "Paris"],
  "st denis": ["Saint-Denis", "Paris"],
  "st-denis": ["Saint-Denis", "Paris"],
  nanterre: ["Nanterre", "Paris"],

  // UK & London Metropolitan Area (Wembley Stadium, O2, etc.)
  london: ["London", "Wembley", "Twickenham", "Stratford", "Greenwich"],
  wembley: ["Wembley", "London"],

  // USA Major Metropolitan & Stadium Areas
  "los angeles": ["Los Angeles", "Inglewood", "Pasadena", "Anaheim"],
  la: ["Los Angeles", "Inglewood", "Pasadena", "Anaheim"],
  inglewood: ["Inglewood", "Los Angeles"],
  "new york": ["New York", "Brooklyn", "Queens", "Bronx", "East Rutherford", "Elmont", "Flushing"],
  nyc: ["New York", "Brooklyn", "Queens", "Bronx", "East Rutherford", "Elmont", "Flushing"],
  "east rutherford": ["East Rutherford", "New York"],
  miami: ["Miami", "Miami Gardens", "Sunrise"],
  dallas: ["Dallas", "Arlington", "Fort Worth"],
  "san francisco": ["San Francisco", "Santa Clara", "Oakland", "San Jose"],

  // Italy
  milan: ["Milan", "Milano", "Assago", "San Siro"],
  milano: ["Milan", "Milano", "Assago", "San Siro"],
  rome: ["Rome", "Roma"],
  roma: ["Rome", "Roma"],

  // Germany, Austria & Switzerland
  munich: ["Munich", "München"],
  münchen: ["Munich", "München"],
  cologne: ["Cologne", "Köln"],
  köln: ["Cologne", "Köln"],
  vienna: ["Vienna", "Wien"],
  wien: ["Vienna", "Wien"],
  zurich: ["Zurich", "Zürich"],
  zürich: ["Zurich", "Zürich"],
  geneva: ["Geneva", "Genève", "Genf"],
  genève: ["Geneva", "Genève", "Genf"],

  // Spain & Portugal
  madrid: ["Madrid", "Getafe", "Leganés"],
  barcelona: ["Barcelona", "Badalona", "Cornellà de Llobregat"],
  lisbon: ["Lisbon", "Lisboa"],
  lisboa: ["Lisbon", "Lisboa"],

  // Other European Metros
  amsterdam: ["Amsterdam", "Amstelveen"],
  brussels: ["Brussels", "Bruxelles"],
  bruxelles: ["Brussels", "Bruxelles"],
  prague: ["Prague", "Praha"],
  praha: ["Prague", "Praha"],
  istanbul: ["Istanbul", "İstanbul"],
  "i̇stanbul": ["Istanbul", "İstanbul"],
};

/**
 * Generate English + Local language variants for a city name.
 * Prevents missing events due to database language inconsistencies (e.g. Munich vs München, Paris vs Saint-Denis).
 */
function getCityVariants(cityName) {
  if (!cityName) return [];
  const clean = cityName.split(",")[0].trim();
  const lower = clean.toLowerCase();

  const set = new Set();
  if (clean) set.add(clean);

  if (CITY_TRANSLATIONS[lower]) {
    CITY_TRANSLATIONS[lower].forEach((c) => set.add(c));
  }

  const normalized = clean.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (normalized && normalized !== clean) {
    set.add(normalized);
  }

  return Array.from(set);
}

/**
 * Search explore events on TixStock by city name, lat/lon, or date range.
 *
 * @param {object} opts
 * @param {string|null} [opts.cityName] - e.g. "Munich", "München", "Madrid", "London"
 * @param {number|null} [opts.lat] - Latitude for fallback geocoding if cityName is empty
 * @param {number|null} [opts.lon] - Longitude for fallback geocoding if cityName is empty
 * @param {number} [opts.page=1] - 1-indexed page number
 * @param {string|null} [opts.startDate] - "YYYY-MM-DD"
 * @param {string|null} [opts.endDate] - "YYYY-MM-DD"
 * @returns {Promise<{events: Array, total: number, page: number, hasMore: boolean}>}
 */
export async function fetchTixstockExploreEvents({
  cityName = null,
  lat = null,
  lon = null,
  page = 1,
  startDate = null,
  endDate = null,
}) {
  const nowUnix = Math.floor(Date.now() / 1000);
  const fromSec = startDate
    ? Math.floor(new Date(`${startDate.slice(0, 10)}T00:00:00.000Z`).getTime() / 1000)
    : nowUnix;
  const toSec = endDate
    ? Math.floor(new Date(`${endDate.slice(0, 10)}T23:59:59.999Z`).getTime() / 1000)
    : 2147483647;

  let filterStr = `is_source_tixstock=1 AND (event_date_local:${fromSec} TO ${toSec} OR event_date_local = 0)`;

  // Clean city name if provided
  let targetCity = (cityName || "").trim();

  const variants = getCityVariants(targetCity);
  if (variants.length > 0) {
    const cityFilters = variants
      .map((c) => `city: "${c}" OR venue_name: "${c}"`)
      .join(" OR ");
    filterStr += ` AND (${cityFilters})`;
  }

  const hitsPerPage = 50;
  const algoliaPage = Math.max(0, page - 1);

  const payload = {
    requests: [
      {
        indexName: "events",
        query: "",
        params: `hitsPerPage=${hitsPerPage}&page=${algoliaPage}&attributesToHighlight=[]&attributesToRetrieve=id,name,event_date_local,event_date_utc,venue_name,city,map_url&filters=${encodeURIComponent(filterStr)}`,
      },
    ],
  };

  console.log(
    `[tixstock-general] Fetching explore events: city="${targetCity || "ALL"}" (variants: ${variants.join(", ")}), page=${page}, dates=${startDate || "NOW"} to ${endDate || "∞"}`
  );

  try {
    const res = await fetch(ALGOLIA_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      console.warn(`[tixstock-general] Algolia returned ${res.status}: ${text.slice(0, 150)}`);
      throw new Error(`TixStock Algolia explore returned ${res.status}`);
    }

    const data = await res.json();
    const resultObj = data.results?.[0] || {};
    const hits = resultObj.hits || [];
    const totalHits = resultObj.nbHits || hits.length;
    const totalPages = resultObj.nbPages || Math.ceil(totalHits / hitsPerPage) || 1;

    const events = hits.map((hit) => {
      let dayOfWeek = "";
      let formattedDate = "";
      let formattedTime = "TBA";
      let isoDate = null;

      if (hit.event_date_local) {
        try {
          const d = new Date(hit.event_date_local * 1000);
          if (!isNaN(d.getTime())) {
            isoDate = d.toISOString();
            dayOfWeek = d.toLocaleString("en", { weekday: "short" });
            formattedDate = `${d.getDate()} ${d.toLocaleString("en", { month: "short" })}`;
            formattedTime = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
          }
        } catch {}
      }

      const eventUrl = `${TIXSTOCK_BASE}/events/${hit.id}`;

      return {
        id: hit.id,
        eventId: hit.id,
        name: hit.name || "Event",
        url: eventUrl,
        eventUrl,
        mapUrl: hit.map_url || null,
        imageUrl: "",
        dayOfWeek,
        formattedDate,
        formattedTime,
        isTbd: false,
        venueName: hit.venue_name || "",
        venueLocation: hit.city || "",
        minPrice: null,
        maxPrice: null,
        ticketCount: 0,
        category: "",
        subcategory: "",
        eventDate: isoDate,
      };
    });

    return {
      events,
      total: totalHits,
      page,
      totalPages,
      hasMore: page < totalPages,
    };
  } catch (err) {
    console.error("[tixstock-general] Explore error:", err.message);
    throw err;
  }
}
