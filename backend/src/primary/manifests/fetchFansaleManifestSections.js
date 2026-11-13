import { fansaleSnapshot } from "../utils/fansaleService.js";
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

    // ── STEP 2: Etkinlik sayfası bilgisi (Fansale tarayıcısının sahibinden) ──
    let seatmapConfig = null;
    let metadata = null;
    let offers = null;

    try {
      const snapshot = await fansaleSnapshot(eventId, eventUrl);
      if (snapshot.blocked) {
        console.warn(`[fetchFansaleManifestSections] ⚠️ Fansale erişimi engelli: ${snapshot.message || ""}`);
        return { success: false, sections: [], error: `Fansale şu an erişimi engelliyor. ${snapshot.message || ""}`.trim() };
      }
      metadata = snapshot.metadata || null;
      seatmapConfig = snapshot.seatmapConfig || null;
      offers = Array.isArray(snapshot.offers) ? snapshot.offers : null;
      if (metadata) {
        setFansaleMetadata(eventId, metadata);
        console.log(`[fetchFansaleManifestSections] Scraped GTM Metadata:`, metadata);
      }
    } catch (err) {
      console.warn(`[fetchFansaleManifestSections] Event snapshot failed: ${err.message}`);
      if (/FANSALE_HARVESTER_DOWN/.test(err.message)) {
        return { success: false, sections: [], error: err.message };
      }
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

    for (const offer of offers || []) {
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
