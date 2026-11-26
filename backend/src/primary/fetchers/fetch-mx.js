import { matchesSection } from "../utils/mxSectionMapper.js";
import { getTmCookie } from "../utils/tmCookieStore.js";
import { fetchQuickpicks } from "./quickpicksFetcher.js";

if (!getTmCookie("MX")) {
  console.warn(
    "[SCRAPER-MX] ⚠️ UYARI: TM_MX_COOKIE PrimaryCookies.env içinde tanımlı değil — MX istekleri başarısız olacak.",
  );
}

export const MX_QUICKPICKS_SITE = {
  domain: "MX",
  tag: "SCRAPER-MX",
  host: "www.ticketmaster.com.mx",
  origin: "https://www.ticketmaster.com.mx",
  manifestUrl: (eventId) => `https://pubapi.ticketmaster.com.mx/sdk/static/manifest/v1/${eventId}`,
  matchesSection,
  currency: "MXN",
};

/**
 * Ticketmaster MX quickpicks API üzerinden bilet müsaitlik kontrolü (ortak quickpicksFetcher.js).
 *
 * @param {object} opts
 * @param {string} opts.eventId - Alfanümerik event ID
 * @param {string[]|null} opts.sectionsToCheck - Hedef section code'ları dizisi (null = broad mode)
 * @param {number} opts.minSeats - Minimum yan yana koltuk sayısı
 * @param {number|null} opts.maxPrice - Bilet başına tavan fiyat, cents cinsinden (null = sınırsız)
 * @returns {Promise<object>}
 */
export function fetchMX(opts) {
  return fetchQuickpicks(MX_QUICKPICKS_SITE, opts);
}
