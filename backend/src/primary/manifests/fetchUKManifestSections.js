import axios from "axios";
import { normalizeError } from "../utils/normalizeError.js";
import { sortManifestSections } from "../../shared/classifyManifestSection.js";
import { getDisplayName } from "../utils/ukSectionMapper.js";
import { getTmCookie } from "../utils/tmCookieStore.js";

const headersUK = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.ticketmaster.co.uk/",
  Origin: "https://www.ticketmaster.co.uk",
  get Cookie() {
    return getTmCookie("UK");
  },
};

/**
 * Ticketmaster UK etkinliği için manifest'i çeker ve
 * section code/name çiftlerini çıkarır.
 *
 * UK manifest endpoint: https://pubapi.ticketmaster.co.uk/sdk/static/manifest/v1/{eventId}
 * Yanıt yapısı: { manifestSections: [{ numSeats, name }, ...] }
 *
 * UK manifest sadece `name` sağlar (ayrı `code` yok).
 * code: orijinal kısa kod olarak korunur (Örn: "GA")
 * name: ukSectionMapper alias haritasından kullanıcı dostu isim (Örn: "General Admission")
 *
 * Section'lar paylaşılan semantik sınıflandırma helper'ı ile sıralanır.
 *
 * @param {object} opts
 * @param {string} opts.eventId - Alfanümerik event ID
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string}>, error?: string}>}
 */
export async function fetchUKManifestSections({ eventId }) {
  const url = `https://pubapi.ticketmaster.co.uk/sdk/static/manifest/v1/${eventId}`;

  try {
    const res = await axios.get(url, {
      headers: headersUK,
      timeout: 10000,
    });

    const data = res.data;

    if (
      !data ||
      typeof data !== "object" ||
      !Array.isArray(data.manifestSections)
    ) {
      return {
        success: false,
        error: "UK manifest yanıtında beklenen manifestSections dizisi bulunamadı",
      };
    }

    // code + name çiftlerini çıkar
    // code: orijinal kısa kod, name: alias haritasından display name
    const sections = data.manifestSections
      .filter((s) => s.name)
      .map((s) => ({ code: s.name, name: getDisplayName(s.name) }));

    // Sort using semantic classification helper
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
