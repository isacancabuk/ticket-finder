import { getFansaleBrowserPage } from "../utils/fansaleBrowserProvider.js";
import axios from "axios";
import {
  cacheVenueSections,
  getCachedVenueSections,
} from "../utils/venueSectionCache.js";
import { getFansaleMetadata, setFansaleMetadata } from "../utils/fansaleCache.js";

/**
 * Helper to match and sort sections.
 */
function cleanAndSortSections(sections) {
  return sections
    .filter((s) => s.code && s.name)
    .sort((a, b) => a.name.localeCompare(b.name, "it", { numeric: true }));
}

/**
 * Fetches manifest sections for a Fansale event.
 * 
 * Uses the persistent browser (real Chrome profile) to call the offers API 
 * via same-origin fetch. Also tries the Eventim seatmap API (separate domain,
 * no Akamai protection) if possible.
 *
 * @param {{ eventId: string, eventUrl: string }} params
 * @returns {Promise<{ success: boolean, sections: Array<{ code: string, name: string }>, error?: string }>}
 */
export async function fetchFansaleManifestSections({ eventId, eventUrl }) {
  console.log(`[fetchFansaleManifestSections] 🔍 Resolving sections for event ${eventId}...`);

  try {
    // ── STEP 1: Check venue cache ─────────────────────────────────────────
    const cachedMeta = getFansaleMetadata(eventId);
    if (cachedMeta && cachedMeta.eventLocation) {
      const cached = await getCachedVenueSections(cachedMeta.eventLocation);
      if (cached && cached.sections && cached.sections.length > 0) {
        console.log(`[fetchFansaleManifestSections] 🎯 Found cached sections for venue: "${cachedMeta.eventLocation}"`);
        return { success: true, sections: cached.sections };
      }
    }

    const sections = [];
    const seenCodes = new Set();
    const blockNames = [];

    // ── STEP 2: Try navigating to event page for seatmap config ──────────
    const page = await getFansaleBrowserPage();
    let seatmapConfig = null;
    let metadata = null;

    try {
      console.log(`[fetchFansaleManifestSections] Navigating to event URL: ${eventUrl}`);
      await page.goto(eventUrl, { waitUntil: "networkidle2", timeout: 30000 });
      await new Promise((r) => setTimeout(r, 3000));

      const bodyText = await page.evaluate(() => document.body.innerText || "");
      if (!bodyText.includes("Access Denied")) {
        // Extract GTM metadata from dataLayer
        metadata = await page.evaluate(() => {
          const dl = window.dataLayer || [];
          const meta = dl.find((item) => item.event === "pageMeta" || item.event_venue_name);
          if (meta) {
            const venue = meta.event_venue_name || null;
            const city = meta.event_city_name || null;
            const location = venue && city ? `${venue} - ${city}` : (venue || city || null);
            return { eventName: meta.event_name || null, eventLocation: location, eventDate: meta.event_date || null };
          }
          return null;
        });

        if (metadata) {
          setFansaleMetadata(eventId, metadata);
          console.log(`[fetchFansaleManifestSections] Scraped GTM Metadata:`, metadata);
        }

        // Extract seatmap config
        seatmapConfig = await page.evaluate(() => {
          return window.FS?.svgSeatmap?.additionalSvgSeatmapConfig || null;
        });
      } else {
        console.warn(`[fetchFansaleManifestSections] ⚠️ Event page blocked. Using API-only fallback.`);
      }
    } catch (err) {
      console.warn(`[fetchFansaleManifestSections] Event page navigation failed: ${err.message}`);
    }

    // Check venue cache with new metadata
    if (metadata && metadata.eventLocation) {
      const cached = await getCachedVenueSections(metadata.eventLocation);
      if (cached && cached.sections && cached.sections.length > 0) {
        console.log(`[fetchFansaleManifestSections] 🎯 Found cached sections for venue: "${metadata.eventLocation}"`);
        return { success: true, sections: cached.sections };
      }
    }

    // ── STEP 3: Eventim seatmap API (no Akamai cookies needed) ───────────
    if (seatmapConfig && seatmapConfig.connectorId && seatmapConfig.seatmapEventId) {
      const { connectorId, seatmapEventId } = seatmapConfig;
      const seatmapUrl = `https://public-api.eventim.com/seatmap/api/public/seatmap/fansale-${connectorId}-${seatmapEventId}?generateTiles=false&a_affiliate=FIT&a_systemId=1`;
      console.log(`[fetchFansaleManifestSections] Found seatmap config. Fetching: ${seatmapUrl}`);

      try {
        const res = await axios.get(seatmapUrl, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
            Referer: "https://www.fansale.it/",
            Origin: "https://www.fansale.it",
            Accept: "application/json",
            "x-version": "6.15.0",
          },
          timeout: 12000,
        });

        if (res.data && Array.isArray(res.data.areas)) {
          for (const area of res.data.areas) {
            if (Array.isArray(area.blocks)) {
              for (const block of area.blocks) {
                if (block.name && block.name.trim()) {
                  const upper = block.name.toUpperCase();
                  if (!seenCodes.has(upper)) {
                    seenCodes.add(upper);
                    sections.push({ code: upper, name: block.name });
                    blockNames.push(block.name);
                  }
                }
              }
            }
          }
        }
      } catch (err) {
        console.warn(`[fetchFansaleManifestSections] Eventim seatmap API failed: ${err.message}`);
      }
    }

    // ── STEP 4: Enrich with active offers (always run to supplement seatmap) ─
    console.log(`[fetchFansaleManifestSections] Enriching with offers API data...`);

    // We should already be on the event page from step 2
    try {
      const offersData = await page.evaluate(async (id) => {
        const response = await fetch(`/json/offers/${id}`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.json();
      }, eventId);

      if (offersData && Array.isArray(offersData.offers)) {
        for (const offer of offersData.offers) {
          const groups = offer.ticketBlockRowSeatGroups || [];
          for (const g of groups) {
            const seatInfo = g.seatInfo || g.relatedBlockName;
            if (seatInfo && seatInfo.trim()) {
              const upper = seatInfo.toUpperCase();
              if (!seenCodes.has(upper)) {
                seenCodes.add(upper);
                sections.push({ code: upper, name: seatInfo });
              }
            }
          }
        }
      }
    } catch (err) {
      console.warn(`[fetchFansaleManifestSections] Offers API enrichment failed: ${err.message}`);
    }

    const sorted = cleanAndSortSections(sections);

    // Cache venue sections
    if (metadata && metadata.eventLocation && sorted.length > 0) {
      cacheVenueSections(metadata.eventLocation, sorted, blockNames).catch((err) => {
        console.warn(`[fetchFansaleManifestSections] Venue caching failed: ${err.message}`);
      });
    }

    return { success: true, sections: sorted };
  } catch (err) {
    console.error(`[fetchFansaleManifestSections] ❌ Error: ${err.message}`);
    return { success: false, sections: [], error: `Fansale manifest sections failed: ${err.message}` };
  }
}
