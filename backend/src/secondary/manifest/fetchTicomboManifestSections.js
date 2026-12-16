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

const REQUEST_TIMEOUT_MS = 8000;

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

  let lastError = null;

  for (const url of filterUrls) {
    try {
      const headers = getTicomboHeaders({ Referer: eventUrl });
      const res = await fetch(url, { method: "GET", headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      updateTicomboCookiesFromResponse(res);

      if (res.ok) {
        const data = await res.json();
        const parsed = buildSectionsFromTicomboFilters(data);
        if (parsed.sections && parsed.sections.length > 0) {
          return parsed;
        }
      } else {
        lastError = `HTTP ${res.status}`;
        if (res.status === 401 || res.status === 403) reloadTicomboCookiesFromDisk();
      }
    } catch (err) {
      // Continue to next fallback strategy
      lastError = err.message;
    }
  }

  // 2. Fallback: Parse sections directly from listings API
  try {
    const listUrl = `${TICOMBO_BASE}/prod/discovery/events/${eventId}/listings?limit=50&include=$total&populate=rel.user:seller%7Creservations:amount,expiresAt,price&sort=lowestprice&hideUnavailableListings=false&allInPricing=true&platform=tc_de`;
    const headers = getTicomboHeaders({ Referer: eventUrl });
    const res = await fetch(listUrl, { method: "GET", headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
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
    lastError = `HTTP ${res.status}`;
  } catch (err) {
    lastError = err.message;
  }

  // Listings API de cevap vermediyse bu "bölüm yok" değil, hata demektir
  console.warn(`[ticombo-manifest] ${eventId}: bölümler alınamadı (${lastError})`);
  return { success: false, error: `Ticombo bölümleri alınamadı (${lastError})` };
}

/**
 * Section registry: code → { name, category, isCategory }.
 * `category` / `isCategory` are extra hints for the listing-pricing wizard;
 * the Secondary SectionPicker only uses code + name.
 */
function createSectionRegistry() {
  const map = new Map();
  return {
    addCategory(catName) {
      if (catName && !map.has(catName)) map.set(catName, { name: catName, category: catName, isCategory: true });
    },
    addSection(secName, catName, { overwrite = true } = {}) {
      if (!secName) return;
      if (catName && secName.toLowerCase() === catName.toLowerCase()) {
        this.addCategory(catName);
        return;
      }
      if (!overwrite && map.has(secName)) return;
      const name = catName ? `${catName} › Section ${secName}` : secName;
      map.set(secName, { name, category: catName || null });
    },
    toSortedList() {
      const rawList = Array.from(map.entries()).map(([code, v]) => ({ code, ...v }));
      return sortManifestSections(rawList);
    },
  };
}

/** Parse sections directly from listings array */
function buildSectionsFromListings(listings) {
  const registry = createSectionRegistry();

  for (const item of listings) {
    const ticket = item.ticket || {};
    const secName = cleanDuplicateTokens(ticket.section);
    const catName = cleanDuplicateTokens(ticket.category);

    if (secName) registry.addSection(secName, catName);
    else registry.addCategory(catName);

    if (Array.isArray(ticket.seating)) {
      for (const st of ticket.seating) {
        const sSec = cleanDuplicateTokens(st.section);
        const sCat = cleanDuplicateTokens(st.category);
        if (sSec) registry.addSection(sSec, sCat);
        else registry.addCategory(sCat);
      }
    }
  }

  return registry.toSortedList();
}

/** Parse JSON payload and format sections/categories */
function buildSectionsFromTicomboFilters(data) {
  const payload = data.payload || {};
  const categories = payload.categories || [];
  const sections = payload.sections || [];
  const stats = payload.categorySectionStats || [];

  const registry = createSectionRegistry();

  // 1. Process Category-Section Stats (Hierarchical)
  stats.forEach((catStat) => {
    const catName = cleanDuplicateTokens(catStat.category);
    registry.addCategory(catName);
    (catStat.sections || []).forEach((secObj) => {
      registry.addSection(cleanDuplicateTokens(secObj.section), catName);
    });
  });

  // 2. Process Root Sections (don't override stats entries)
  sections.forEach((sec) => {
    const rawName = cleanDuplicateTokens(sec.name);
    const catName = cleanDuplicateTokens(sec.sectionCategories?.[0]?.name);
    registry.addSection(rawName, catName, { overwrite: false });
  });

  // 3. Process Root Categories (fallback & additions)
  categories.forEach((cat) => registry.addCategory(cleanDuplicateTokens(cat.name)));

  return {
    success: true,
    sections: registry.toSortedList(),
  };
}
