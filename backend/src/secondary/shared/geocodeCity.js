/**
 * Shared Geocoding Service — City autocomplete via Nominatim (OpenStreetMap)
 *
 * Reusable across all general search implementations (Viagogo, StubHub, etc.)
 * Rate-limited to 1 request/second per Nominatim usage policy.
 */

const NOMINATIM_BASE = "https://nominatim.openstreetmap.org/search";
const MIN_QUERY_LENGTH = 3;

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

/* ======================================================================
 * geocodeCity — search for cities via Nominatim
 * ====================================================================== */

/**
 * Search for cities matching the given query string.
 *
 * @param {string} query - City name to search for (min 3 chars)
 * @param {number} [limit=5] - Max number of results
 * @returns {Promise<Array<{name: string, displayName: string, lat: number, lon: number, country: string, countryCode: string}>>}
 */
export async function geocodeCity(query, limit = 5) {
  if (!query || query.trim().length < MIN_QUERY_LENGTH) {
    return [];
  }

  const params = new URLSearchParams({
    q: query.trim(),
    format: "json",
    limit: String(limit),
    addressdetails: "1",
    featuretype: "city",
  });

  const url = `${NOMINATIM_BASE}?${params}`;
  console.log(`[geocode] Geocoding city: "${query}"`);

  const results = await rateLimitedNominatimFetch(url);

  return results
    .filter((r) => {
      const type = r.addresstype || r.type || "";
      return ["city", "town", "village", "suburb", "municipality"].includes(
        type
      );
    })
    .map((r) => ({
      name:
        r.address?.city ||
        r.address?.town ||
        r.address?.village ||
        r.name ||
        "",
      displayName: r.display_name || "",
      lat: parseFloat(r.lat),
      lon: parseFloat(r.lon),
      country: r.address?.country || "",
      countryCode: (r.address?.country_code || "").toUpperCase(),
    }));
}
