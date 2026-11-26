import { normalizeError } from "../utils/normalizeError.js";
import { fetchLevelBlockManifest } from "./euManifestHelpers.js";
import { getTmCookie } from "../utils/tmCookieStore.js";

const baseHeadersAE = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.ticketmaster.ae/",
  Origin: "https://www.ticketmaster.ae",
};
const cookieHeadersAE = {
  ...baseHeadersAE,
  get Cookie() {
    return getTmCookie("AE");
  },
};

/**
 * Ticketmaster AE (Birleşik Arap Emirlikleri) etkinliğinin section listesi.
 *
 * Örnek (Etihad Arena, Abu Dhabi): levels "1" = Level 1, "3" = Level 3, "FL" = FLOOR; birincil
 * manifest'in sections listesinde yalnızca ayakta alan var (FLR = Floor). Oturmalı bölümler yalnızca
 * pubapi'de: "1-101" … "3-315", "FL-FLR". Bölüm kodları katlar arasında tekrar etmediği için seçicide
 * kısa kod kullanılır:
 *   { code: "1",   name: "Level 1 (tüm bölümler)", category, isCategory: true }  → katın tamamı
 *   { code: "101", name: "Level 1 · 101",          category }                    → tek bölüm
 *   { code: "FLR", name: "FLOOR · Floor",          category }
 *
 * Eşleştirme (evaluateAvailability; enablePrefixMatch + exactSuffixMatch): "101" ve "1-101"
 * yalnız o bölümü, "1" Level 1'in tamamını, "FL" / "FLR" ayakta alanı bulur.
 *
 * @param {object} opts
 * @param {string} opts.eventId - Numeric event ID
 * @param {string} [opts.domain="ae"] - TLD for the TM domain
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string, category?: string|null, isCategory?: boolean}>, error?: string}>}
 */
export async function fetchAEManifestSections({ eventId, domain = "ae" }) {
  const result = await fetchLevelBlockManifest({
    url: `https://availability.ticketmaster.${domain}/api/v2/TM_AE/manifest/${eventId}`,
    headers: baseHeadersAE,
    cookieHeaders: cookieHeadersAE,
    region: "AE",
    eventId,
    logTag: "ae-manifest",
    codeStyle: "uniqueSuffix",
    allLabel: "tüm bölümler",
  });

  if (!result.ok) {
    const normalized = normalizeError(result.err);
    return { success: false, error: `${normalized.category}: ${normalized.message}` };
  }
  return { success: true, sections: result.sections };
}
