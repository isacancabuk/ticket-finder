import axios from "axios";
import { normalizeError } from "../utils/normalizeError.js";
import { sortManifestSections } from "../../shared/classifyManifestSection.js";
import { getWithRetry, annotateLevelEnriched, fallbackOnlyResult } from "./euManifestHelpers.js";
import { getTmCookie } from "../utils/tmCookieStore.js";

const headersPL = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.ticketmaster.pl/",
  Origin: "https://www.ticketmaster.pl",
  get Cookie() {
    return getTmCookie("PL");
  },
};

/**
 * Fallback manifest API'den detaylı alt-section bilgilerini çeker.
 *
 * @param {string} eventId
 * @returns {Promise<Array<{name: string, numSeats: number}> | null>}
 */
async function fetchFallbackManifestSections(eventId) {
  const fallbackUrl = `https://pubapi.ticketmaster.com/sdk/static/manifest/v1/PL-${eventId}`;
  try {
    const res = await axios.get(fallbackUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
        Accept: "application/json",
      },
      timeout: 10000,
    });

    if (res.data && Array.isArray(res.data.manifestSections)) {
      return res.data.manifestSections;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Fallback manifestSection name'inden okunabilir isim üretir.
 * "D-D1"   → "Trybuna dolna D1"
 * "G-G15"  → "Trybuna górna G15"
 * "K1-K11" → "Sektor K K11"
 *
 * @param {string} sectionName - Fallback API'deki section name (örn: "D-D1")
 * @param {Map<string, string>} levelNameMap - Level code → display name map
 * @returns {{ code: string, name: string, _parentLevel: string } | null}
 */
function parseFallbackSection(sectionName, levelNameMap) {
  if (!sectionName || typeof sectionName !== "string") return null;

  const dashIdx = sectionName.indexOf("-");
  if (dashIdx < 0) return null;

  const levelCode = sectionName.substring(0, dashIdx);
  const suffix = sectionName.substring(dashIdx + 1);

  if (!suffix) return null;

  const levelName = levelNameMap.get(levelCode) || levelCode;

  return {
    code: sectionName,
    name: `${levelName} ${suffix}`,
    _parentLevel: levelCode,
  };
}

/**
 * Fetches the manifest for a Ticketmaster PL event and extracts
 * section code + name pairs.
 *
 * Primary manifest yetersiz kaldığında fallback API'den detaylı
 * alt-section'ları çekerek listeyi zenginleştirir.
 *
 * @param {object} opts
 * @param {string} opts.eventId - Numeric event ID
 * @param {string} [opts.domain="pl"] - TLD for the TM domain
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string}>, error?: string}>}
 */
export async function fetchPLManifestSections({ eventId, domain = "pl" }) {
  const url = `https://availability.ticketmaster.${domain}/api/v2/TM_PL/manifest/${eventId}`;

  try {
    // Bot koruması (403) / geçici hatalarda bir kez daha dener
    const res = await getWithRetry(url, headersPL);

    const data = res.data;

    if (!data || typeof data !== "object") {
      return {
        success: false,
        error: "Manifest response missing expected object structure",
      };
    }

    const levels = Array.isArray(data.levels) ? data.levels : [];
    const primarySections = Array.isArray(data.sections) ? data.sections : [];

    const rawItems = [...primarySections, ...levels];

    if (rawItems.length === 0) {
      return {
        success: false,
        error: "Manifest response missing sections and levels arrays",
      };
    }

    // Level code → display name mapping
    const levelNameMap = new Map();
    const levelCodes = new Set();
    for (const lvl of levels) {
      if (lvl.code && lvl.name) {
        levelNameMap.set(lvl.code, lvl.name);
        levelCodes.add(lvl.code);
      }
    }

    // ── Fallback enrichment ───────────────────────────────────
    let subSections = [];
    if (levelCodes.size > 0) {
      const fallback = await fetchFallbackManifestSections(eventId);
      if (fallback && fallback.length > 0) {
        const parsed = fallback
          .map((ms) => parseFallbackSection(ms.name, levelNameMap))
          .filter(Boolean);

        const primaryCodes = new Set(rawItems.map((s) => s.code?.toUpperCase()));
        subSections = parsed.filter(
          (s) => !primaryCodes.has(s.code.toUpperCase()),
        );
      }
    }

    // Fallback compound code'lar (D-D1) primary section'larla (D1)
    // aynı bölüme işaret ediyorsa, primary olanı çıkar
    const fallbackSuffixes = new Set(
      subSections.map((s) => {
        const d = s.code.indexOf("-");
        return d >= 0 ? s.code.substring(d + 1).toUpperCase() : "";
      }).filter(Boolean)
    );

    const allItems = rawItems
      .filter((s) => s.code && s.name)
      .filter((s) => {
        if (levelCodes.has(s.code)) return true;
        return !fallbackSuffixes.has(s.code.toUpperCase());
      })
      .map((s) => ({ code: s.code, name: s.name }));

    // Sub-section'ları parent level'ın hemen sonrasına ekle
    const enrichedSections = [];
    for (const item of allItems) {
      enrichedSections.push(item);

      if (levelCodes.has(item.code)) {
        const children = subSections
          .filter((s) => s._parentLevel === item.code)
          .map(({ _parentLevel, ...rest }) => rest)
          .sort((a, b) => a.code.localeCompare(b.code));
        enrichedSections.push(...children);
      }
    }

    const sorted = sortManifestSections(annotateLevelEnriched(enrichedSections, levels));

    return { success: true, sections: sorted };
  } catch (err) {
    // Birincil manifest erişilemedi → cookie'siz pubapi fallback ile devam et
    const fallbackOnly = await fallbackOnlyResult("PL", eventId, "pl-manifest", err, sortManifestSections);
    if (fallbackOnly) return fallbackOnly;

    const normalized = normalizeError(err);
    return {
      success: false,
      error: `${normalized.category}: ${normalized.message}`,
    };
  }
}

