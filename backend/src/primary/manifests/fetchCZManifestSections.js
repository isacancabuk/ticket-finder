import { normalizeError } from "../utils/normalizeError.js";
import { fetchLevelBlockManifest } from "./euManifestHelpers.js";
import { getTmCookie } from "../utils/tmCookieStore.js";

const baseHeadersCZ = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.ticketmaster.cz/",
  Origin: "https://www.ticketmaster.cz",
};
const cookieHeadersCZ = {
  ...baseHeadersCZ,
  get Cookie() {
    return getTmCookie("CZ");
  },
};

/**
 * Ticketmaster CZ (Çekya) etkinliğinin section listesi.
 *
 * Örnek (O2 arena, Praha): levels "1P" = 1. POSCHODÍ, "4P" = 4. POSCHODÍ, "PL" = Plocha; birincil
 * manifest'in sections listesinde yalnızca ZTP (tekerlekli sandalye) ve ayakta alanı var
 * (103Z, 120Z, 121Z, ST = Stání). Oturmalı bölümler yalnızca pubapi'de: "1P-101" … "4P-426", "PL-ST".
 * Bölüm kodları katlar arasında tekrar etmediği için seçicide kısa kod kullanılır:
 *   { code: "1P",   name: "1. POSCHODÍ (tüm bölümler)", category, isCategory: true }  → katın tamamı
 *   { code: "101",  name: "1. POSCHODÍ · 101",          category }                    → tek bölüm
 *   { code: "103Z", name: "1. POSCHODÍ · 103 ZTP",      category }
 *   { code: "ST",   name: "Plocha · Stání",             category }
 *
 * Eşleştirme (evaluateAvailability; enablePrefixMatch + exactSuffixMatch): "101" ve "1P-101"
 * yalnız o bölümü ("103" → "103Z" değil), "1P" 1. POSCHODÍ'nin tamamını, "PL" / "ST" ayakta alanı bulur.
 *
 * @param {object} opts
 * @param {string} opts.eventId - Numeric event ID
 * @param {string} [opts.domain="cz"] - TLD for the TM domain
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string, category?: string|null, isCategory?: boolean}>, error?: string}>}
 */
export async function fetchCZManifestSections({ eventId, domain = "cz" }) {
  const result = await fetchLevelBlockManifest({
    url: `https://availability.ticketmaster.${domain}/api/v2/TM_CZ/manifest/${eventId}`,
    headers: baseHeadersCZ,
    cookieHeaders: cookieHeadersCZ,
    region: "CZ",
    eventId,
    logTag: "cz-manifest",
    codeStyle: "uniqueSuffix",
    allLabel: "tüm bölümler",
  });

  if (!result.ok) {
    const normalized = normalizeError(result.err);
    return { success: false, error: `${normalized.category}: ${normalized.message}` };
  }
  return { success: true, sections: result.sections };
}
