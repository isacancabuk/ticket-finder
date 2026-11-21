import { normalizeError } from "../utils/normalizeError.js";
import { sortManifestSections } from "../../shared/classifyManifestSection.js";
import { fetchSuffixStyleManifest } from "./euManifestHelpers.js";
import { getTmCookie } from "../utils/tmCookieStore.js";

const headersES = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.ticketmaster.es/",
  Origin: "https://www.ticketmaster.es",
  get Cookie() {
    return getTmCookie("ES");
  },
};

/**
 * Fetches the manifest for a Ticketmaster ES event and extracts
 * section code + name pairs.
 *
 * Sections are sorted by semantic priority:
 * 1. Floor/Standing/Special premium areas (e.g., Pista General, Gold Circle)
 * 2. Other named special areas (e.g., Loge, Box, Club)
 * 3. Non-numeric codes
 * 4. Numeric seating sections (sorted numerically)
 * 5. Unknown items
 *
 * This works cross-domain by considering both code and name semantics,
 * prioritizing areas that are harder for users to guess manually.
 *
 * @param {object} opts
 * @param {string} opts.eventId - Numeric event ID
 * @param {string} [opts.domain="es"] - TLD for the TM domain (e.g. "es")
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string}>, error?: string}>}
 */
export async function fetchESManifestSections({ eventId, domain = "es" }) {
  const url = `https://availability.ticketmaster.${domain}/api/v2/TM_ES/manifest/${eventId}`;

  // Yeniden denemeli birincil istek + cookie'siz pubapi fallback (403 / bot koruması için yedek,
  // ayrıca section → kat bağı); bkz. euManifestHelpers.js
  const result = await fetchSuffixStyleManifest({ url, headers: headersES, region: "ES", eventId, logTag: "es-manifest" });

  if (!result.ok) {
    const normalized = normalizeError(result.err);
    return { success: false, error: `${normalized.category}: ${normalized.message}` };
  }

  return { success: true, sections: sortManifestSections(result.sections) };
}
