import { matchesSection } from "../utils/auSectionMapper.js";
import { getTmCookie } from "../utils/tmCookieStore.js";
import { fetchQuickpicks } from "./quickpicksFetcher.js";

if (!getTmCookie("AU")) {
  console.warn(
    "[SCRAPER-AU] ⚠️ UYARI: TM_AU_COOKIE PrimaryCookies.env içinde tanımlı değil — AU istekleri başarısız olacak.",
  );
}

export const AU_QUICKPICKS_SITE = {
  domain: "AU",
  tag: "SCRAPER-AU",
  host: "www.ticketmaster.com.au",
  origin: "https://www.ticketmaster.com.au",
  // pubapi.ticketmaster.com.au yok; AU manifest'i genel pubapi host'unda (GA bayraklı)
  manifestUrl: (eventId) => `https://pubapi.ticketmaster.com/sdk/static/manifest/v1/${eventId}`,
  matchesSection,
  currency: "AUD",
};

/**
 * Ticketmaster AU (Avustralya) quickpicks API üzerinden bilet müsaitlik kontrolü.
 * MX ile aynı platform ve akış (quickpicksFetcher.js): floor-only (ayakta / GA tribün) sorguda
 * qty=1, oturmalı sorguda qty=minSeats ile tüm sayfalar taranır.
 *
 * @param {object} opts
 * @param {string} opts.eventId - Alfanümerik event ID ("250065036F1C0E53")
 * @param {string[]|null} opts.sectionsToCheck - Hedef bölümler ("115A", "223", "FRNTGA"; null = tüm salon)
 * @param {number} opts.minSeats - Minimum yan yana koltuk sayısı
 * @param {number|null} opts.maxPrice - Bilet başına tavan fiyat, AUD cent (null = sınırsız)
 * @returns {Promise<object>}
 */
export function fetchAU(opts) {
  return fetchQuickpicks(AU_QUICKPICKS_SITE, opts);
}
