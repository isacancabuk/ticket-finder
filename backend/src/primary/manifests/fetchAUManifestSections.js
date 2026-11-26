import axios from "axios";
import { normalizeError } from "../utils/normalizeError.js";
import { sortManifestSections } from "../../shared/classifyManifestSection.js";
import { getDisplayName } from "../utils/auSectionMapper.js";
import { getTmCookie } from "../utils/tmCookieStore.js";

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";

/**
 * Quickpicks'in ilk sayfasından bölüm → açıklama haritası ("REL1" → "General Admission",
 * "FRNT" → "Stage Front General Admission", "115A" → "Reserved Seating - Grandstand North").
 * Manifest yalnızca kod verdiği için seçicide okunur ad göstermek amacıyla kullanılır.
 *
 * Yalnızca satıştaki bölümler (ilk sayfa, en ucuz 20 kayıt) döner; cookie yoksa / süresi dolduysa
 * (403) ya da istek başarısızsa boş harita döner — seçici kodlarla çalışmaya devam eder.
 *
 * @returns {Promise<Map<string, string>>}
 */
async function fetchQuickpicksDescriptions(eventId) {
  const descriptions = new Map();
  const cookie = getTmCookie("AU");
  if (!cookie) return descriptions;

  try {
    const url = `https://www.ticketmaster.com.au/api/quickpicks/${eventId}/list?sort=price&offset=0&qty=1&defaultToOne=true&primary=true&resale=true`;
    const res = await axios.get(url, {
      headers: {
        "User-Agent": UA,
        Accept: "application/json, text/plain, */*",
        Referer: "https://www.ticketmaster.com.au/",
        Origin: "https://www.ticketmaster.com.au",
        Cookie: cookie,
      },
      timeout: 8000,
    });
    for (const pick of Array.isArray(res.data?.picks) ? res.data.picks : []) {
      const section = String(pick.section || "").toUpperCase().trim();
      const description = String(pick.description || "").trim();
      if (section && description && !descriptions.has(section)) descriptions.set(section, description);
    }
  } catch (err) {
    console.warn(`[au-manifest] Quickpicks adları alınamadı (eventId=${eventId}): ${err.response?.status || err.message}; seçici kodlarla gösterilecek`);
  }
  return descriptions;
}

/**
 * Seçicide gösterilecek ad:
 *   - bilinen ayakta alanlar (FRNTGA, REARGA) → sabit okunur ad
 *   - quickpicks açıklaması varsa: GA bölümde açıklamanın kendisi ("General Admission"),
 *     oturmalı bölümde "115A · Reserved Seating - Grandstand North"
 *   - yoksa kod
 */
function sectionName(code, isFloor, descriptions) {
  const alias = getDisplayName(code);
  if (alias !== code) return alias;
  const description = descriptions.get(String(code).toUpperCase());
  if (!description) return code;
  return isFloor ? description : `${code} · ${description}`;
}

/**
 * Ticketmaster AU (Avustralya) etkinliğinin bölüm listesi.
 *
 * Manifest: https://pubapi.ticketmaster.com/sdk/static/manifest/v1/{eventId} (cookie'siz;
 * pubapi.ticketmaster.com.au diye bir host yok). Yanıt: { manifestSections: [{ name, ga?, numSeats }] }
 * Kodlar quickpicks'teki bölüm adlarıyla aynıdır ("115A", "223", "FRNTGA", "REL1").
 * `ga: true` olanlar (ayakta alan, numarasız tribün, bilet tipi listeli etkinliklerde bilet tipleri)
 * isFloor olarak işaretlenir; fetcher bunlarda yan yana koltuk aramaz (qty=1).
 * Okunur adlar quickpicks açıklamalarından eklenir (yalnızca satıştaki bölümler; bkz. yukarı).
 *
 * @param {object} opts
 * @param {string} opts.eventId - Alfanümerik event ID
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string, isFloor?: boolean}>, error?: string}>}
 */
export async function fetchAUManifestSections({ eventId }) {
  const url = `https://pubapi.ticketmaster.com/sdk/static/manifest/v1/${eventId}`;

  try {
    const [res, descriptions] = await Promise.all([
      axios.get(url, { headers: { "User-Agent": UA, Accept: "application/json" }, timeout: 10000 }),
      fetchQuickpicksDescriptions(eventId),
    ]);
    const data = res.data;

    if (!data || typeof data !== "object" || !Array.isArray(data.manifestSections)) {
      return { success: false, error: "AU manifest yanıtında beklenen manifestSections dizisi bulunamadı" };
    }

    const sections = data.manifestSections
      .filter((s) => s.name)
      .map((s) => ({
        code: s.name,
        name: sectionName(s.name, s.ga === true, descriptions),
        ...(s.ga === true ? { isFloor: true } : {}),
      }));

    return { success: true, sections: sortManifestSections(sections) };
  } catch (err) {
    const normalized = normalizeError(err);
    return { success: false, error: `${normalized.category}: ${normalized.message}` };
  }
}
