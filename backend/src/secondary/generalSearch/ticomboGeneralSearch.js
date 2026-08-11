/**
 * Ticombo General Search (Nearby Events)
 *
 * Fetches nearby events from Ticombo by lat/lon coordinates.
 * Uses existing ticomboCookieStore for authentication.
 *
 * API format:
 *   position=48.14,11.58 (comma-separated lat,lon)
 *   category= (empty = all categories)
 *   subcategory= (empty = all subcategories)
 *
 * NOTE: Ticombo API does NOT support date filtering — we filter in-memory
 * using each event's date.start field.
 */

import {
  getTicomboHeaders,
  updateTicomboCookiesFromResponse,
  reloadTicomboCookiesFromDisk,
  TICOMBO_BASE,
} from "../shared/ticomboCookieStore.js";

// Re-export geocodeCity from shared for route convenience
export { geocodeCity } from "../shared/geocodeCity.js";

/* ======================================================================
 * fetchTicomboExploreEvents — fetch nearby events for a location
 * ====================================================================== */

/**
 * Fetch nearby events from Ticombo for a given lat/lon.
 *
 * @param {number} lat - Latitude
 * @param {number} lon - Longitude
 * @param {string|null} [startDate=null] - Optional "YYYY-MM-DD" (client-side filter)
 * @param {string|null} [endDate=null] - Optional "YYYY-MM-DD" (client-side filter)
 * @param {number} [_retryCount=0] - Internal retry counter
 * @returns {Promise<{events: Array, total: number, hasMore: boolean}>}
 */
export async function fetchTicomboExploreEvents(
  lat,
  lon,
  startDate = null,
  endDate = null,
  _retryCount = 0
) {
  // Ticombo uses comma-separated lat,lon truncated to 2 decimal places
  const latStr = lat.toFixed(2);
  const lonStr = lon.toFixed(2);

  const url =
    `${TICOMBO_BASE}/prod/discovery/events/$nearby` +
    `?position=${latStr},${lonStr}` +
    `&category=&subcategory=`;

  console.log(
    `[ticombo-general] Fetching nearby events: lat=${lat}, lon=${lon}` +
      (startDate ? `, from=${startDate}` : "") +
      (endDate ? `, to=${endDate}` : "") +
      (_retryCount > 0 ? ` (retry ${_retryCount})` : "")
  );

  const headers = getTicomboHeaders();
  const res = await fetch(url, { headers });
  updateTicomboCookiesFromResponse(res);

  if (!res.ok) {
    const preview = (await res.text()).slice(0, 300);
    console.error(
      `[ticombo-general] Nearby API error (${res.status}):`,
      preview
    );

    // On auth/cookie errors, reload cookies from disk and retry once
    if (_retryCount < 1 && [400, 401, 403].includes(res.status)) {
      console.log(
        "[ticombo-general] Reloading cookies from disk and retrying..."
      );
      reloadTicomboCookiesFromDisk();
      await new Promise((r) => setTimeout(r, 1000));
      return fetchTicomboExploreEvents(
        lat,
        lon,
        startDate,
        endDate,
        _retryCount + 1
      );
    }

    throw new Error(
      `Ticombo nearby API error: ${res.status} ${res.statusText}`
    );
  }

  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("json")) {
    const preview = (await res.text()).slice(0, 300);
    console.error(
      `[ticombo-general] Nearby API returned non-JSON (${ct}):`,
      preview.slice(0, 100)
    );

    if (_retryCount < 1) {
      console.log(
        "[ticombo-general] Non-JSON response — reloading cookies from disk and retrying..."
      );
      reloadTicomboCookiesFromDisk();
      await new Promise((r) => setTimeout(r, 1000));
      return fetchTicomboExploreEvents(
        lat,
        lon,
        startDate,
        endDate,
        _retryCount + 1
      );
    }

    throw new Error(
      "Ticombo nearby API returned non-JSON response — cookies may be expired"
    );
  }

  const data = await res.json();

  if (data.error) {
    throw new Error("Ticombo nearby API returned error=true");
  }

  let items = data.payload || [];

  // ── Backend-side date filtering (API doesn't support it) ──
  if (startDate) {
    const startMs = new Date(startDate + "T00:00:00Z").getTime();
    items = items.filter((item) => {
      const d = item.date?.start;
      if (!d) return false;
      return new Date(d).getTime() >= startMs;
    });
  }
  if (endDate) {
    const endMs = new Date(endDate + "T23:59:59.999Z").getTime();
    items = items.filter((item) => {
      const d = item.date?.start;
      if (!d) return false;
      return new Date(d).getTime() <= endMs;
    });
  }

  // ── Normalize events ──
  const events = items.map((item) => {
    const loc = item.location || {};
    const inv = item.inventory || {};
    const img = item.img || {};

    // Parse date for display
    let dayOfWeek = "";
    let formattedDate = "";
    let formattedTime = "";

    if (item.date?.start) {
      try {
        const d = new Date(item.date.start);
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

    // Build event URL: https://www.ticombo.com/en/music-tickets/{safeUrlName}/{eventId}?quantity=0
    // Must include eventId UUID for manifest fetcher to extract it
    const eventUrl = item.eventId && item.safeUrlName
      ? `${TICOMBO_BASE}/en/${item.category || "events"}-tickets/${item.safeUrlName}/${item.eventId}?quantity=0`
      : "";

    // Get thumbnail image
    const imageUrl =
      img.thumbnail?.sm || img.thumbnail?.md || img.originalThumb || "";

    return {
      eventId: item.eventId,
      name: item.name || "",
      url: eventUrl,
      imageUrl,
      dayOfWeek,
      formattedDate,
      formattedTime,
      isTbd: Boolean(item.date?.tbdDate),
      venueName: loc.venue || "",
      venueLocation: loc.city
        ? `${loc.city}, ${loc.country || ""}`
        : "",
      minPrice: inv.startPrice,
      maxPrice: inv.maxPrice,
      ticketCount: inv.forSale || 0,
      category: item.category || "",
      subcategory: item.subcategory || "",
    };
  });

  return {
    events,
    page: 0,
    total: events.length,
    hasMore: false, // No pagination support
  };
}
