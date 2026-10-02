import { sortManifestSections } from "../../shared/classifyManifestSection.js";
import { extractTixstockEventId } from "../fetch/fetchTixstockAvailability.js";

const TIXSTOCK_FEED_BASE = "https://pf.tixstock.com/v1/tickets/feed";

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
  Accept: "application/json",
  Authorization: "Bearer 192e09f27640f0e79b195e871f",
  Origin: "https://my.tixstock.com",
  Referer: "https://my.tixstock.com/",
};

/**
 * Extract section numbers and text labels from a TixStock stadium map SVG
 * @param {string} svgText 
 * @returns {string[]}
 */
function extractSectionsFromSvg(svgText) {
  if (!svgText) return [];
  const textMatches = svgText.match(/<text[^>]*>([\s\S]*?)<\/text>/gi) || [];
  const labels = textMatches
    .map((t) => t.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
    .filter((txt) => txt.length > 0 && txt.length < 40);

  // Exclude stage/generic terms if any
  const excludeList = new Set(["ESCENARIO", "STAGE", "SCENA"]);
  return Array.from(new Set(labels)).filter((l) => !excludeList.has(l.toUpperCase()));
}

/**
 * Fetches event section manifest for TixStock using:
 * 1. Feed API meta categories and sections
 * 2. Stadium SVG vector map (if mapUrl is provided)
 *
 * @param {object} opts
 * @param {string} [opts.eventId] - TixStock event ID (e.g. "01k4d9qgsvedsjssejqtsqvtg6")
 * @param {string} [opts.eventUrl] - TixStock event URL or ID string
 * @param {string} [opts.mapUrl] - Optional Amazon S3 SVG stadium map URL
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string}>, error?: string}>}
 */
export async function fetchTixstockManifestSections({ eventId, eventUrl, mapUrl }) {
  // Extract eventId using robust ULID / URL extractor
  const targetEventId =
    extractTixstockEventId(eventId) ||
    extractTixstockEventId(eventUrl);

  if (!targetEventId) {
    return { success: false, error: "eventId or eventUrl containing eventId is required" };
  }

  const sectionsSet = new Set();
  const rawSectionsList = [];

  // ------------------------------------------------------------------
  // 1. Fetch categories and sections from TixStock Feed API Meta
  // ------------------------------------------------------------------
  try {
    const feedUrl = `${TIXSTOCK_FEED_BASE}?event_id=${targetEventId}&min_quantity=1&per_page=100&page=1&sort_order=asc&order_by=price&lighter_response=true&target_currency=EUR`;

    const res = await fetch(feedUrl, { headers: HEADERS });
    if (res.ok) {
      const feedData = await res.json();
      const metaStats = feedData.meta?.category_section_stats;

      // Add categories from meta.category_section_stats.categories
      if (Array.isArray(metaStats?.categories)) {
        for (const cat of metaStats.categories) {
          const name = (cat.name || cat.category_name || "").trim();
          if (name && !sectionsSet.has(name.toUpperCase())) {
            sectionsSet.add(name.toUpperCase());
            rawSectionsList.push({ code: name, name, category: name, isCategory: true });
          }
        }
      }

      // Add sections from meta.category_section_stats.sections
      if (Array.isArray(metaStats?.sections)) {
        for (const sec of metaStats.sections) {
          const name = (sec.name || "").trim();
          const category = (sec.category_name || "").trim() || null;
          if (name && !sectionsSet.has(name.toUpperCase())) {
            sectionsSet.add(name.toUpperCase());
            // SVG blocks below carry no category; the wizard matches them by block number
            rawSectionsList.push({ code: name, name, category });
          }
        }
      }
    }
  } catch (err) {
    console.warn("[tixstock-manifest] Feed API meta fetch failed:", err.message);
  }

  // ------------------------------------------------------------------
  // 2. Fetch sections from Stadium SVG Map if mapUrl is provided
  // ------------------------------------------------------------------
  if (mapUrl) {
    try {
      const svgRes = await fetch(mapUrl);
      if (svgRes.ok) {
        const svgText = await svgRes.text();
        const svgSections = extractSectionsFromSvg(svgText);

        for (const secName of svgSections) {
          const codeUpper = secName.toUpperCase();
          if (!sectionsSet.has(codeUpper)) {
            sectionsSet.add(codeUpper);
            rawSectionsList.push({ code: secName, name: secName });
          }
        }
      }
    } catch (err) {
      console.warn("[tixstock-manifest] SVG map fetch failed:", err.message);
    }
  }

  if (rawSectionsList.length === 0) {
    return {
      success: false,
      error: "No sections found for this TixStock event",
    };
  }

  // Sort and classify sections
  const sortedSections = sortManifestSections(rawSectionsList);

  return {
    success: true,
    eventId: targetEventId,
    sections: sortedSections,
  };
}
