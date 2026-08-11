/**
 * StubHub General Search (Explore / Event Groupings)
 *
 * Fetches nearby performers/groupings from StubHub by lat/lon coordinates
 * with optional date range filtering. Uses existing stubhubCookieStore for auth.
 *
 * API format:
 *   point=48.137,11.575 (comma-separated lat,lon)
 *   eventStartDate/eventEndDate = YYYY-MM-DDTHH:mm (ISO-T format)
 *   limit=12, startIndex for pagination
 */

import {
  getCookieString,
  updateCookiesFromResponse,
  generateHawkHeader,
  reloadStubhubCookiesFromDisk,
  STUBHUB_BASE,
  SHSTORE,
  BROWSER_HEADERS,
} from "../shared/stubhubCookieStore.js";
import crypto from "crypto";

// Re-export geocodeCity from shared for route convenience
export { geocodeCity } from "../shared/geocodeCity.js";

/* ======================================================================
 * Constants
 * ====================================================================== */
const PAGE_SIZE = 12; // StubHub max per page
const MAX_PAGES = 3; // max 3 pages → 36 groups
const RADIUS = 50; // km

/* ======================================================================
 * fetchStubhubExploreEvents — fetch nearby performer/event groups
 * ====================================================================== */

/**
 * Fetch explore event groupings from StubHub for a given lat/lon.
 *
 * @param {number} lat - Latitude
 * @param {number} lon - Longitude
 * @param {number} [startIndex=0] - Pagination offset (0, 12, 24)
 * @param {string|null} [eventStartDate=null] - Optional "YYYY-MM-DD"
 * @param {string|null} [eventEndDate=null] - Optional "YYYY-MM-DD"
 * @returns {Promise<{events: Array, page: number, total: number, hasMore: boolean}>}
 */
export async function fetchStubhubExploreEvents(
  lat,
  lon,
  startIndex = 0,
  eventStartDate = null,
  eventEndDate = null,
  _retryCount = 0
) {
  // Clamp startIndex
  const maxStart = (MAX_PAGES - 1) * PAGE_SIZE;
  const safeStart = Math.min(Math.max(0, startIndex), maxStart);

  const visitorId = crypto.randomBytes(16).toString("hex");

  // Build URL manually to avoid encoding issues with commas
  const point = `${lat},${lon}`;
  let url =
    `${STUBHUB_BASE}/bfx/api/recommendations/core/v2/eventgroupings` +
    `?startIndex=${safeStart}` +
    `&point=${encodeURIComponent(point)}` +
    `&radius=${RADIUS}` +
    `&handleName=unified_homepage` +
    `&minAvailableTickets=1` +
    `&limit=${PAGE_SIZE}` +
    `&shstore=${SHSTORE}` +
    `&categoryId=` +
    `&visitorId=${visitorId}` +
    `&userGuid=` +
    `&geoExpansion=false` +
    `&geoId=`;

  // Add date range if provided (convert YYYY-MM-DD to YYYY-MM-DDTHH:mm)
  if (eventStartDate) {
    url += `&eventStartDate=${encodeURIComponent(eventStartDate + "T00:00")}`;
  }
  if (eventEndDate) {
    url += `&eventEndDate=${encodeURIComponent(eventEndDate + "T00:00")}`;
  }

  console.log(
    `[stubhub-general] Fetching explore events: lat=${lat}, lon=${lon}, startIndex=${safeStart}` +
      (eventStartDate ? `, from=${eventStartDate}` : "") +
      (eventEndDate ? `, to=${eventEndDate}` : "") +
      (_retryCount > 0 ? ` (retry ${_retryCount})` : "")
  );

  const currentCookie = getCookieString();
  const res = await fetch(url, {
    method: "GET",
    headers: {
      ...BROWSER_HEADERS,
      Cookie: currentCookie,
      Authorization: generateHawkHeader(url, "GET"),
    },
  });
  updateCookiesFromResponse(res);

  if (!res.ok) {
    const preview = (await res.text()).slice(0, 300);
    console.error(
      `[stubhub-general] Explore API error (${res.status}):`,
      preview
    );

    // On auth/cookie errors, reload cookies from disk and retry once
    if (_retryCount < 1 && [400, 401, 403].includes(res.status)) {
      console.log("[stubhub-general] Reloading cookies from disk and retrying...");
      reloadStubhubCookiesFromDisk();
      await new Promise((r) => setTimeout(r, 1000));
      return fetchStubhubExploreEvents(lat, lon, startIndex, eventStartDate, eventEndDate, _retryCount + 1);
    }

    throw new Error(
      `StubHub explore API error: ${res.status} ${res.statusText}`
    );
  }

  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("json")) {
    const preview = (await res.text()).slice(0, 300);
    console.error(
      `[stubhub-general] Explore API returned non-JSON (${ct}):`,
      preview.slice(0, 100)
    );

    // Non-JSON = likely HTML challenge page due to expired cookies
    if (_retryCount < 1) {
      console.log("[stubhub-general] Non-JSON response — reloading cookies from disk and retrying...");
      reloadStubhubCookiesFromDisk();
      await new Promise((r) => setTimeout(r, 1000));
      return fetchStubhubExploreEvents(lat, lon, startIndex, eventStartDate, eventEndDate, _retryCount + 1);
    }

    throw new Error(
      "StubHub explore API returned non-JSON response — cookies may be expired"
    );
  }

  const data = await res.json();

  const groups = (data.groups || []).map((group) => {
    // Extract image URL (prefer HTTPS)
    let imageUrl = "";
    if (group.images?.[0]?.urlSsl) {
      imageUrl = group.images[0].urlSsl;
    } else if (group.imageUrl) {
      imageUrl = group.imageUrl.replace("http://", "https://");
    }

    // Normalize events inside the group
    const events = (group.events || []).map((e) => {
      const venue = e.venue || {};

      // Parse dateLocal for display
      let dayOfWeek = "";
      let formattedDate = "";
      let formattedTime = "";

      if (e.dateLocal) {
        try {
          const d = new Date(e.dateLocal);
          if (!isNaN(d.getTime())) {
            dayOfWeek = d.toLocaleString("en", { weekday: "short" });
            formattedDate = `${d.getDate()} ${d.toLocaleString("en", { month: "short" })}`;
            formattedTime = d.toLocaleString("en", {
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
            });
          }
        } catch {
          // fallback
        }
      }

      return {
        eventId: e.id,
        name: e.name || "",
        url: e.webURI
          ? `${STUBHUB_BASE}/${e.webURI}?priceWithFees=true`
          : "",
        dayOfWeek,
        formattedDate,
        formattedTime,
        venueName: e.venueName || venue.name || "",
        venueLocation: venue.city
          ? `${venue.city}, ${venue.country || ""}`
          : "",
        minPrice: e.ticketInfo?.minPrice,
        maxPrice: e.ticketInfo?.maxPrice,
        totalTickets: e.ticketInfo?.totalTickets || 0,
        currencyCode: e.ticketInfo?.currencyCode || "EUR",
      };
    });

    return {
      performerId: group.id,
      performerName: group.name || "",
      type: group.type || "performer",
      imageUrl,
      eventCount: group.count || events.length,
      events,
    };
  });

  const total = data.numFound || 0;
  const currentPage = Math.floor(safeStart / PAGE_SIZE);
  const hasMore = safeStart + PAGE_SIZE < total && currentPage < MAX_PAGES - 1;

  return {
    events: groups,
    page: currentPage,
    startIndex: safeStart,
    total,
    hasMore,
  };
}
