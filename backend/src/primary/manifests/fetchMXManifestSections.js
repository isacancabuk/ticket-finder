import axios from "axios";
import { normalizeError } from "../utils/normalizeError.js";
import { sortManifestSections } from "../../shared/classifyManifestSection.js";
import { getDisplayName } from "../utils/mxSectionMapper.js";
import { getTmCookie } from "../utils/tmCookieStore.js";

const headersMX = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.ticketmaster.com.mx/",
  Origin: "https://www.ticketmaster.com.mx",
  get Cookie() {
    return getTmCookie("MX");
  },
};

/**
 * Ticketmaster MX etkinliği için manifest'i çeker ve
 * section code/name çiftlerini çıkarır.
 *
 * MX manifest endpoint: https://pubapi.ticketmaster.com.mx/sdk/static/manifest/v1/{eventId}
 * Yanıt yapısı: { manifestSections: [{ numSeats, name, ga?: boolean }, ...] }
 *
 * MX manifest sadece `name` sağlar (ayrı `code` yok).
 * code: orijinal kısa kod olarak korunur (Örn: "CANGRA")
 * name: mxSectionMapper alias haritasından kullanıcı dostu isim (Örn: "Cancha General")
 * isFloor: manifest'ten gelen `ga` bayrağı (true = standing/floor alan)
 *
 * Section'lar paylaşılan semantik sınıflandırma helper'ı ile sıralanır.
 *
 * @param {object} opts
 * @param {string} opts.eventId - Alfanümerik event ID
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string, isFloor?: boolean}>, error?: string}>}
 */
export async function fetchMXManifestSections({ eventId }) {
  const url = `https://pubapi.ticketmaster.com.mx/sdk/static/manifest/v1/${eventId}`;

  try {
    const res = await axios.get(url, { headers: headersMX, timeout: 10000 });
    const data = res.data;

    if (
      !data ||
      typeof data !== "object" ||
      !Array.isArray(data.manifestSections)
    ) {
      return {
        success: false,
        error: "MX manifest yanıtında beklenen manifestSections dizisi bulunamadı",
      };
    }

    // code + name çiftlerini çıkar
    // code: orijinal kısa kod, name: alias haritasından display name
    // isFloor: manifest'ten ga bayrağı
    const sections = data.manifestSections
      .filter((s) => s.name)
      .map((s) => ({
        code: s.name,
        name: getDisplayName(s.name),
        ...(s.ga === true ? { isFloor: true } : {}),
      }));

    const sorted = sortManifestSections(sections);
    return { success: true, sections: sorted };
  } catch (err) {
    const normalized = normalizeError(err);
    return {
      success: false,
      error: `${normalized.category}: ${normalized.message}`,
    };
  }
}
