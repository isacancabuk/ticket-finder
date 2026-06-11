import { connect } from "puppeteer-real-browser";
import axios from "axios";
import {
  cacheVenueSections,
  getCachedVenueSections,
} from "../utils/venueSectionCache.js";
import { setFansaleMetadata } from "../utils/fansaleCache.js";

/**
 * Helper to match and sort sections.
 */
function cleanAndSortSections(sections) {
  return sections
    .filter((s) => s.code && s.name)
    .sort((a, b) => a.name.localeCompare(b.name, "it", { numeric: true }));
}

/**
 * Scrapes metadata (GTM dataLayer) from the DOM.
 */
function scrapeMetadataFromDOM() {
  const dl = window.dataLayer || [];
  // GTM datalayer event 'pageMeta' contains the fields
  const meta = dl.find((item) => item.event === "pageMeta" || item.event_venue_name);
  if (meta) {
    const venue = meta.event_venue_name || null;
    const city = meta.event_city_name || null;
    const location = venue && city ? `${venue} - ${city}` : (venue || city || null);
    
    return {
      eventName: meta.event_name || null,
      eventLocation: location,
      eventDate: meta.event_date || null,
    };
  }
  return null;
}

/**
 * Fetches manifest sections for a Fansale event.
 *
 * @param {{ eventId: string, eventUrl: string }} params
 * @returns {Promise<{ success: boolean, sections: Array<{ code: string, name: string }>, error?: string }>}
 */
export async function fetchFansaleManifestSections({ eventId, eventUrl }) {
  console.log(`[fetchFansaleManifestSections] 🔍 Resolving sections for event ${eventId}...`);
  
  let browser = null;
  let page = null;

  try {
    // ── STEP 1: Launch Browser & Scrape Page Metadata ─────────────────────
    console.log(`[fetchFansaleManifestSections] Launching browser to load event page: ${eventUrl}`);
    const connectResult = await connect({
      headless: false, // turnstile bypass stability
      turnstile: true,
    });
    browser = connectResult.browser;
    page = connectResult.page;

    // Set FANSALE_COOKIE if available
    const cookieString = process.env.FANSALE_COOKIE || "";
    if (cookieString) {
      const parsedCookies = cookieString.split(';').map(pair => {
        const parts = pair.trim().split('=');
        const name = parts[0];
        const value = parts.slice(1).join('=');
        if (!name) return null;
        return {
          name,
          value,
          domain: ".fansale.it",
          path: '/'
        };
      }).filter(Boolean);
      await page.setCookie(...parsedCookies);
    }

    console.log("[fetchFansaleManifestSections] Navigating to homepage to establish session...");
    await page.goto("https://www.fansale.it/", { waitUntil: "networkidle2", timeout: 30000 });
    await new Promise((r) => setTimeout(r, 2000));

    console.log(`[fetchFansaleManifestSections] Navigating to event page: ${eventUrl}`);
    await page.goto(eventUrl, { waitUntil: "networkidle2", timeout: 30000 });
    await new Promise((r) => setTimeout(r, 2500)); // wait for GTM & seatmap to load

    // Extract GTM metadata from dataLayer
    const metadata = await page.evaluate(scrapeMetadataFromDOM);
    console.log(`[fetchFansaleManifestSections] Scraped GTM Metadata:`, metadata);

    if (metadata && metadata.eventLocation) {
      // Put in metadata cache for fetchEventMetadata to consume
      setFansaleMetadata(eventId, metadata);

      // Check if we already have venue sections cached for this location
      const cached = await getCachedVenueSections(metadata.eventLocation);
      if (cached && cached.sections && cached.sections.length > 0) {
        console.log(`[fetchFansaleManifestSections] 🎯 Found cached sections for venue: "${metadata.eventLocation}"`);
        await browser.close();
        return { success: true, sections: cached.sections };
      }
    }

    // ── STEP 2: Check for Seatmap Configurations ──────────────────────────
    const seatmapConfig = await page.evaluate(() => {
      return window.FS?.svgSeatmap?.additionalSvgSeatmapConfig || null;
    });

    const sections = [];
    const seenCodes = new Set();
    const blockNames = [];

    if (seatmapConfig && seatmapConfig.connectorId && seatmapConfig.seatmapEventId) {
      const { connectorId, seatmapEventId } = seatmapConfig;
      const seatmapUrl = `https://public-api.eventim.com/seatmap/api/public/seatmap/fansale-${connectorId}-${seatmapEventId}?generateTiles=false&a_affiliate=FIT&a_systemId=1`;
      console.log(`[fetchFansaleManifestSections] Found seatmap config. Fetching: ${seatmapUrl}`);

      try {
        const res = await axios.get(seatmapUrl, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            "Referer": "https://www.fansale.it/",
            "Origin": "https://www.fansale.it",
            "Accept": "application/json",
            "x-version": "6.15.0"
          },
          timeout: 12000
        });

        const data = res.data;
        if (data && Array.isArray(data.areas)) {
          for (const area of data.areas) {
            if (Array.isArray(area.blocks)) {
              for (const block of area.blocks) {
                if (block.name && block.name.trim()) {
                  const upper = block.name.toUpperCase();
                  if (!seenCodes.has(upper)) {
                    seenCodes.add(upper);
                    sections.push({
                      code: upper,
                      name: block.name,
                    });
                    blockNames.push(block.name);
                  }
                }
              }
            }
          }
        }
      } catch (err) {
        console.warn(`[fetchFansaleManifestSections] Eventim seatmap API failed: ${err.message}. Falling back to offers...`);
      }
    }

    // ── STEP 3: Fallback to active offers ─────────────────────────────────
    if (sections.length === 0) {
      console.log(`[fetchFansaleManifestSections] No seatmap sections found. Falling back to active offers list...`);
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
                  sections.push({
                    code: upper,
                    name: seatInfo,
                  });
                }
              }
            }
          }
        }
      } catch (err) {
        console.warn(`[fetchFansaleManifestSections] Failed to fetch active offers fallback: ${err.message}`);
      }
    }

    // Close the browser page context safely
    await browser.close();

    const sorted = cleanAndSortSections(sections);

    // Cache venue sections for next time if location was identified
    if (metadata && metadata.eventLocation && sorted.length > 0) {
      cacheVenueSections(metadata.eventLocation, sorted, blockNames).catch((err) => {
        console.warn(`[fetchFansaleManifestSections] Venue caching failed: ${err.message}`);
      });
    }

    return { success: true, sections: sorted };
  } catch (err) {
    console.error(`[fetchFansaleManifestSections] ❌ Error fetching manifest sections: ${err.message}`);
    if (browser) {
      try { await browser.close(); } catch {}
    }
    return {
      success: false,
      sections: [],
      error: `Fansale manifest sections failed: ${err.message}`,
    };
  }
}
