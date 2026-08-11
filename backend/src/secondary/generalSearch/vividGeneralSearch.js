/**
 * Vivid Seats General Search (Explore)
 *
 * Fetches explore events from Vivid Seats by lat/lon coordinates with optional
 * date range filtering. Uses existing vividCookieStore for authentication.
 * City geocoding is handled by the shared geocodeCity module.
 *
 * API format:
 *   latLong=48.14;11.58 (semicolon-separated, no encoding)
 *   startDate/endDate = YYYY-MM-DD
 *   currency=EUR
 */

import {
  getVividHeaders,
  updateVividCookiesFromResponse,
  reloadVividCookiesFromDisk,
  VIVID_BASE,
} from "../shared/vividCookieStore.js";

// Re-export geocodeCity from shared for route convenience
export { geocodeCity } from "../shared/geocodeCity.js";

/* ======================================================================
 * Constants
 * ====================================================================== */
const EXPLORE_PATH = "/hermes/api/v1/productions";
const PAGE_SIZE = 24;
const MAX_PAGES = 3;
const RADIUS = 80450; // ~50 miles in meters

/* ======================================================================
 * fetchVividExploreEvents — fetch events near a location
 * ====================================================================== */

/**
 * Fetch explore events from Vivid Seats for a given lat/lon.
 *
 * @param {number} lat - Latitude
 * @param {number} lon - Longitude
 * @param {number} [page=1] - Page number (1-indexed, max 3)
 * @param {string|null} [startDate=null] - Optional start date "YYYY-MM-DD"
 * @param {string|null} [endDate=null] - Optional end date "YYYY-MM-DD"
 * @returns {Promise<{events: Array, page: number, total: number, numberOfPages: number, hasMore: boolean}>}
 */
export async function fetchVividExploreEvents(
  lat,
  lon,
  page = 1,
  startDate = null,
  endDate = null,
  _retryCount = 0
) {
  // Clamp page to valid range (1-indexed, max 3)
  const safePage = Math.min(Math.max(1, page), MAX_PAGES);

  // Vivid uses semicolon-separated lat;lon (truncated to 2 decimal places)
  const latStr = lat.toFixed(2);
  const lonStr = lon.toFixed(2);
  const latLong = `${latStr};${lonStr}`;

  const params = new URLSearchParams({
    latLong,
    radius: String(RADIUS),
    pageSize: String(PAGE_SIZE),
    excludeParking: "true",
    distinct: "false",
    sortBy: "DATE",
    page: String(safePage),
    currency: "EUR",
  });

  // Add date range if provided
  if (startDate) {
    params.set("startDate", startDate);
  }
  if (endDate) {
    params.set("endDate", endDate);
  }

  const url = `${VIVID_BASE}${EXPLORE_PATH}?${params}`;
  console.log(
    `[vivid-general] Fetching explore events: lat=${lat}, lon=${lon}, page=${safePage}` +
      (startDate ? `, from=${startDate}` : "") +
      (endDate ? `, to=${endDate}` : "") +
      (_retryCount > 0 ? ` (retry ${_retryCount})` : "")
  );

  const headers = getVividHeaders();
  const res = await fetch(url, { headers });
  updateVividCookiesFromResponse(res);

  if (!res.ok) {
    const preview = (await res.text()).slice(0, 300);
    console.error(
      `[vivid-general] Explore API error (${res.status}):`,
      preview
    );

    // On auth/cookie errors, reload cookies from disk and retry once
    if (_retryCount < 1 && [400, 401, 403].includes(res.status)) {
      console.log("[vivid-general] Reloading cookies from disk and retrying...");
      reloadVividCookiesFromDisk();
      await new Promise((r) => setTimeout(r, 1000));
      return fetchVividExploreEvents(lat, lon, page, startDate, endDate, _retryCount + 1);
    }

    throw new Error(
      `Vivid explore API error: ${res.status} ${res.statusText}`
    );
  }

  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("json")) {
    const preview = (await res.text()).slice(0, 300);
    console.error(
      `[vivid-general] Explore API returned non-JSON (${ct}):`,
      preview.slice(0, 100)
    );

    // Non-JSON = likely HTML challenge page due to expired cookies
    if (_retryCount < 1) {
      console.log("[vivid-general] Non-JSON response — reloading cookies from disk and retrying...");
      reloadVividCookiesFromDisk();
      await new Promise((r) => setTimeout(r, 1000));
      return fetchVividExploreEvents(lat, lon, page, startDate, endDate, _retryCount + 1);
    }

    throw new Error(
      "Vivid explore API returned non-JSON response — cookies may be expired"
    );
  }

  const data = await res.json();

  const events = (data.items || []).map((item) => {
    const venue = item.venue || {};

    // Parse localDate for display
    let dayOfWeek = "";
    let formattedDate = "";
    let formattedTime = "";

    if (item.localDate) {
      try {
        const datePart = item.localDate.slice(0, 19);
        const d = new Date(datePart);
        if (!isNaN(d.getTime())) {
          dayOfWeek = d.toLocaleString("en", { weekday: "short" });
          formattedDate = `${d.getDate()} ${d.toLocaleString("en", { month: "short" })}`;
          formattedTime = datePart.slice(11, 16);
        }
      } catch {
        // fallback
      }
    }

    return {
      eventId: item.id,
      name: item.name || "",
      url: item.webPath ? `${VIVID_BASE}${item.webPath}` : "",
      imageUrl: item.staticMapUrl || "",
      dayOfWeek,
      formattedDate,
      formattedTime,
      isTbd: Boolean(item.dateTbd || item.timeTbd),
      isDateConfirmed: !item.dateTbd,
      isTimeConfirmed: !item.timeTbd,
      venueName: venue.name || "",
      venueLocation: venue.city
        ? `${venue.city}, ${venue.countryCode || ""}`
        : "",
      minPrice: item.minPrice,
      maxPrice: item.maxPrice,
      listingCount: item.listingCount || 0,
      ticketCount: item.ticketCount || 0,
    };
  });

  const totalPages = data.numberOfPages || 0;
  // Cap hasMore at MAX_PAGES
  const hasMore = safePage < Math.min(totalPages, MAX_PAGES);

  return {
    events,
    page: safePage,
    total: data.total || 0,
    numberOfPages: totalPages,
    hasMore,
  };
}
