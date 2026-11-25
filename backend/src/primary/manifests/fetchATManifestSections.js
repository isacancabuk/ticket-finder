import { normalizeError } from "../utils/normalizeError.js";
import { sortManifestSections } from "../../shared/classifyManifestSection.js";
import { fetchSuffixStyleManifest } from "./euManifestHelpers.js";
import { getTmCookie } from "../utils/tmCookieStore.js";

const headersAT = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.ticketmaster.at/",
  Origin: "https://www.ticketmaster.at",
  get Cookie() {
    return getTmCookie("AT");
  },
};

/**
 * Ticketmaster AT (Avusturya) etkinliğinin manifest'inden section code + name çiftlerini çıkarır
 * (section'lar kat listesine tercih edilir). Yapı CH ile aynıdır:
 *   levels   → "A1" = "1. Rang Sektor A", "I" = "Innenraum"
 *   sections → "E" = "Block E", "GA1" = "INNENRAUM STEHPLATZ"
 * Availability anahtarları "<kat>-<section>" biçimindedir ("A1-E", "I-GA1").
 *
 * Birincil manifest cookie'siz de yanıt verir; 403 / ağ hatasında bir kez daha denenir, yine
 * olmazsa cookie'siz pubapi fallback ("AT-<eventId>") kullanılır. Fallback'teki kat önekleri
 * section'lara `category` olarak eklenir.
 *
 * @param {object} opts
 * @param {string} opts.eventId - Numeric event ID
 * @param {string} [opts.domain="at"] - TLD for the TM domain
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string, category?: string|null}>, error?: string}>}
 */
export async function fetchATManifestSections({ eventId, domain = "at" }) {
  const url = `https://availability.ticketmaster.${domain}/api/v2/TM_AT/manifest/${eventId}`;

  const result = await fetchSuffixStyleManifest({ url, headers: headersAT, region: "AT", eventId, logTag: "at-manifest" });

  if (!result.ok) {
    const normalized = normalizeError(result.err);
    return { success: false, error: `${normalized.category}: ${normalized.message}` };
  }

  return { success: true, sections: sortManifestSections(result.sections) };
}
