import { gotScraping } from "got-scraping";
import { normalizeError } from "../utils/normalizeError.js";
import { sortManifestSections } from "../../shared/classifyManifestSection.js";
import { getHUCredentials } from "../utils/huCookieProvider.js";
import { getEventDetails } from "../fetchers/fetch-hu.js";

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

  const doFetch = async (creds, eventDetails) => {
    const res = await gotScraping({
      url,
      headers: {
        "User-Agent": creds.userAgent,
        Accept: "application/json, text/plain, */*",
        Referer: "https://ln.funcode.hu/",
        Cookie: creds.cookieString,
      },
      timeout: { request: 15000 },
      responseType: "json",
    });

    if (res.statusCode !== 200) {
      throw new Error(`Failed to fetch HU availability: HTTP ${res.statusCode}`);
    }

    const data = res.body;
    const priceBands = data?.price_bands || [];

    const sectionMap = new Map();

    // 1. Populate from static seating plan schema (includes sold-out areas/blocks!)
    const schema = eventDetails?.seatingPlanSchema;
    if (schema && Array.isArray(schema.objects)) {
      for (const obj of schema.objects) {
        if ((obj.type === "unallocatedBlock" || obj.type === "area") && obj.label) {
          const cleanLabel = obj.label.replace(/\s+/g, " ").trim();
          if (cleanLabel.length > 0 && !sectionMap.has(cleanLabel)) {
            // Filter out generic notice texts and non-ticketable canvas labels
            if (
              cleanLabel.toLowerCase() === "stage" ||
              cleanLabel.includes("küzdőtér") || 
              cleanLabel.includes("barrier") || 
              cleanLabel.includes("JEGYET") || 
              cleanLabel.includes("SHOW TICKET") ||
              cleanLabel.includes("NEM ELKÜLÖNÍTETT") ||
              cleanLabel.includes("NO DEDICATED")
            ) {
              continue;
            }
            sectionMap.set(cleanLabel, { code: cleanLabel, name: cleanLabel });
          }
        }
      }
    }

    // 2. Merge/Populate from active price bands / areas from the availability API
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
  };

  try {
    let credentials = await getHUCredentials(eventId, false);
    
    // Warm eventCache and load seating plan details
    let eventDetails = null;
    try {
      eventDetails = await getEventDetails(eventId, credentials);
    } catch (err) {
      console.warn(`[fetchHUManifestSections] Failed to fetch event details: ${err.message}`);
    }

    try {
      return await doFetch(credentials, eventDetails);
    } catch (err) {
      const isSessionError =
        err.response?.statusCode === 419 ||
        err.response?.statusCode === 403 ||
        err.response?.statusCode === 401 ||
        err.message.includes("419") ||
        err.message.includes("403");

      if (isSessionError) {
        console.warn(`[fetchHUManifestSections] ⚠️ Session error (status/message: ${err.response?.statusCode || err.message}). Force refreshing cookies...`);
        credentials = await getHUCredentials(eventId, true);
        // Refresh eventDetails after refreshing credentials
        try {
          eventDetails = await getEventDetails(eventId, credentials);
        } catch {}
        return await doFetch(credentials, eventDetails);
      }
      throw err;
    }
  } catch (err) {
    const normalized = normalizeError(err);
    return {
      success: false,
      error: `${normalized.category}: ${normalized.message}`,
    };
  }
}
