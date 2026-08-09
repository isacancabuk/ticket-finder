import { sortManifestSections } from "../../shared/classifyManifestSection.js";
import {
  getTicomboHeaders,
  updateTicomboCookiesFromResponse,
  TICOMBO_BASE,
} from "../shared/ticomboCookieStore.js";

/**
 * Extract Ticombo UUID event ID from event URL or ID string.
 * e.g. "https://www.ticombo.com/.../e87949fb-1a7f-43a0-a74b-4279500e7f1e?quantity=0" → "e87949fb-1a7f-43a0-a74b-4279500e7f1e"
 */
export function extractTicomboEventId(eventUrl) {
  if (!eventUrl) return null;
  const uuidMatch = String(eventUrl).match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i);
  if (uuidMatch) {
    return uuidMatch[1];
  }
  const cleanUrl = String(eventUrl).split("?")[0].replace(/\/$/, "");
  const segments = cleanUrl.split("/");
  const last = segments[segments.length - 1];
  return last || null;
}

/** Clean duplicate adjacent word or phrase tokens e.g. "Floor Standing Floor Standing" → "Floor Standing" */
function cleanDuplicateTokens(str) {
  if (!str) return "";
  let cleaned = str.trim();
  // Regex to remove duplicate phrases e.g. "Lower Tier Lower Tier" -> "Lower Tier"
  let prev = "";
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned.replace(/\b([a-zA-Z0-9\s]+?)\s+\1\b/gi, "$1");
  }
  return cleaned.trim();
}

/**
 * Fetches Ticombo listings/filters API for an eventId and extracts manifest sections & categories.
 *
 * Source: `/prod/discovery/events/{eventId}/listings/filters?allInPricing=true&quantity=0`
 *
 * @param {object} opts
 * @param {string} opts.eventUrl — Full Ticombo event URL or event ID UUID
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string}>, error?: string}>}
 */
export async function fetchTicomboManifestSections({ eventUrl }) {
  if (!eventUrl) {
    return { success: false, error: "eventUrl is required" };
  }

  const eventId = extractTicomboEventId(eventUrl);
  if (!eventId) {
    return { success: false, error: "Could not extract eventId from URL" };
  }

  const filterUrl = `${TICOMBO_BASE}/prod/discovery/events/${eventId}/listings/filters?allInPricing=true&quantity=0`;

  try {
    const headers = getTicomboHeaders({ Referer: eventUrl });
    const res = await fetch(filterUrl, { method: "GET", headers });
    updateTicomboCookiesFromResponse(res);

    if (!res.ok) {
      return {
        success: false,
        error: `Ticombo manifest API returned ${res.status}`,
      };
    }

    const data = await res.json();
    return buildSectionsFromTicomboFilters(data);
  } catch (err) {
    return {
      success: false,
      error: `Ticombo manifest error: ${err.message}`,
    };
  }
}

/** Parse JSON payload and format sections/categories */
function buildSectionsFromTicomboFilters(data) {
  const payload = data.payload || {};
  const categories = payload.categories || [];
  const sections = payload.sections || [];
  const stats = payload.categorySectionStats || [];

  const sectionMap = new Map(); // code -> name

  // 1. Process Category-Section Stats (Hierarchical)
  stats.forEach((catStat) => {
    const catName = cleanDuplicateTokens(catStat.category);
    if (catName && !sectionMap.has(catName)) {
      sectionMap.set(catName, catName);
    }

    (catStat.sections || []).forEach((secObj) => {
      const secName = cleanDuplicateTokens(secObj.section);
      if (secName) {
        // Avoid duplicate category name as section
        if (secName.toLowerCase() !== catName.toLowerCase()) {
          const displayName = catName ? `${catName} › Section ${secName}` : secName;
          sectionMap.set(secName, displayName);
        }
      }
    });
  });

  // 2. Process Root Sections
  sections.forEach((sec) => {
    const rawName = cleanDuplicateTokens(sec.name);
    const catObj = sec.sectionCategories?.[0];
    const catName = cleanDuplicateTokens(catObj?.name);

    if (rawName) {
      if (catName && rawName.toLowerCase() !== catName.toLowerCase()) {
        const displayName = `${catName} › Section ${rawName}`;
        if (!sectionMap.has(rawName)) {
          sectionMap.set(rawName, displayName);
        }
      } else if (!sectionMap.has(rawName)) {
        sectionMap.set(rawName, rawName);
      }
    }
  });

  // 3. Process Root Categories (fallback & additions)
  categories.forEach((cat) => {
    const catName = cleanDuplicateTokens(cat.name);
    if (catName && !sectionMap.has(catName)) {
      sectionMap.set(catName, catName);
    }
  });

  // Build section objects list
  const rawList = Array.from(sectionMap.entries()).map(([code, name]) => ({
    code,
    name,
  }));

  // Sort sections with classifyManifestSection utility
  const sorted = sortManifestSections(rawList);

  return {
    success: true,
    sections: sorted,
  };
}
