/**
 * Shared Geocoding Service — City autocomplete via curated dataset + Nominatim (OpenStreetMap)
 *
 * Supports instant autocomplete for major entertainment/sports cities, stadium suburbs
 * (e.g. Saint-Denis, Wembley, Inglewood, East Rutherford), and common typos/aliases.
 * Reusable across all general search implementations (Viagogo, StubHub, TixStock, etc.)
 */

const NOMINATIM_BASE = "https://nominatim.openstreetmap.org/search";
const MIN_QUERY_LENGTH = 2;

/* ======================================================================
 * Curated Popular Cities & Stadium Suburbs (Instant 0ms lookup)
 * ====================================================================== */
const POPULAR_CITIES = [
  // France
  { name: "Paris", displayName: "Paris, Île-de-France, France", lat: 48.8566, lon: 2.3522, country: "France", countryCode: "FR", aliases: ["paris", "pari", "parıs"] },
  { name: "Saint-Denis", displayName: "Saint-Denis (Stade de France), Île-de-France, France", lat: 48.9383, lon: 2.3627, country: "France", countryCode: "FR", aliases: ["saint-denis", "saint denis", "saint-dennis", "saint dennis", "st denis", "st-denis", "stade de france", "saint deni", "saintdenis"] },
  { name: "Nanterre", displayName: "Nanterre (Paris La Défense Arena), France", lat: 48.8924, lon: 2.2071, country: "France", countryCode: "FR", aliases: ["nanterre", "la defense", "paris la defense"] },
  { name: "Lyon", displayName: "Lyon, Auvergne-Rhône-Alpes, France", lat: 45.7640, lon: 4.8357, country: "France", countryCode: "FR", aliases: ["lyon", "lion"] },
  { name: "Marseille", displayName: "Marseille, Provence-Alpes-Côte d'Azur, France", lat: 43.2965, lon: 5.3698, country: "France", countryCode: "FR", aliases: ["marseille", "marsilya"] },
  { name: "Nice", displayName: "Nice, Provence-Alpes-Côte d'Azur, France", lat: 43.7102, lon: 7.2620, country: "France", countryCode: "FR", aliases: ["nice", "nis"] },
  { name: "Bordeaux", displayName: "Bordeaux, Nouvelle-Aquitaine, France", lat: 44.8378, lon: -0.5792, country: "France", countryCode: "FR", aliases: ["bordeaux", "bordo"] },
  { name: "Lille", displayName: "Lille, Hauts-de-France, France", lat: 50.6292, lon: 3.0573, country: "France", countryCode: "FR", aliases: ["lille", "lil"] },

  // UK & Ireland
  { name: "London", displayName: "London, England, United Kingdom", lat: 51.5074, lon: -0.1278, country: "United Kingdom", countryCode: "GB", aliases: ["london", "londra", "wembley", "twickenham", "stratford", "greenwich"] },
  { name: "Manchester", displayName: "Manchester, England, United Kingdom", lat: 53.4808, lon: -2.2426, country: "United Kingdom", countryCode: "GB", aliases: ["manchester", "mancaster", "manchaster", "old trafford"] },
  { name: "Birmingham", displayName: "Birmingham, England, United Kingdom", lat: 52.4862, lon: -1.8904, country: "United Kingdom", countryCode: "GB", aliases: ["birmingham"] },
  { name: "Liverpool", displayName: "Liverpool, England, United Kingdom", lat: 53.4084, lon: -2.9916, country: "United Kingdom", countryCode: "GB", aliases: ["liverpool", "anfield"] },
  { name: "Glasgow", displayName: "Glasgow, Scotland, United Kingdom", lat: 55.8642, lon: -4.2518, country: "United Kingdom", countryCode: "GB", aliases: ["glasgow"] },
  { name: "Edinburgh", displayName: "Edinburgh, Scotland, United Kingdom", lat: 55.9533, lon: -3.1883, country: "United Kingdom", countryCode: "GB", aliases: ["edinburgh", "edinburg"] },
  { name: "Cardiff", displayName: "Cardiff, Wales, United Kingdom", lat: 51.4816, lon: -3.1791, country: "United Kingdom", countryCode: "GB", aliases: ["cardiff", "kardif", "principality stadium"] },
  { name: "Dublin", displayName: "Dublin, Leinster, Ireland", lat: 53.3498, lon: -6.2603, country: "Ireland", countryCode: "IE", aliases: ["dublin", "croke park", "aviva stadium", "3arena"] },

  // Germany
  { name: "Berlin", displayName: "Berlin, Germany", lat: 52.5200, lon: 13.4050, country: "Germany", countryCode: "DE", aliases: ["berlin", "olympiastadion berlin", "uber arena"] },
  { name: "Munich", displayName: "Munich (München), Bavaria, Germany", lat: 48.1351, lon: 11.5820, country: "Germany", countryCode: "DE", aliases: ["munich", "münchen", "munchen", "allianz arena", "olympiahalle"] },
  { name: "Frankfurt", displayName: "Frankfurt am Main, Hesse, Germany", lat: 50.1109, lon: 8.6821, country: "Germany", countryCode: "DE", aliases: ["frankfurt", "frankfurt am main", "deutsche bank park"] },
  { name: "Cologne", displayName: "Cologne (Köln), North Rhine-Westphalia, Germany", lat: 50.9375, lon: 6.9603, country: "Germany", countryCode: "DE", aliases: ["cologne", "köln", "koln", "lanxess arena"] },
  { name: "Hamburg", displayName: "Hamburg, Germany", lat: 53.5511, lon: 9.9937, country: "Germany", countryCode: "DE", aliases: ["hamburg", "volksparkstadion", "barclays arena"] },
  { name: "Düsseldorf", displayName: "Düsseldorf, North Rhine-Westphalia, Germany", lat: 51.2277, lon: 6.7735, country: "Germany", countryCode: "DE", aliases: ["düsseldorf", "dusseldorf", "merkur spiel-arena"] },
  { name: "Gelsenkirchen", displayName: "Gelsenkirchen (Veltins-Arena), Germany", lat: 51.5177, lon: 7.0857, country: "Germany", countryCode: "DE", aliases: ["gelsenkirchen", "veltins arena"] },
  { name: "Stuttgart", displayName: "Stuttgart, Baden-Württemberg, Germany", lat: 48.7758, lon: 9.1829, country: "Germany", countryCode: "DE", aliases: ["stuttgart", "mhp arena"] },

  // Spain & Portugal
  { name: "Madrid", displayName: "Madrid, Community of Madrid, Spain", lat: 40.4168, lon: -3.7038, country: "Spain", countryCode: "ES", aliases: ["madrid", "santiago bernabeu", "metropolitano", "wizink"] },
  { name: "Barcelona", displayName: "Barcelona, Catalonia, Spain", lat: 41.3879, lon: 2.1699, country: "Spain", countryCode: "ES", aliases: ["barcelona", "barcalona", "camp nou", "olimpic lluis companys", "palau sant jordi"] },
  { name: "Valencia", displayName: "Valencia (València), Spain", lat: 39.4699, lon: -0.3763, country: "Spain", countryCode: "ES", aliases: ["valencia", "valència", "valensiya"] },
  { name: "Seville", displayName: "Seville (Sevilla), Andalusia, Spain", lat: 37.3891, lon: -5.9845, country: "Spain", countryCode: "ES", aliases: ["seville", "sevilla", "sevil"] },
  { name: "Lisbon", displayName: "Lisbon (Lisboa), Portugal", lat: 38.7223, lon: -9.1393, country: "Portugal", countryCode: "PT", aliases: ["lisbon", "lisboa", "lizbon", "estadio da luz", "meo arena"] },
  { name: "Porto", displayName: "Porto, Portugal", lat: 41.1579, lon: -8.6291, country: "Portugal", countryCode: "PT", aliases: ["porto", "estadio do dragao"] },

  // Italy
  { name: "Milan", displayName: "Milan (Milano), Lombardy, Italy", lat: 45.4642, lon: 9.1900, country: "Italy", countryCode: "IT", aliases: ["milan", "milano", "san siro", "assago", "mediolanum forum"] },
  { name: "Rome", displayName: "Rome (Roma), Lazio, Italy", lat: 41.9028, lon: 12.4964, country: "Italy", countryCode: "IT", aliases: ["rome", "roma", "stadio olimpico roma"] },
  { name: "Turin", displayName: "Turin (Torino), Piedmont, Italy", lat: 45.0703, lon: 7.6869, country: "Italy", countryCode: "IT", aliases: ["turin", "torino", "allianz stadium turin", "inalpi arena"] },
  { name: "Florence", displayName: "Florence (Firenze), Tuscany, Italy", lat: 43.7696, lon: 11.2558, country: "Italy", countryCode: "IT", aliases: ["florence", "firenze", "floransa"] },
  { name: "Bologna", displayName: "Bologna, Emilia-Romagna, Italy", lat: 44.4949, lon: 11.3426, country: "Italy", countryCode: "IT", aliases: ["bologna", "unipol arena"] },

  // Netherlands & Belgium
  { name: "Amsterdam", displayName: "Amsterdam, North Holland, Netherlands", lat: 52.3676, lon: 4.9041, country: "Netherlands", countryCode: "NL", aliases: ["amsterdam", "johan cruyff arena", "ziggo dome", "afas live"] },
  { name: "Rotterdam", displayName: "Rotterdam, South Holland, Netherlands", lat: 51.9244, lon: 4.4777, country: "Netherlands", countryCode: "NL", aliases: ["rotterdam", "ahoy"] },
  { name: "Brussels", displayName: "Brussels (Bruxelles), Belgium", lat: 50.8503, lon: 4.3517, country: "Belgium", countryCode: "BE", aliases: ["brussels", "bruxelles", "brüksel", "king baudouin stadium", "forest national"] },
  { name: "Antwerp", displayName: "Antwerp (Antwerpen), Belgium", lat: 51.2194, lon: 4.4025, country: "Belgium", countryCode: "BE", aliases: ["antwerp", "antwerpen", "sportpaleis"] },

  // Switzerland & Austria
  { name: "Zurich", displayName: "Zurich (Zürich), Switzerland", lat: 47.3769, lon: 8.5417, country: "Switzerland", countryCode: "CH", aliases: ["zurich", "zürich", "zuerich", "letzigrund", "hallenstadion"] },
  { name: "Geneva", displayName: "Geneva (Genève), Switzerland", lat: 46.2044, lon: 6.1432, country: "Switzerland", countryCode: "CH", aliases: ["geneva", "genève", "geneve", "genf", "cointrin"] },
  { name: "Vienna", displayName: "Vienna (Wien), Austria", lat: 48.2082, lon: 16.3738, country: "Austria", countryCode: "AT", aliases: ["vienna", "wien", "viyana", "ernst happel stadion", "wiener stadthalle"] },

  // Nordic & Scandinavia
  { name: "Stockholm", displayName: "Stockholm, Sweden", lat: 59.3293, lon: 18.0686, country: "Sweden", countryCode: "SE", aliases: ["stockholm", "friends arena", "strawberry arena", "tele2 arena", "avicii arena"] },
  { name: "Copenhagen", displayName: "Copenhagen (København), Denmark", lat: 55.6761, lon: 12.5683, country: "Denmark", countryCode: "DK", aliases: ["copenhagen", "københavn", "kopenhag", "parken", "royal arena"] },
  { name: "Oslo", displayName: "Oslo, Norway", lat: 59.9139, lon: 10.7522, country: "Norway", countryCode: "NO", aliases: ["oslo", "telenor arena", "unity arena", "oslo spektrum"] },
  { name: "Helsinki", displayName: "Helsinki, Finland", lat: 60.1699, lon: 24.9384, country: "Finland", countryCode: "FI", aliases: ["helsinki", "olympic stadium helsinki"] },

  // Eastern & Central Europe
  { name: "Warsaw", displayName: "Warsaw (Warszawa), Poland", lat: 52.2297, lon: 21.0122, country: "Poland", countryCode: "PL", aliases: ["warsaw", "warszawa", "varşova", "pge narodowy"] },
  { name: "Krakow", displayName: "Krakow (Kraków), Poland", lat: 50.0647, lon: 19.9450, country: "Poland", countryCode: "PL", aliases: ["krakow", "kraków", "tauron arena"] },
  { name: "Prague", displayName: "Prague (Praha), Czech Republic", lat: 50.0755, lon: 14.4378, country: "Czech Republic", countryCode: "CZ", aliases: ["prague", "praha", "prag", "o2 arena prague"] },
  { name: "Budapest", displayName: "Budapest, Hungary", lat: 47.4979, lon: 19.0402, country: "Hungary", countryCode: "HU", aliases: ["budapest", "budapeşte", "puskas arena", "mvm dome"] },
  { name: "Athens", displayName: "Athens (Athina), Greece", lat: 37.9838, lon: 23.7275, country: "Greece", countryCode: "GR", aliases: ["athens", "athina", "atina", "oaka"] },

  // Turkey
  { name: "Istanbul", displayName: "Istanbul (İstanbul), Turkey", lat: 41.0082, lon: 28.9784, country: "Turkey", countryCode: "TR", aliases: ["istanbul", "i̇stanbul", "istambul", "ramspark", "sukru saracoglu", "tupras stadyumu", "ulker arena"] },
  { name: "Ankara", displayName: "Ankara, Turkey", lat: 39.9334, lon: 32.8597, country: "Turkey", countryCode: "TR", aliases: ["ankara"] },
  { name: "Izmir", displayName: "Izmir (İzmir), Turkey", lat: 38.4237, lon: 27.1428, country: "Turkey", countryCode: "TR", aliases: ["izmir", "i̇zmir"] },
  { name: "Antalya", displayName: "Antalya, Turkey", lat: 36.8969, lon: 30.7133, country: "Turkey", countryCode: "TR", aliases: ["antalya"] },

  // USA & Canada
  { name: "New York", displayName: "New York, NY, United States", lat: 40.7128, lon: -74.0060, country: "United States", countryCode: "US", aliases: ["new york", "ny", "nyc", "newyork", "manhattan", "brooklyn", "queens", "bronx", "madison square garden", "barclays center", "metlife stadium", "east rutherford", "citi field", "ubs arena"] },
  { name: "Los Angeles", displayName: "Los Angeles, CA, United States", lat: 34.0522, lon: -118.2437, country: "United States", countryCode: "US", aliases: ["los angeles", "la", "inglewood", "sofi stadium", "kia forum", "intuit dome", "crypto.com arena", "rose bowl", "pasadena", "bmo stadium"] },
  { name: "Chicago", displayName: "Chicago, IL, United States", lat: 41.8781, lon: -87.6298, country: "United States", countryCode: "US", aliases: ["chicago", "united center", "soldier field", "wrigley field"] },
  { name: "Miami", displayName: "Miami, FL, United States", lat: 25.7617, lon: -80.1918, country: "United States", countryCode: "US", aliases: ["miami", "hard rock stadium", "miami gardens", "kaseya center", "amerant bank arena", "sunrise"] },
  { name: "Las Vegas", displayName: "Las Vegas, NV, United States", lat: 36.1699, lon: -115.1398, country: "United States", countryCode: "US", aliases: ["las vegas", "vegas", "allegiant stadium", "t-mobile arena", "sphere"] },
  { name: "San Francisco", displayName: "San Francisco (Bay Area), CA, United States", lat: 37.7749, lon: -122.4194, country: "United States", countryCode: "US", aliases: ["san francisco", "sf", "bay area", "chase center", "levi's stadium", "santa clara", "oracle park", "oakland"] },
  { name: "Dallas", displayName: "Dallas / Arlington, TX, United States", lat: 32.7767, lon: -96.7970, country: "United States", countryCode: "US", aliases: ["dallas", "arlington", "at&t stadium", "american airlines center"] },
  { name: "Toronto", displayName: "Toronto, ON, Canada", lat: 43.6532, lon: -79.3832, country: "Canada", countryCode: "CA", aliases: ["toronto", "scotiabank arena", "rogers centre"] },
];

/* ======================================================================
 * Nominatim rate-limiter — max 1 request per second
 * ====================================================================== */
let lastNominatimCall = 0;

async function rateLimitedNominatimFetch(url) {
  const now = Date.now();
  const elapsed = now - lastNominatimCall;
  if (elapsed < 1100) {
    await new Promise((resolve) => setTimeout(resolve, 1100 - elapsed));
  }
  lastNominatimCall = Date.now();

  const res = await fetch(url, {
    headers: {
      "User-Agent": "TicketFinder/1.0 (ticket-finder-alpha.vercel.app)",
      Accept: "application/json",
    },
  });

  if (!res.ok) {
    throw new Error(`Nominatim error: ${res.status} ${res.statusText}`);
  }

  return res.json();
}

/** Normalize string for search comparison (removes accents, punctuation, extra spaces) */
function normalizeQuery(str) {
  if (!str) return "";
  return str
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[-_]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/* ======================================================================
 * geocodeCity — search for cities via Curated Dataset + Nominatim
 * ====================================================================== */

/**
 * Search for cities matching the given query string.
 *
 * @param {string} query - City name to search for (min 2 chars)
 * @param {number} [limit=5] - Max number of results
 * @returns {Promise<Array<{name: string, displayName: string, lat: number, lon: number, country: string, countryCode: string}>>}
 */
export async function geocodeCity(query, limit = 5) {
  if (!query || query.trim().length < MIN_QUERY_LENGTH) {
    return [];
  }

  const rawQuery = query.trim();
  const normQuery = normalizeQuery(rawQuery);

  // 1. Search in Curated Popular Cities & Stadium Suburbs (Instant)
  const localMatches = [];
  for (const city of POPULAR_CITIES) {
    const cityNameNorm = normalizeQuery(city.name);
    const displayNameNorm = normalizeQuery(city.displayName);

    const matchesName = cityNameNorm.startsWith(normQuery) || (normQuery.length >= 3 && cityNameNorm.includes(normQuery));
    const matchesDisplay = displayNameNorm.toLowerCase().includes(normQuery);
    const matchesAlias = city.aliases.some((a) => {
      const aNorm = normalizeQuery(a);
      return (
        aNorm === normQuery ||
        aNorm.startsWith(normQuery) ||
        (normQuery.length >= 4 && aNorm.includes(normQuery)) ||
        (aNorm.length >= 4 && normQuery.startsWith(aNorm))
      );
    });

    if (matchesName || matchesDisplay || matchesAlias) {
      localMatches.push({
        name: city.name,
        displayName: city.displayName,
        lat: city.lat,
        lon: city.lon,
        country: city.country,
        countryCode: city.countryCode,
      });
      if (localMatches.length >= limit) {
        return localMatches;
      }
    }
  }

  if (localMatches.length >= 3) {
    return localMatches.slice(0, limit);
  }

  // 2. Query Nominatim for other worldwide locations
  try {
    const params = new URLSearchParams({
      q: rawQuery,
      format: "json",
      limit: String(limit),
      addressdetails: "1",
    });

    const url = `${NOMINATIM_BASE}?${params}`;
    console.log(`[geocode] Geocoding city via Nominatim: "${rawQuery}"`);

    const results = await rateLimitedNominatimFetch(url);

    const nominatimMatches = results
      .filter((r) => {
        const type = r.addresstype || r.type || "";
        return [
          "city",
          "town",
          "village",
          "suburb",
          "municipality",
          "administrative",
          "hamlet",
        ].includes(type);
      })
      .map((r) => ({
        name:
          r.address?.city ||
          r.address?.town ||
          r.address?.village ||
          r.address?.municipality ||
          r.name ||
          "",
        displayName: r.display_name || "",
        lat: parseFloat(r.lat),
        lon: parseFloat(r.lon),
        country: r.address?.country || "",
        countryCode: (r.address?.country_code || "").toUpperCase(),
      }))
      .filter((r) => Boolean(r.name));

    // Combine local matches + Nominatim results, avoiding duplicate lat/lon
    const combined = [...localMatches];
    const seen = new Set(combined.map((c) => `${c.lat.toFixed(3)},${c.lon.toFixed(3)}`));

    for (const r of nominatimMatches) {
      const key = `${r.lat.toFixed(3)},${r.lon.toFixed(3)}`;
      if (!seen.has(key)) {
        seen.add(key);
        combined.push(r);
        if (combined.length >= limit) break;
      }
    }

    return combined.slice(0, limit);
  } catch (err) {
    console.warn(`[geocode] Nominatim error for "${rawQuery}":`, err.message);
    return localMatches.slice(0, limit);
  }
}
