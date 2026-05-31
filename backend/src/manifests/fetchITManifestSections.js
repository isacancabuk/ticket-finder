import axios from "axios";
import { normalizeError } from "../utils/normalizeError.js";
import { sortManifestSections } from "../utils/classifyManifestSection.js";

const TM_IT_COOKIE = process.env.TM_IT_COOKIE || "";
const TM_IT_SHOP_COOKIE = process.env.TM_IT_SHOP_COOKIE || "";

const headersIT = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.ticketmaster.it/",
  Origin: "https://www.ticketmaster.it",
  Cookie: TM_IT_COOKIE,
};

const headersITShop = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Referer: "https://shop.ticketmaster.it/",
  Origin: "https://shop.ticketmaster.it",
  Cookie: TM_IT_SHOP_COOKIE,
};

/**
 * Fetches the manifest for a Ticketmaster IT event and extracts
 * section code + name pairs from the map/status zones.
 */
export async function fetchITManifestSections({ eventId }) {
  if (/^\d+$/.test(eventId)) {
    const idProduct = parseInt(eventId, 10);
    const url = "https://shop.ticketmaster.it/mapHandler.json";
    try {
      const res = await axios.post(
        url,
        {
          idProduct: idProduct,
          cdCommand: "LOAD",
          cdApplication: "PARTNER2",
          cdLanguage: "it",
        },
        {
          headers: headersITShop,
          timeout: 15000,
        }
      );

      const data = res.data;
      if (
        !data ||
        data.cdResponseCode !== "OK" ||
        !Array.isArray(data.venueSchemaViewList)
      ) {
        return {
          success: false,
          error: `LOAD response code is not OK: ${data?.cdResponseCode || "EMPTY"}`,
        };
      }

      // Extract unique sections from venueSchemaViewList
      const sections = data.venueSchemaViewList
        .filter((v) => v.cdSection)
        .map((v) => ({
          code: v.cdSection.toUpperCase(),
          name: v.nmVenueSchemaView || v.cdSection,
        }));

      const seenCodes = new Set();
      const uniqueSections = [];
      for (const sec of sections) {
        if (!seenCodes.has(sec.code)) {
          seenCodes.add(sec.code);
          uniqueSections.push(sec);
        }
      }

      const sorted = sortManifestSections(uniqueSections);
      return { success: true, sections: sorted };
    } catch (err) {
      const normalized = normalizeError(err);
      return {
        success: false,
        error: `${normalized.category}: ${normalized.message}`,
      };
    }
  }

  let channel = "ticketmaster";
  let url = `https://www.ticketmaster.it/biglietti-web/event-schedules/${eventId}/map/status/it-IT/${channel}`;
  let res;

  try {
    try {
      res = await axios.get(url, {
        headers: headersIT,
        timeout: 15000,
      });
    } catch (err) {
      if (err.response?.status === 404 && channel === "ticketmaster") {
        console.log(`[fetchITManifestSections] Received 404 with channel "ticketmaster", retrying with channel "default"...`);
        channel = "default";
        url = `https://www.ticketmaster.it/biglietti-web/event-schedules/${eventId}/map/status/it-IT/${channel}`;
        res = await axios.get(url, {
          headers: headersIT,
          timeout: 15000,
        });
      } else {
        throw err;
      }
    }

    const data = res.data;

    if (!data || typeof data !== "object" || !Array.isArray(data.zones)) {
      return {
        success: false,
        error: "Status response missing expected zones array for IT manifest",
      };
    }

    // Extract code + name pairs
    // e.g. zoneName: "B16", internalName: "B16"
    // We map code to zoneName and name to zoneName
    const sections = data.zones
      .filter((z) => z.zoneName)
      .map((z) => ({
        code: z.zoneName.toUpperCase(),
        name: z.zoneName,
      }));

    // Remove duplicates if any
    const seenCodes = new Set();
    const uniqueSections = [];
    for (const sec of sections) {
      if (!seenCodes.has(sec.code)) {
        seenCodes.add(sec.code);
        uniqueSections.push(sec);
      }
    }

    // Sort using semantic classification helper
    const sorted = sortManifestSections(uniqueSections);

    return { success: true, sections: sorted };
  } catch (err) {
    if (err.response?.status === 404) {
      console.log(`[fetchITManifestSections] Received 404 from Ticketmaster IT API for event ${eventId}. Gracefully returning empty sections.`);
      return { success: true, sections: [] };
    }
    const normalized = normalizeError(err);
    return {
      success: false,
      error: `${normalized.category}: ${normalized.message}`,
    };
  }
}
