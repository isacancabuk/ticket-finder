import axios from "axios";
import { normalizeError } from "../utils/normalizeError.js";
import { sortManifestSections } from "../../shared/classifyManifestSection.js";
import { getWithRetry, annotateLevelEnriched, fallbackOnlyResult } from "./euManifestHelpers.js";
import { getTmCookie } from "../utils/tmCookieStore.js";

const headersNL = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.ticketmaster.nl/",
  Origin: "https://www.ticketmaster.nl",
  get Cookie() {
    return getTmCookie("NL");
  },
};

/**
 * Fallback manifest API'den detaylı alt-section bilgilerini çeker.
 * Primary manifest sadece ana level'ları (1, 2, V) verdiğinde,
 * bu API'den 1-101, 1-102, 2-201, V-GC gibi alt-section'lar alınır.
 *
 * @param {string} eventId
 * @returns {Promise<Array<{name: string, numSeats: number}> | null>}
 */
async function fetchFallbackManifestSections(eventId) {
  const fallbackUrl = `https://pubapi.ticketmaster.com/sdk/static/manifest/v1/NL-${eventId}`;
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
    // Fallback başarısız olursa sessizce devam et
    return null;
  }
}

/**
 * Fallback manifestSection name'inden okunabilir isim üretir.
 * "1-101"  → "1e Ring 101"
 * "2-213"  → "2e Ring 213"
 * "V-GC"   → "Vloer GC"
 * "V-"     → null (suffix boş, skip)
 *
 * @param {string} sectionName - Fallback API'deki section name (örn: "1-101")
 * @param {Map<string, string>} levelNameMap - Level code → display name map
 * @returns {{ code: string, name: string, _parentLevel: string } | null}
 */
function parseFallbackSection(sectionName, levelNameMap) {
  if (!sectionName || typeof sectionName !== "string") return null;

  const dashIdx = sectionName.indexOf("-");
  if (dashIdx < 0) return null;

  const levelCode = sectionName.substring(0, dashIdx);
  const suffix = sectionName.substring(dashIdx + 1);

  // Suffix boşsa atla
  if (!suffix) return null;

  const levelName = levelNameMap.get(levelCode) || levelCode;

  return {
    code: sectionName,               // "1-101", "2-213", "V-GC"
    name: `${levelName} ${suffix}`,  // "1e Ring 101", "2e Ring 213", "Vloer GC"
    _parentLevel: levelCode,         // Sorting için hangi level'ın altında
  };
}

/**
 * Fetches the manifest for a Ticketmaster NL event and extracts
 * section code + name pairs.
 *
 * Primary manifest sadece ana level'ları verdiğinde (1, 2, V gibi),
 * fallback API'den detaylı alt-section'ları çekerek zenginleştirir.
 * Alt-section'lar parent level'ın hemen altına eklenir.
 *
 * @param {object} opts
 * @param {string} opts.eventId - Numeric event ID
 * @param {string} [opts.domain="nl"] - TLD for the TM domain
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string}>, error?: string}>}
 */
export async function fetchNLManifestSections({ eventId, domain = "nl" }) {
  const url = `https://availability.ticketmaster.${domain}/api/v2/TM_NL/manifest/${eventId}`;

  try {
    // Bot koruması (403) / geçici hatalarda bir kez daha dener
    const res = await getWithRetry(url, headersNL);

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

    // Level code → display name mapping (örn: "1" → "1e Ring", "V" → "Vloer")
    const levelNameMap = new Map();
    const levelCodes = new Set();
    for (const lvl of levels) {
      if (lvl.code && lvl.name) {
        levelNameMap.set(lvl.code, lvl.name);
        levelCodes.add(lvl.code);
      }
    }

    // ── Fallback enrichment ───────────────────────────────────
    // Primary manifest sadece ana level'ları veriyorsa,
    // fallback API'den alt-section'ları çek ve ekle.
    let subSections = [];
    if (levelCodes.size > 0) {
      const fallback = await fetchFallbackManifestSections(eventId);
      if (fallback && fallback.length > 0) {
        const parsed = fallback
          .map((ms) => parseFallbackSection(ms.name, levelNameMap))
          .filter(Boolean);

        // Primary sections'taki kodlarla çakışmayanları ekle
        const primaryCodes = new Set(rawItems.map((s) => s.code?.toUpperCase()));
        subSections = parsed.filter(
          (s) => !primaryCodes.has(s.code.toUpperCase()),
        );
      }
    }

    // Primary items + sub-sections birleştir
    // Fallback'ten gelen compound code'lar (V-GC) primary section'larla (GC)
    // aynı bölüme işaret ediyorsa, primary olanı çıkar (compound daha doğru eşleşir)
    const fallbackSuffixes = new Set(
      subSections.map((s) => {
        const d = s.code.indexOf("-");
        return d >= 0 ? s.code.substring(d + 1).toUpperCase() : "";
      }).filter(Boolean)
    );

    const allItems = rawItems
      .filter((s) => s.code && s.name)
      .filter((s) => {
        // Level code'ları her zaman tut
        if (levelCodes.has(s.code)) return true;
        // Primary section code fallback compound'da suffix olarak varsa atla
        return !fallbackSuffixes.has(s.code.toUpperCase());
      })
      .map((s) =>
        levelCodes.has(s.code)
          ? { code: s.code, name: s.name, category: s.name, isCategory: true }
          : { code: s.code, name: s.name },
      );

    // Sub-section'ları parent level'ın hemen sonrasına ekle
    const enrichedSections = [];
    for (const item of allItems) {
      enrichedSections.push(item);

      // Bu item bir level ise, altındaki sub-section'ları ekle
      if (levelCodes.has(item.code)) {
        const children = subSections
          .filter((s) => s._parentLevel === item.code)
          // _parentLevel → category (ilan fiyatlandırma sihirbazı için ek alan)
          .map(({ _parentLevel, ...rest }) => ({ ...rest, category: levelNameMap.get(_parentLevel) || null }))
          .sort((a, b) => a.code.localeCompare(b.code));
        enrichedSections.push(...children);
      }
    }

    // Sort using semantic classification helper
    const sorted = sortManifestSections(annotateLevelEnriched(enrichedSections, levels));

    return { success: true, sections: sorted };
  } catch (err) {
    // Birincil manifest erişilemedi → cookie'siz pubapi fallback ile devam et
    const fallbackOnly = await fallbackOnlyResult("NL", eventId, "nl-manifest", err, sortManifestSections);
    if (fallbackOnly) return fallbackOnly;

    const normalized = normalizeError(err);
    return {
      success: false,
      error: `${normalized.category}: ${normalized.message}`,
    };
  }
}
