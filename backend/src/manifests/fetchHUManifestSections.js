import { gotScraping } from "got-scraping";
import { normalizeError } from "../utils/normalizeError.js";
import { sortManifestSections } from "../utils/classifyManifestSection.js";

/**
 * Fetches the seating plan availability for a funcode.hu event
 * and extracts both category (price band) names and section (area) names.
 *
 * @param {object} opts
 * @param {string} opts.eventId - Numeric event ID
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string}>, error?: string}>}
 */
export async function fetchHUManifestSections({ eventId }) {
  const url = `https://ln.funcode.hu/events/${eventId}/seating-plan/availability?force_refresh=0`;
  const hungaryCookie = process.env.HUNGARY_COOKIE || "";

  try {
    const res = await gotScraping({
      url,
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36",
        Accept: "application/json, text/plain, */*",
        Referer: "https://ln.funcode.hu/",
        Cookie: hungaryCookie,
      },
      timeout: { request: 15000 },
      responseType: "json",
    });

    if (res.statusCode !== 200) {
      return {
        success: false,
        error: `Failed to fetch HU availability: HTTP ${res.statusCode}`,
      };
    }

    const data = res.body;
    const priceBands = data?.price_bands || [];

    const sectionMap = new Map();

    for (const pb of priceBands) {
      if (pb.name) {
        const categoryCode = pb.name.trim();
        const categoryName = `${categoryCode} (Category)`;
        if (!sectionMap.has(categoryCode)) {
          sectionMap.set(categoryCode, { code: categoryCode, name: categoryName });
        }
      }

      const areas = pb.areas || [];
      for (const area of areas) {
        if (area.name) {
          const areaCode = area.name.trim();
          if (!sectionMap.has(areaCode)) {
            sectionMap.set(areaCode, { code: areaCode, name: areaCode });
          }
        }
      }
    }

    const sections = Array.from(sectionMap.values());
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
