import { normalizeError } from "../utils/normalizeError.js";
import { fetchLevelBlockManifest } from "./euManifestHelpers.js";
import { getTmCookie } from "../utils/tmCookieStore.js";

const baseHeadersFI = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.ticketmaster.fi/",
  Origin: "https://www.ticketmaster.fi",
};
const cookieHeadersFI = {
  ...baseHeadersFI,
  get Cookie() {
    return getTmCookie("FI");
  },
};

/**
 * Ticketmaster FI (Finlandiya) etkinliğinin section listesi.
 *
 * Örnek (Veikkaus Arena, Helsinki): levels "A" = ALAKATSOMO, "B" = AITIO (localar), "P" = PYÖRÄTUOLI,
 * "PE" = PERMANTO, "Y" = YLÄKATSOMO. Anahtarlar pubapi'de: "A-101" … "A-120", "B-A121" … "B-407B",
 * "Y-301" … "Y-318", "P-PY". Bölüm kodları katlar arasında tekrar etmediği için seçicide kısa kod:
 *   { code: "A",    name: "ALAKATSOMO (tüm bölümler)", category, isCategory: true }  → katın tamamı
 *   { code: "108",  name: "ALAKATSOMO · 108",          category }                    → tek bölüm
 *   { code: "A121", name: "AITIO · AITIO 121",         category }                    → tek aitio
 *
 * Eşleştirme (evaluateAvailability; enablePrefixMatch + exactSuffixMatch): "108" ve "A-108"
 * yalnız o bölümü, "A" Alakatsomo'nun tamamını ("A121" aitio'su değil), "B" tüm aitioları bulur.
 *
 * @param {object} opts
 * @param {string} opts.eventId - Numeric event ID
 * @param {string} [opts.domain="fi"] - TLD for the TM domain
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string, category?: string|null, isCategory?: boolean}>, error?: string}>}
 */
export async function fetchFIManifestSections({ eventId, domain = "fi" }) {
  const result = await fetchLevelBlockManifest({
    url: `https://availability.ticketmaster.${domain}/api/v2/TM_FI/manifest/${eventId}`,
    headers: baseHeadersFI,
    cookieHeaders: cookieHeadersFI,
    region: "FI",
    eventId,
    logTag: "fi-manifest",
    codeStyle: "uniqueSuffix",
    allLabel: "tüm bölümler",
  });

  if (!result.ok) {
    const normalized = normalizeError(result.err);
    return { success: false, error: `${normalized.category}: ${normalized.message}` };
  }
  return { success: true, sections: result.sections };
}
