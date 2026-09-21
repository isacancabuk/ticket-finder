/**
 * Viagogo General Search (Explore)
 *
 * Fetches explore events from Viagogo by lat/lon coordinates with optional
 * date range filtering. City geocoding is handled by the shared geocodeCity module.
 *
 * Flow:
 *   User types city name → geocodeCity returns lat/lon
 *   → lat/lon base64-encoded → Viagogo explore API returns nearby events
 */

// Re-export geocodeCity from shared for backward compatibility
export { geocodeCity } from "../shared/geocodeCity.js";
import {
  getViagogoHeaders,
  updateViagogoCookiesFromResponse,
} from "../shared/viagogoCookieStore.js";

/* ======================================================================
 * Constants
 * ====================================================================== */
const STUBHUB_EXPLORE_BASE = "https://www.stubhub.com/explore";

/** Max pages to fetch per general search request */
const MAX_PAGES = 3;

/* ======================================================================
 * fetchViagogoExploreEvents — fetch events near a location
 * ====================================================================== */

/**
 * Fetch explore events from Viagogo for a given lat/lon.
 *
 * @param {number} lat - Latitude
 * @param {number} lon - Longitude
 * @param {number} [page=0] - Page number (0-indexed, max 2 = page 3)
 * @param {number|null} [from=null] - Optional start date as Unix ms timestamp
 * @param {number|null} [to=null] - Optional end date as Unix ms timestamp
 * @returns {Promise<{events: Array, page: number, remaining: number, hasMore: boolean}>}
 */
export async function fetchViagogoExploreEvents(
  lat,
  lon,
  page = 0,
  from = null,
  to = null
) {
  // Clamp page to max
  const safePage = Math.min(Math.max(0, page), MAX_PAGES - 1);

  // Base64 encode lat/lon (this is how Viagogo expects them)
  const encodedLat = Buffer.from(String(lat)).toString("base64");
  const encodedLon = Buffer.from(String(lon)).toString("base64");

  const params = new URLSearchParams({
    method: "getExploreEvents",
    lat: encodedLat,
    lon: encodedLon,
  });

  // Add date range if provided (Unix ms timestamps)
  if (from != null) {
    params.set("from", String(from));
  }
  if (to != null) {
    params.set("to", String(to));
  }

  // Add page parameter for pagination (page > 0)
  if (safePage > 0) {
    params.set("page", String(safePage));
  }

  const url = `${STUBHUB_EXPLORE_BASE}?${params}`;
  console.log(
    `[viagogo-general] Fetching explore events: lat=${lat}, lon=${lon}, page=${safePage}` +
      (from ? `, from=${new Date(from).toISOString()}` : "") +
      (to ? `, to=${new Date(to).toISOString()}` : "")
  );

  const headers = getViagogoHeaders({
    Accept: "application/json, text/javascript, */*; q=0.01",
    Referer: "https://www.stubhub.com/explore",
  });

  const res = await fetch(url, { headers });
  updateViagogoCookiesFromResponse(res);

  if (!res.ok) {
    const preview = (await res.text()).slice(0, 300);
    console.error(
      `[stubhub-general] Explore API error (${res.status}):`,
      preview
    );
    throw new Error(
      `StubHub explore API error: ${res.status} ${res.statusText}`
    );
  }

  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("json")) {
    const preview = (await res.text()).slice(0, 300);
    console.error(
      `[stubhub-general] Explore API returned non-JSON (${ct}):`,
      preview
    );
    throw new Error("StubHub explore API returned non-JSON response");
  }

  const data = await res.json();

  const events = (data.events || []).map((e) => {
    let cleanUrl = "";
    if (e.url) {
      cleanUrl = e.url.startsWith("http") ? e.url : `https://www.stubhub.com${e.url}`;
    } else if (e.eventId) {
      cleanUrl = `https://www.stubhub.com/event/${e.eventId}`;
    }

    return {
      eventId: e.eventId,
      name: e.name || "",
      url: cleanUrl,
      imageUrl: e.imageUrl || "",
      dayOfWeek: e.dayOfWeek || "",
      formattedDate: e.formattedDateWithoutYear || "",
      formattedTime: e.formattedTime || "",
      isTbd: e.isTbd || false,
      isDateConfirmed: e.isDateConfirmed ?? true,
      isTimeConfirmed: e.isTimeConfirmed ?? true,
      venueName: e.venueName || "",
      venueLocation: e.formattedVenueLocation || "",
      categoryId: e.categoryId,
      priceClass: e.priceClass,
    };
  });

  // Viagogo's `remaining` field: 1 = more pages exist, 0 = no more
  const remaining = data.remaining || 0;
  const hasMore = remaining > 0 && safePage < MAX_PAGES - 1;

  return {
    events,
    page: safePage,
    remaining,
    hasMore,
    total: events.length,
  };
}
