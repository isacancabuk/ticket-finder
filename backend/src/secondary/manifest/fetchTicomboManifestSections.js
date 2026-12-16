import { classifySectionPriority } from "../../shared/classifyManifestSection.js";
import { buildTicomboSectionCode } from "../shared/ticomboSectionCode.js";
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

/** GET a Ticombo API path; returns parsed JSON, throws on non-2xx / timeout */
async function getTicomboJson(path, eventUrl) {
  const res = await fetch(`${TICOMBO_BASE}/prod/discovery/events/${path}`, {
    headers: getTicomboHeaders(eventUrl ? { Referer: eventUrl } : {}),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  updateTicomboCookiesFromResponse(res);
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) reloadTicomboCookiesFromDisk();
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

/**
 * Categories / sections that currently have listings (listings/filters API).
 * Tries multiple query parameter combinations because Ticombo API rejects certain quantity
 * values with 400 depending on event configuration.
 */
async function fetchFilterSections(eventId, eventUrl) {
  let lastError = null;
  let responded = false;
  for (const params of ["allInPricing=true&quantity=1", "allInPricing=true", "allInPricing=true&quantity=0"]) {
    try {
      const data = await getTicomboJson(`${eventId}/listings/filters?${params}`, eventUrl);
      responded = true;
      const found = extractFromFilters(data.payload || {});
      if (found.length > 0) return found;
    } catch (err) {
      lastError = err;
    }
  }
  if (!responded) throw lastError;
  return [];
}

/**
 * All categories / sections defined for the event, including the ones without listings
 * (event.ticketTypes), plus the sections drawn on the venue map SVG.
 */
async function fetchEventLayout(eventId, eventUrl) {
  const event = (await getTicomboJson(eventId, eventUrl)).payload?.[0];
  const ticketTypes = (event?.ticketTypes || []).filter(
    (t) => t.name && t.approved !== false && (t.categoryClassification?.status || "ACTIVE") === "ACTIVE"
  );

  const entries = ticketTypes.flatMap((t) => [
    { category: t.name, section: "" },
    ...(t.sections || []).map((s) => ({ category: t.name, section: s.name })),
  ]);

  // Map category slug ("upper-tier") → category name ("Upper Tier")
  const slugToCategory = new Map(
    ticketTypes.map((t) => [t.dataSeatOnMap || t.name.toLowerCase().replace(/\s+/g, "-"), t.name])
  );

  let mapSections = [];
  const mapUrl = event?.venue?.map;
  if (mapUrl && /\.svg(\?|$)/i.test(mapUrl)) {
    try {
      const res = await fetch(mapUrl, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // data-section="upper-tier_23"; sections equal to their category ("golden-circle_golden-circle") are skipped
      mapSections = [...(await res.text()).matchAll(/data-section="([^"_]+)_([^"]+)"/g)]
        .filter(([, slug, section]) => slug !== section)
        .map(([, slug, section]) => ({ slug, category: slugToCategory.get(slug) || null, section }));
    } catch (err) {
      console.warn(`[ticombo-manifest] ${eventId}: harita okunamadı (${err.message})`);
    }
  }

  return { entries, mapSections };
}

const CATEGORY_CACHE_TTL_MS = 60 * 60 * 1000;
const categoryCache = new Map(); // eventId → { ts, names }

/**
 * Category names defined for the event, in Ticombo's own casing. The API's category filter is
 * case-sensitive while the section codes of our cards are stored in upper case.
 */
export async function fetchTicomboCategoryNames(eventId) {
  const cached = categoryCache.get(eventId);
  if (cached && Date.now() - cached.ts < CATEGORY_CACHE_TTL_MS) return cached.names;
  const event = (await getTicomboJson(eventId)).payload?.[0];
  const names = (event?.ticketTypes || []).map((t) => t.name?.trim()).filter(Boolean);
  categoryCache.set(eventId, { ts: Date.now(), names });
  return names;
}

/** Fallback: sections of the cheapest live listings */
async function fetchListingSections(eventId, eventUrl) {
  const data = await getTicomboJson(
    `${eventId}/listings?limit=50&include=$total&sort=lowestprice&hideUnavailableListings=false&allInPricing=true&platform=tc_de`,
    eventUrl
  );
  return (data.payload || []).flatMap(({ ticket = {} }) =>
    [ticket, ...(ticket.seating || [])].map((t) => ({ category: t.category, section: t.section }))
  );
}

/**
 * Fetches the sections & categories of a Ticombo event for the section picker.
 *
 * Codes are what fetchTicomboAvailability matches against listings:
 *   "Upper Tier"       → whole category (isCategory)
 *   "14"               → section number found in a single stand (matches in every category)
 *   "Upper Tier › 23"  → the number exists in more than one stand; "23" is also offered for all of them
 *
 * @param {object} opts
 * @param {string} opts.eventUrl — Full Ticombo event URL or event ID
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string, category: string|null, isCategory?: boolean, isAllCategories?: boolean}>, error?: string}>}
 */
export async function fetchTicomboManifestSections({ eventUrl }) {
  if (!eventUrl) {
    return { success: false, error: "eventUrl is required" };
  }

  const eventId = extractTicomboEventId(eventUrl);
  if (!eventId) {
    return { success: false, error: "Could not extract eventId from URL" };
  }

  const [filters, layout] = await Promise.allSettled([
    fetchFilterSections(eventId, eventUrl),
    fetchEventLayout(eventId, eventUrl),
  ]);
  if (layout.status === "rejected") {
    console.warn(`[ticombo-manifest] ${eventId}: etkinlik detayı alınamadı (${layout.reason.message})`);
  }

  const { entries: layoutEntries, mapSections } =
    layout.status === "fulfilled" ? layout.value : { entries: [], mapSections: [] };
  let sections = buildSections([...layoutEntries, ...(filters.value || [])], mapSections);

  if (sections.length === 0) {
    try {
      sections = buildSections(await fetchListingSections(eventId, eventUrl), []);
    } catch (err) {
      // Hiçbir kaynak cevap vermediyse bu "bölüm yok" değil, hata demektir
      console.warn(`[ticombo-manifest] ${eventId}: bölümler alınamadı (${err.message})`);
      return { success: false, error: `Ticombo bölümleri alınamadı (${err.message})` };
    }
  }

  return { success: true, sections };
}

/** listings/filters payload → [{ category, section }] (section "" = the category itself) */
function extractFromFilters(payload) {
  const stats = payload.categorySectionStats || [];
  return [
    ...stats.flatMap((c) => [
      { category: c.category, section: "" },
      ...(c.sections || []).map((s) => ({ category: c.category, section: s.section })),
    ]),
    ...(payload.categories || []).map((c) => ({ category: c.name, section: "" })),
    // Root sections repeat the ones above in upper case without a category; kept as a fallback
    ...(payload.sections || []).flatMap((s) =>
      s.sectionCategories?.length
        ? s.sectionCategories.map((c) => ({ category: c.name, section: s.name }))
        : [{ category: "", section: s.name }]
    ),
  ];
}

const keyOf = (value) => String(value || "").trim().toUpperCase();

/**
 * Merges raw { category, section } pairs into picker items.
 *
 * @param {Array<{category: string, section: string}>} entries
 * @param {Array<{slug: string, category: string|null, section: string}>} mapSections — venue map SVG sections
 */
function buildSections(entries, mapSections) {
  const categories = new Map(); // KEY → name
  const sections = new Map(); // KEY → { section, categories: Map<KEY, name>, stands: Set<slug>, mapCategory }

  const ensureSection = (name) => {
    const key = keyOf(name);
    if (!sections.has(key)) {
      sections.set(key, { section: name.trim(), categories: new Map(), stands: new Set(), mapCategory: null });
    }
    return sections.get(key);
  };

  for (const entry of entries) {
    const catKey = keyOf(entry.category);
    const secKey = keyOf(entry.section);
    if (catKey && !categories.has(catKey)) categories.set(catKey, entry.category.trim());
    if (!secKey || secKey === catKey) continue;
    const item = ensureSection(entry.section);
    if (catKey && !item.categories.has(catKey)) item.categories.set(catKey, categories.get(catKey));
  }

  for (const m of mapSections) {
    if (!keyOf(m.section) || categories.has(keyOf(m.section))) continue;
    const item = ensureSection(m.section);
    item.stands.add(m.slug);
    item.mapCategory ??= m.category;
  }

  const items = [...categories.values()].map((name) => ({
    code: name,
    name: cleanDuplicateTokens(name),
    category: name,
    isCategory: true,
  }));

  for (const [key, { section, categories: cats, stands, mapCategory }] of sections) {
    if (categories.has(key)) continue;
    const label = cleanDuplicateTokens(section);

    // Several categories can name the same stand (Ticombo "Upper Tier", TixStock "Bancada Superior").
    // If the map has this section in one stand only, the plain code covers all of them.
    if (cats.size > 1 && stands.size !== 1) {
      for (const category of cats.values()) {
        items.push({
          code: buildTicomboSectionCode(category, section),
          name: `${cleanDuplicateTokens(category)} › Section ${label}`,
          category,
        });
      }
      items.push({ code: section, name: `Section ${label} (tüm kategoriler)`, category: null, isAllCategories: true });
      continue;
    }

    const category = mapCategory || cats.values().next().value || null;
    items.push({
      code: section,
      name: category ? `${cleanDuplicateTokens(category)} › Section ${label}` : label,
      category,
    });
  }

  return sortSections(items);
}

/** Standing / floor categories first, then by category; inside a category the category itself, then 1, 2, … 10 */
function sortSections(items) {
  const rank = (item) => {
    if (item.isAllCategories) return 100;
    if (!item.category) return 99;
    return classifySectionPriority({ code: item.category, name: item.category });
  };
  const compare = (a, b) => String(a || "").localeCompare(String(b || ""), "en", { numeric: true, sensitivity: "base" });
  return items.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      compare(a.category, b.category) ||
      Number(Boolean(b.isCategory)) - Number(Boolean(a.isCategory)) ||
      compare(a.name, b.name)
  );
}
