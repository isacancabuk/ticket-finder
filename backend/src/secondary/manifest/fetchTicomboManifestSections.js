import { sortManifestSections } from "../../shared/classifyManifestSection.js";
import {
  getTicomboHeaders,
  updateTicomboCookiesFromResponse,
  reloadTicomboCookiesFromDisk,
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
 * Tries multiple query parameter combinations because Ticombo API rejects certain quantity
 * values with 400 depending on event configuration, and falls back to live listings extraction.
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

  // 1. Try listings/filters API with multi-tier parameter strategy
  const filterUrls = [
    `${TICOMBO_BASE}/prod/discovery/events/${eventId}/listings/filters?allInPricing=true&quantity=1`,
    `${TICOMBO_BASE}/prod/discovery/events/${eventId}/listings/filters?allInPricing=true`,
    `${TICOMBO_BASE}/prod/discovery/events/${eventId}/listings/filters?allInPricing=true&quantity=0`,
  ];

  for (const url of filterUrls) {
    try {
      const headers = getTicomboHeaders({ Referer: eventUrl });
      const res = await fetch(url, { method: "GET", headers });
      updateTicomboCookiesFromResponse(res);

      if (res.ok) {
        const data = await res.json();
        const parsed = buildSectionsFromTicomboFilters(data);
        if (parsed.sections && parsed.sections.length > 0) {
          return parsed;
        }
      } else if (res.status === 401 || res.status === 403) {
        reloadTicomboCookiesFromDisk();
      }
    } catch {
      // Continue to next fallback strategy
    }
  }

  // 2. Fallback: Parse sections directly from listings API
  try {
    const listUrl = `${TICOMBO_BASE}/prod/discovery/events/${eventId}/listings?limit=50&include=$total&populate=rel.user:seller%7Creservations:amount,expiresAt,price&sort=lowestprice&hideUnavailableListings=false&allInPricing=true&platform=tc_de`;
    const headers = getTicomboHeaders({ Referer: eventUrl });
    const res = await fetch(listUrl, { method: "GET", headers });
    updateTicomboCookiesFromResponse(res);

    if (res.ok) {
      const data = await res.json();
      const listings = data.payload || [];
      const sections = buildSectionsFromListings(listings);
      return {
        success: true,
        sections,
      };
    }
  } catch {
    //
  }

  // Return empty section list rather than crashing with 400
  return {
    success: true,
    sections: [],
  };
}

/** Parse sections directly from listings array */
function buildSectionsFromListings(listings) {
  const sectionMap = new Map();

  for (const item of listings) {
    const ticket = item.ticket || {};
    const secName = cleanDuplicateTokens(ticket.section);
    const catName = cleanDuplicateTokens(ticket.category);

    if (secName && catName && secName.toLowerCase() !== catName.toLowerCase()) {
      sectionMap.set(secName, `${catName} › Section ${secName}`);
    } else if (secName) {
      sectionMap.set(secName, secName);
    } else if (catName) {
      sectionMap.set(catName, catName);
    }

    if (Array.isArray(ticket.seating)) {
      for (const s of ticket.seating) {
        const sSec = cleanDuplicateTokens(s.section);
        const sCat = cleanDuplicateTokens(s.category);
        if (sSec && sCat && sSec.toLowerCase() !== sCat.toLowerCase()) {
          sectionMap.set(sSec, `${sCat} › Section ${sSec}`);
        } else if (sSec) {
          sectionMap.set(sSec, sSec);
        } else if (sCat) {
          sectionMap.set(sCat, sCat);
        }
      }
    }
  }

  const rawList = Array.from(sectionMap.entries()).map(([code, name]) => ({
    code,
    name,
  }));

  return sortManifestSections(rawList);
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
