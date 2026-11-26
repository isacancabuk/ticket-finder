import { normalizeError } from "../utils/normalizeError.js";
import { fetchLevelBlockManifest } from "./euManifestHelpers.js";
import { getTmCookie } from "../utils/tmCookieStore.js";

const baseHeadersAT = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.ticketmaster.at/",
  Origin: "https://www.ticketmaster.at",
};
const cookieHeadersAT = {
  ...baseHeadersAT,
  get Cookie() {
    return getTmCookie("AT");
  },
};

/**
 * Ticketmaster AT (Avusturya) etkinliğinin section listesi — kat + blok birleşik kodlarıyla.
 *
 * AT'de blok harfleri her katta tekrar eder ("Block I" hem 1. hem 3. Rang Sektor E'de var).
 * Availability anahtarları bu yüzden "<kat>-<blok>" biçimindedir: "E3-I", "E1-J", "I-GA1".
 *
 * Çıktı (seçicide kat sırasıyla):
 *   { code: "E3",   name: "3. Rang Sektor E (tüm bloklar)", category, isCategory: true }  → katın tamamı
 *   { code: "E3-I", name: "3. Rang Sektor E · Block I",     category }                    → tek blok
 *
 * Eşleştirme (evaluateAvailability, compoundKeyMatch): "E3-I" yalnız o anahtarı, "E3" o katın
 * tüm bloklarını, "I" yalnız Innenraum'u ("I-GA1", "I-GA2") bulur.
 *
 * @param {object} opts
 * @param {string} opts.eventId - Numeric event ID
 * @param {string} [opts.domain="at"] - TLD for the TM domain
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string, category?: string|null, isCategory?: boolean}>, error?: string}>}
 */
export async function fetchATManifestSections({ eventId, domain = "at" }) {
  const result = await fetchLevelBlockManifest({
    url: `https://availability.ticketmaster.${domain}/api/v2/TM_AT/manifest/${eventId}`,
    headers: baseHeadersAT,
    cookieHeaders: cookieHeadersAT,
    region: "AT",
    eventId,
    logTag: "at-manifest",
    codeStyle: "compound",
    allLabel: "tüm bloklar",
    blockLabel: (suffix) => `Block ${suffix}`,
  });

  if (!result.ok) {
    const normalized = normalizeError(result.err);
    return { success: false, error: `${normalized.category}: ${normalized.message}` };
  }
  return { success: true, sections: result.sections };
}
