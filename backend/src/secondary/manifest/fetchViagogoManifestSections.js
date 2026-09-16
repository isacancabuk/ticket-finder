import { sortManifestSections } from "../../shared/classifyManifestSection.js";
import {
  getViagogoHeaders,
  updateViagogoCookiesFromResponse,
} from "../shared/viagogoCookieStore.js";

/**
 * Fetch the Viagogo event page HTML and extract section names
 * from <script id="index-data"> JSON (grid.venueMapData.venueConfiguration).
 *
 * @param {object} params
 * @param {string} params.eventUrl - Full Viagogo event URL
 * @returns {Promise<{success: boolean, sections: Array<{name: string, category: string|null}>, error: string|null}>}
 */
function extractEventId(eventUrl) {
  if (!eventUrl) return null;
  const m = eventUrl.match(/E-(\d+)/i) || eventUrl.match(/\/event\/(\d+)/i);
  return m ? m[1] : null;
}

export async function fetchViagogoManifestSections({ eventUrl }) {
  if (!eventUrl) {
    return { success: false, sections: [], error: "eventUrl is required" };
  }

  try {
    const eventId = extractEventId(eventUrl);
    const targetUrl = eventId ? `https://www.stubhub.com/event/${eventId}` : eventUrl;
    const url = new URL(targetUrl);
    // Ensure we request quantity=1 just to load the initial page data
    if (!url.searchParams.has("quantity")) {
      url.searchParams.set("quantity", "1");
    }

    const res = await fetch(url.toString(), {
      headers: getViagogoHeaders({ Referer: url.toString() }),
      redirect: "follow",
    });

    updateViagogoCookiesFromResponse(res);

    if (!res.ok) {
      return {
        success: false,
        error: `Viagogo returned ${res.status}`,
      };
    }

    const html = await res.text();

    // Extract <script id="index-data" type="application/json"> content
    const scriptMatch = html.match(
      /<script\s+id=["']index-data["'][^>]*>([\s\S]*?)<\/script>/i
    );

    if (!scriptMatch || !scriptMatch[1]) {
      return {
        success: false,
        error:
          "Could not find index-data script in Viagogo HTML. Cookies may be expired.",
      };
    }

    let indexData;
    try {
      indexData = JSON.parse(scriptMatch[1]);
    } catch {
      return {
        success: false,
        error: "Failed to parse index-data JSON from Viagogo HTML",
      };
    }

    // venueConfiguration is nested at grid.venueMapData.venueConfiguration
    const venueConfig =
      indexData?.grid?.venueMapData?.venueConfiguration ||
      indexData?.venueMapData?.venueConfiguration ||
      indexData?.venueMapConfiguration ||
      indexData?.venueConfiguration ||
      null;

    const seen = new Set();
    const sections = [];

    const addSection = (rawName) => {
      if (!rawName || typeof rawName !== "string") return;
      const name = rawName.trim();
      if (!name) return;
      const key = name.toUpperCase();
      if (seen.has(key)) return;
      seen.add(key);
      sections.push({ code: name, name });
    };

    // 1. Extract ALL venue sections from stadium map (geoJsonUrl)
    // GeoJSON contains complete stadium geometry including sold-out / unavailable sections.
    if (indexData?.geoJsonUrl) {
      try {
        const geoRes = await fetch(indexData.geoJsonUrl, {
          signal: AbortSignal.timeout(5000),
        });
        if (geoRes.ok) {
          const geoJson = await geoRes.json();
          const secFeatures = geoJson.sources?.section_text?.features || [];
          for (const f of secFeatures) {
            addSection(f.properties?.text);
          }
          const zoneFeatures = geoJson.sources?.zone_text?.features || [];
          for (const f of zoneFeatures) {
            addSection(f.properties?.text);
          }
        }
      } catch (err) {
        console.warn(`[viagogo-manifest] GeoJSON map fetch skipped: ${err.message}`);
      }
    }

    // 2. Fallback: Extract from SVG Map (svgMapUrl) if GeoJSON yielded no sections
    if (sections.length === 0 && indexData?.svgMapUrl) {
      try {
        const svgRes = await fetch(indexData.svgMapUrl, {
          signal: AbortSignal.timeout(5000),
        });
        if (svgRes.ok) {
          const svgText = await svgRes.text();
          const textMatches = [...svgText.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/gi)];
          for (const m of textMatches) {
            const cleanText = m[1].replace(/<[^>]+>/g, "").trim();
            addSection(cleanText);
          }
        }
      } catch (err) {
        console.warn(`[viagogo-manifest] SVG map fetch skipped: ${err.message}`);
      }
    }

    // 3. Extract from ticketClasses (categories like Upper Tier, Lower Tier, Floor, etc.)
    const ticketClasses = indexData?.ticketClasses || [];
    if (Array.isArray(ticketClasses)) {
      for (const tc of ticketClasses) {
        addSection(tc.name);
      }
    }

    // 4. Extract from venueConfiguration (stadium map active inventory)
    if (venueConfig && typeof venueConfig === "object") {
      for (const entry of Object.values(venueConfig)) {
        addSection(entry.sectionName);
      }
    }

    // 5. Extract from active listing items in grid
    const items = indexData?.grid?.items || indexData?.items || [];
    if (Array.isArray(items)) {
      for (const item of items) {
        addSection(item.section);
        addSection(item.rawSectionName);
        addSection(item.sectionName);
        addSection(item.ticketClassName);
      }
    }

    // 6. Extract from ticketTypeGroups
    const groups = indexData?.ticketTypeGroups || [];
    if (Array.isArray(groups)) {
      for (const group of groups) {
        addSection(group.name);
        addSection(group.description);
      }
    }

    // 7. Extract from GA section descriptions
    const gaDescs = indexData?.gaSectionDescriptions;
    if (gaDescs && typeof gaDescs === "object") {
      for (const val of Object.values(gaDescs)) {
        if (typeof val === "string") addSection(val);
      }
    }

    // 8. Fallback for General Admission only events
    if (sections.length === 0 && indexData?.isGeneralAdmissionOnly) {
      addSection("General Admission");
      addSection("Standing");
    }

    if (sections.length === 0) {
      return {
        success: false,
        error: "Bölüm bilgisi bulunamadı (Harita veya liste boş)",
      };
    }

    // Sort using semantic classification helper
    const sorted = sortManifestSections(sections);

    console.log(
      `[viagogo-manifest] Found ${sections.length} sections for ${url.pathname}`
    );

    return { success: true, sections: sorted };
  } catch (err) {
    return {
      success: false,
      error: `Fetch error: ${err.message}`,
    };
  }
}
