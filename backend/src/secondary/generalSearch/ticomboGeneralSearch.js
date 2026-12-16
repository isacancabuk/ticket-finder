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
 * NOTE: $nearby returns events worldwide ordered by distance and ignores date
 * parameters. We page through it until events fall outside RADIUS_KM, then
 * filter by date and paginate in-memory.
 */

import {
  getTicomboHeaders,
  updateTicomboCookiesFromResponse,
  reloadTicomboCookiesFromDisk,
  TICOMBO_BASE,
} from "../shared/ticomboCookieStore.js";
import { buildTicomboEventUrl } from "../shared/ticomboUrl.js";

// Re-export geocodeCity from shared for route convenience
export { geocodeCity } from "../shared/geocodeCity.js";

const API_PAGE_SIZE = 100; // API default is 20
const MAX_API_PAGES = 15;
const RADIUS_KM = 80; // Same radius as the Vivid explore search
const PAGE_SIZE = 48;
const CACHE_TTL_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15 * 1000;

// "lat,lon" → { ts, events } — keeps "Daha Fazla Göster" and date changes from re-fetching every page
const nearbyCache = new Map();

/** Great-circle distance in km */
function distanceKm(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** Fetch one $nearby page; reloads cookies and retries once on auth / non-JSON responses */
async function fetchNearbyPage(position, page, isRetry = false) {
  const url =
    `${TICOMBO_BASE}/prod/discovery/events/$nearby` +
    `?position=${position}&category=&subcategory=&limit=${API_PAGE_SIZE}&page=${page}`;

  const res = await fetch(url, {
    headers: getTicomboHeaders(),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  updateTicomboCookiesFromResponse(res);

  const isJson = (res.headers.get("content-type") || "").includes("json");
  if (!res.ok || !isJson) {
    const preview = (await res.text()).slice(0, 150);
    console.error(`[ticombo-general] Nearby API error (${res.status}, page ${page}):`, preview);

    if (!isRetry && (!isJson || [400, 401, 403].includes(res.status))) {
      console.log("[ticombo-general] Reloading cookies from disk and retrying...");
      reloadTicomboCookiesFromDisk();
      await new Promise((r) => setTimeout(r, 1000));
      return fetchNearbyPage(position, page, true);
    }
    throw new Error(`Ticombo nearby API error: ${res.status}${isJson ? "" : " (non-JSON)"}`);
  }

  const data = await res.json();
  if (data.error) throw new Error("Ticombo nearby API returned error=true");
  return data.payload || [];
}

/** All events within RADIUS_KM of the location, sorted by date */
async function fetchNearbyEvents(lat, lon) {
  const position = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const cached = nearbyCache.get(position);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.events;

  const byId = new Map();
  let page = 1;
  for (; page <= MAX_API_PAGES; page++) {
    const items = await fetchNearbyPage(position, page);
    const inRadius = items.filter((item) => {
      const pos = item.location?.pos;
      return pos?.lat != null && pos?.lon != null && distanceKm(lat, lon, pos.lat, pos.lon) <= RADIUS_KM;
    });
    inRadius.forEach((item) => byId.set(item.eventId, normalizeEvent(item)));
    if (inRadius.length === 0 || items.length < API_PAGE_SIZE) break;
  }

  const events = [...byId.values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  console.log(`[ticombo-general] ${position}: ${events.length} events within ${RADIUS_KM}km (${Math.min(page, MAX_API_PAGES)} pages)`);

  for (const [key, entry] of nearbyCache) {
    if (Date.now() - entry.ts >= CACHE_TTL_MS) nearbyCache.delete(key);
  }
  nearbyCache.set(position, { ts: Date.now(), events });
  return events;
}

/** Normalize a Ticombo event to the common explore card format */
function normalizeEvent(item) {
  const loc = item.location || {};
  const inv = item.inventory || {};
  const img = item.img || {};

  // date.start is venue-local wall time with a "Z" suffix, so format it as UTC;
  // otherwise a 22:00 show in Mexico City is shown on the next day.
  const startsAt = item.date?.start || "";
  const d = new Date(startsAt);
  const hasDate = !isNaN(d.getTime());
  const format = (options) => (hasDate ? d.toLocaleString("en", { timeZone: "UTC", ...options }) : "");

  return {
    eventId: item.eventId,
    name: item.name || "",
    url: buildTicomboEventUrl(item),
    imageUrl: img.thumbnail?.sm || img.thumbnail?.md || img.originalThumb || "",
    startsAt,
    dayOfWeek: format({ weekday: "short" }),
    formattedDate: hasDate ? `${d.getUTCDate()} ${format({ month: "short" })}` : "",
    formattedTime: !hasDate || item.date?.tbdTime ? "TBA" : startsAt.slice(11, 16),
    isTbd: Boolean(item.date?.tbdDate),
    venueName: loc.venue || "",
    venueLocation: loc.city ? `${loc.city}, ${loc.country || ""}` : "",
    minPrice: inv.startPrice,
    maxPrice: inv.maxPrice,
    ticketCount: inv.forSale || 0,
    category: item.category || "",
    subcategory: item.subcategory || "",
  };
}

/**
 * Fetch events near a location.
 *
 * @param {number} lat - Latitude
 * @param {number} lon - Longitude
 * @param {string|null} [startDate=null] - Optional "YYYY-MM-DD" (venue-local)
 * @param {string|null} [endDate=null] - Optional "YYYY-MM-DD" (venue-local)
 * @param {number} [page=0] - Page number (0-indexed)
 * @returns {Promise<{events: Array, page: number, total: number, hasMore: boolean}>}
 */
export async function fetchTicomboExploreEvents(lat, lon, startDate = null, endDate = null, page = 0) {
  let events = await fetchNearbyEvents(lat, lon);

  if (startDate) events = events.filter((e) => e.startsAt && e.startsAt.slice(0, 10) >= startDate);
  if (endDate) events = events.filter((e) => e.startsAt && e.startsAt.slice(0, 10) <= endDate);

  const start = page * PAGE_SIZE;
  return {
    events: events.slice(start, start + PAGE_SIZE),
    page,
    total: events.length,
    hasMore: start + PAGE_SIZE < events.length,
  };
}
