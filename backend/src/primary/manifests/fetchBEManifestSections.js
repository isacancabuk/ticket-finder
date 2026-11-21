import axios from "axios";
import { normalizeError } from "../utils/normalizeError.js";
import { sortManifestSections } from "../../shared/classifyManifestSection.js";
import { getWithRetry, annotateLevelEnriched, fallbackOnlyResult } from "./euManifestHelpers.js";
import { getTmCookie } from "../utils/tmCookieStore.js";

const headersBE = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.ticketmaster.be/",
  Origin: "https://www.ticketmaster.be",
  get Cookie() {
    return getTmCookie("BE");
  },
};

/**
 * Fallback manifest API'den detaylı alt-section bilgilerini çeker.
 * Primary manifest sadece ana level'ları (BA, TR, P) verdiğinde,
 * bu API'den TR-100, TR-L4, BA-201 gibi alt-section'lar alınır.
 *
 * @param {string} eventId
 * @returns {Promise<Array<{name: string, numSeats: number}> | null>}
 */
async function fetchFallbackManifestSections(eventId) {
  const fallbackUrl = `https://pubapi.ticketmaster.com/sdk/static/manifest/v1/BE-${eventId}`;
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
 * "TR-100"  → "Tribune 100"
 * "TR-L4"   → "Tribune L4"
 * "BA-201"  → "Balcon 201"
 * "P-"      → null (Parterre'nin alt-section'ı yok, skip)
 *
 * @param {string} sectionName - Fallback API'deki section name (örn: "TR-100")
 * @param {Map<string, string>} levelNameMap - Level code → display name map
 * @returns {{ code: string, name: string } | null}
 */
function parseFallbackSection(sectionName, levelNameMap) {
  if (!sectionName || typeof sectionName !== "string") return null;

  const dashIdx = sectionName.indexOf("-");
  if (dashIdx < 0) return null;

  const levelCode = sectionName.substring(0, dashIdx);
  const suffix = sectionName.substring(dashIdx + 1);

  // Suffix boşsa atla (örn: "P-")
  if (!suffix) return null;

  const levelName = levelNameMap.get(levelCode) || levelCode;

  return {
    code: sectionName,               // "TR-100", "BA-201"
    name: `${levelName} ${suffix}`,  // "Tribune 100", "Balcon 201"
    _parentLevel: levelCode,         // Sorting için hangi level'ın altında
  };
}

/**
 * Fetches the manifest for a Ticketmaster BE event and extracts
 * section code + name pairs.
 *
 * Primary manifest sadece ana level'ları verdiğinde (BA, TR, P gibi),
 * fallback API'den detaylı alt-section'ları çekerek zenginleştirir.
 * Alt-section'lar parent level'ın hemen altına eklenir.
 *
 * @param {object} opts
 * @param {string} opts.eventId - Numeric event ID
 * @param {string} [opts.domain="be"] - TLD for the TM domain
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string}>, error?: string}>}
 */
export async function fetchBEManifestSections({ eventId, domain = "be" }) {
  const url = `https://availability.ticketmaster.${domain}/api/v2/TM_BE/manifest/${eventId}`;

  try {
    // Bot koruması (403) / geçici hatalarda bir kez daha dener
    const res = await getWithRetry(url, headersBE);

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

    // Level code → display name mapping (örn: "TR" → "Tribune")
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

        // Her level altındaki alt-section'ları grupla
        // Primary sections'taki kodlarla çakışmayanları ekle
        const primaryCodes = new Set(rawItems.map((s) => s.code?.toUpperCase()));
        subSections = parsed.filter(
          (s) => !primaryCodes.has(s.code.toUpperCase()),
        );
      }
    }

    // Primary items + sub-sections birleştir
    const allItems = rawItems
      .filter((s) => s.code && s.name)
      .map((s) => ({ code: s.code, name: s.name }));

    // Sub-section'ları parent level'ın hemen sonrasına ekle
    const enrichedSections = [];
    for (const item of allItems) {
      enrichedSections.push(item);

      // Bu item bir level ise, altındaki sub-section'ları ekle
      if (levelCodes.has(item.code)) {
        const children = subSections
          .filter((s) => s._parentLevel === item.code)
          .map(({ _parentLevel, ...rest }) => rest) // _parentLevel'i temizle
          .sort((a, b) => a.code.localeCompare(b.code));
        enrichedSections.push(...children);
      }
    }

    // Sort: sortManifestSections parent/child sırasını koruması için
    // level'lar priority sistemiyle sıralanır, ama sub-section'lar
    // parent'larının hemen altında kalmalı.
    // Bu yüzden sortManifestSections kullanıyoruz — level'lar ve sections
    // priority'ye göre sıralanır, sub-section'lar da aynı isim prefix
    // gruplama mantığıyla doğru yere düşer.
    const sorted = sortManifestSections(annotateLevelEnriched(enrichedSections, levels));

    return { success: true, sections: sorted };
  } catch (err) {
    // Birincil manifest erişilemedi → cookie'siz pubapi fallback ile devam et
    const fallbackOnly = await fallbackOnlyResult("BE", eventId, "be-manifest", err, sortManifestSections);
    if (fallbackOnly) return fallbackOnly;

    const normalized = normalizeError(err);
    return {
      success: false,
      error: `${normalized.category}: ${normalized.message}`,
    };
  }
}
