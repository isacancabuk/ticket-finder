import { normalizeError } from "../utils/normalizeError.js";
import { fetchLevelBlockManifest } from "./euManifestHelpers.js";
import { getTmCookie } from "../utils/tmCookieStore.js";

const baseHeadersDK = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.ticketmaster.dk/",
  Origin: "https://www.ticketmaster.dk",
};
const cookieHeadersDK = {
  ...baseHeadersDK,
  get Cookie() {
    return getTmCookie("DK");
  },
};

/**
 * Ticketmaster DK (Danimarka) etkinliğinin section listesi.
 *
 * Örnek (Royal Arena): levels "1" = LEVEL 1, "3" = LEVEL 3, "G" = GULV; birincil manifest'in
 * sections listesinde yalnızca ayakta / GA alanları var (GC = GOLDEN CIRCLE, STP = STÅPLADS).
 * Oturmalı bölümler yalnızca pubapi'de: "1-102" … "3-318", "G-GC", "G-STP".
 * Bölüm numaraları katlar arasında tekrar etmediği için seçicide kısa kod kullanılır:
 *   { code: "1",   name: "LEVEL 1 (tüm bölümler)", category, isCategory: true }  → katın tamamı
 *   { code: "102", name: "LEVEL 1 · 102",          category }                    → tek bölüm
 *   { code: "GC",  name: "GULV · GOLDEN CIRCLE VIA G3/G4", category }
 * Aynı numara iki katta görülürse o bölüm "<kat>-<bölüm>" koduyla listelenir.
 *
 * Eşleştirme (evaluateAvailability; enablePrefixMatch + exactSuffixMatch): "102" ve "1-102"
 * yalnız o bölümü, "1" LEVEL 1'in tamamını, "G" Golden Circle + Ståplads'ı bulur.
 *
 * @param {object} opts
 * @param {string} opts.eventId - Numeric event ID
 * @param {string} [opts.domain="dk"] - TLD for the TM domain
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string, category?: string|null, isCategory?: boolean}>, error?: string}>}
 */
export async function fetchDKManifestSections({ eventId, domain = "dk" }) {
  const result = await fetchLevelBlockManifest({
    url: `https://availability.ticketmaster.${domain}/api/v2/TM_DK/manifest/${eventId}`,
    headers: baseHeadersDK,
    cookieHeaders: cookieHeadersDK,
    region: "DK",
    eventId,
    logTag: "dk-manifest",
    codeStyle: "uniqueSuffix",
    allLabel: "tüm bölümler",
  });

  if (!result.ok) {
    const normalized = normalizeError(result.err);
    return { success: false, error: `${normalized.category}: ${normalized.message}` };
  }
  return { success: true, sections: result.sections };
}
