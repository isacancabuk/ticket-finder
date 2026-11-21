import { normalizeError } from "../utils/normalizeError.js";
import { sortManifestSections } from "../../shared/classifyManifestSection.js";
import { fetchSuffixStyleManifest } from "./euManifestHelpers.js";
import { getTmCookie } from "../utils/tmCookieStore.js";

const headersCH = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.ticketmaster.ch/",
  Origin: "https://www.ticketmaster.ch",
  get Cookie() {
    return getTmCookie("CH");
  },
};

/**
 * Fetches the manifest for a Ticketmaster CH event and extracts
 * section code + name pairs (sections preferred over levels).
 *
 * Birincil availability manifest'i bot korumasında (403) sık takılır: istek bir kez daha
 * denenir, yine olmazsa cookie'siz pubapi fallback kullanılır. Fallback'teki kat önekleri
 * ("E1-A1") section'lara `category` (örn. "Sitzplatz") olarak eklenir.
 *
 * @param {object} opts
 * @param {string} opts.eventId - Numeric event ID
 * @param {string} [opts.domain="ch"] - TLD for the TM domain
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string, category?: string|null}>, error?: string}>}
 */
export async function fetchCHManifestSections({ eventId, domain = "ch" }) {
  const url = `https://availability.ticketmaster.${domain}/api/v2/TM_CH/manifest/${eventId}`;

  // Yeniden denemeli birincil istek + cookie'siz pubapi fallback (403 / bot koruması için yedek,
  // ayrıca section → kat bağı); bkz. euManifestHelpers.js
  const result = await fetchSuffixStyleManifest({ url, headers: headersCH, region: "CH", eventId, logTag: "ch-manifest" });

  if (!result.ok) {
    const normalized = normalizeError(result.err);
    return { success: false, error: `${normalized.category}: ${normalized.message}` };
  }

  return { success: true, sections: sortManifestSections(result.sections) };
}
