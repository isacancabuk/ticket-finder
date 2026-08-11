/**
 * Gigsberg General Search (Country → City → Events)
 *
 * Unlike other sites (lat/lon based), Gigsberg uses countryId + cityId.
 * All APIs require the `x-website-domain: www.gigsberg.com` header.
 * No cookie/auth required (public API).
 *
 * API endpoints:
 *   GET server.gigsberg.com/countries?pageNumber=1&pageSize=99999
 *   GET server.gigsberg.com/cities?countryId={id}&pageSize=99999&pageNumber=1
 *   GET server.gigsberg.com/events/search?countryId=X&cityId=Y&fromDate=...&toDate=...&pageNumber=1&pageSize=32
 */

const GIGSBERG_SERVER = "https://server.gigsberg.com";
const GIGSBERG_BASE = "https://www.gigsberg.com";
const PAGE_SIZE = 32;
const MAX_PAGES = 3;

const API_HEADERS = {
  Accept: "application/json",
  "x-website-domain": "www.gigsberg.com",
  Origin: GIGSBERG_BASE,
  Referer: `${GIGSBERG_BASE}/`,
};

/* ======================================================================
 * Countries — cached in memory (248 entries, rarely changes)
 * ====================================================================== */
let countriesCache = null;
let countriesCacheTime = 0;
const COUNTRIES_TTL = 60 * 60 * 1000; // 1 hour

/**
 * Fetch list of all countries from Gigsberg.
 * @returns {Promise<Array<{id: number, name: string, code: string}>>}
 */
export async function fetchGigsbergCountries() {
  // Return cache if fresh
  if (countriesCache && Date.now() - countriesCacheTime < COUNTRIES_TTL) {
    return countriesCache;
  }

  const url = `${GIGSBERG_SERVER}/countries?pageNumber=1&pageSize=99999`;
  console.log("[gigsberg-general] Fetching countries list");

  const res = await fetch(url, { headers: API_HEADERS });

  if (!res.ok) {
    throw new Error(`Gigsberg countries API error: ${res.status}`);
  }

  const data = await res.json();
  const countries = (data.rows || []).map((c) => ({
    id: c.id,
    name: c.name,
    code: c.code || c.iso_code || "",
  }));

  // Sort alphabetically
  countries.sort((a, b) => a.name.localeCompare(b.name));

  countriesCache = countries;
  countriesCacheTime = Date.now();
  console.log(`[gigsberg-general] Cached ${countries.length} countries`);

  return countries;
}

/* ======================================================================
 * Cities — fetched per country selection
 * ====================================================================== */

/**
 * Fetch cities for a given country.
 * @param {number} countryId
 * @returns {Promise<Array<{id: number, name: string}>>}
 */
export async function fetchGigsbergCities(countryId) {
  if (!countryId) throw new Error("countryId is required");

  const url = `${GIGSBERG_SERVER}/cities?countryId=${countryId}&pageSize=99999&pageNumber=1`;
  console.log(`[gigsberg-general] Fetching cities for countryId=${countryId}`);

  const res = await fetch(url, { headers: API_HEADERS });

  if (!res.ok) {
    throw new Error(`Gigsberg cities API error: ${res.status}`);
  }

  const data = await res.json();
  const cities = (data.rows || []).map((c) => ({
    id: c.id,
    name: c.name,
  }));

  // Sort alphabetically
  cities.sort((a, b) => a.name.localeCompare(b.name));

  console.log(`[gigsberg-general] Found ${cities.length} cities`);
  return cities;
}

/* ======================================================================
 * Events Search
 * ====================================================================== */

/**
 * Search events by country, city, and optional date range.
 *
 * @param {number} countryId - Required country ID
 * @param {number|null} [cityId=null] - Optional city ID
 * @param {string|null} [fromDate=null] - Optional "YYYY-MM-DD"
 * @param {string|null} [toDate=null] - Optional "YYYY-MM-DD"
 * @param {number} [page=1] - Page number (1-indexed, max 3)
 * @returns {Promise<{events: Array, page: number, total: number, hasMore: boolean}>}
 */
export async function fetchGigsbergExploreEvents(
  countryId,
  cityId = null,
  fromDate = null,
  toDate = null,
  page = 1
) {
  if (!countryId) throw new Error("countryId is required");

  const safePage = Math.min(Math.max(1, page), MAX_PAGES);

  const params = new URLSearchParams({
    pageSize: String(PAGE_SIZE),
    countryId: String(countryId),
    pageNumber: String(safePage),
  });

  if (cityId) {
    params.set("cityId", String(cityId));
  }
  if (fromDate) {
    params.set("fromDate", fromDate);
  }
  if (toDate) {
    params.set("toDate", toDate);
  }

  const url = `${GIGSBERG_SERVER}/events/search?${params}`;
  console.log(
    `[gigsberg-general] Searching events: countryId=${countryId}` +
      (cityId ? `, cityId=${cityId}` : "") +
      (fromDate ? `, from=${fromDate}` : "") +
      (toDate ? `, to=${toDate}` : "") +
      `, page=${safePage}`
  );

  const res = await fetch(url, { headers: API_HEADERS });

  if (!res.ok) {
    const preview = (await res.text()).slice(0, 300);
    console.error(
      `[gigsberg-general] Events API error (${res.status}):`,
      preview
    );
    throw new Error(`Gigsberg events API error: ${res.status}`);
  }

  const data = await res.json();

  const events = (data.rows || []).map((item) => {
    // Parse DD/MM/YYYY date format
    let dayOfWeek = "";
    let formattedDate = "";
    const eventTime = item.eventTime || "";

    if (item.eventDate) {
      try {
        const [dd, mm, yyyy] = item.eventDate.split("/");
        const d = new Date(`${yyyy}-${mm}-${dd}T${eventTime || "00:00"}:00`);
        if (!isNaN(d.getTime())) {
          dayOfWeek = d.toLocaleString("en", { weekday: "short" });
          formattedDate = `${parseInt(dd)} ${d.toLocaleString("en", { month: "short" })}`;
        }
      } catch {
        // fallback
      }
    }

    // Build full event URL
    const eventUrl = item.url
      ? `${GIGSBERG_BASE}${item.url}`
      : "";

    return {
      eventId: item.id,
      name: item.eventName || "",
      url: eventUrl,
      imageUrl: item.eventImage || "",
      dayOfWeek,
      formattedDate,
      formattedTime: eventTime,
      isTbd: false,
      venueName: item.venueName || "",
      venueLocation: item.cityName
        ? `${item.cityName}, ${item.countryCode || ""}`
        : "",
      minPrice: null,  // No price in search results
      maxPrice: null,
      ticketCount: 0,
      category: item.typeNameUrl || "",
      subcategory: item.subtypeNameUrl || "",
      sellingFast: item.sellingFast || false,
    };
  });

  const totalPages = data.totalPages || 0;
  const hasMore = safePage < Math.min(totalPages, MAX_PAGES);

  return {
    events,
    page: safePage,
    total: data.totalCount || 0,
    numberOfPages: totalPages,
    hasMore,
  };
}
