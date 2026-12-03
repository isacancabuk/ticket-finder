import { writeFile, readFile, mkdir } from "fs/promises";
import path from "path";

// ── Configuration ─────────────────────────────────────────────────────
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const TOKEN_DIR = path.resolve("ticketone-tokens");
const CACHE_FILE = path.join(TOKEN_DIR, "venue-sections-cache.json");

// In-memory cache: { [normalizedVenueName]: { sections, blocks, updatedAt } }
let venueCache = {};
let cacheLoaded = false;

/**
 * Normalizes a venue name for consistent cache key matching.
 * Extracts the venue part before the comma (city), lowercases, trims.
 * e.g., "Stadio San Siro, Milano" → "stadio san siro"
 *       "Stadio Olimpico" → "stadio olimpico"
 */
function normalizeVenueName(rawName) {
  if (!rawName) return null;
  // Take the part before the first comma (venue name without city)
  const venuePart = rawName.split(",")[0].trim();
  // Strip parenthetical suffixes: "Unipol Dome (Arena Milano)" → "Unipol Dome"
  const cleaned = venuePart.replace(/\s*\([^)]*\)\s*/g, "").trim();
  return cleaned.toLowerCase();
}

/**
 * Generates multiple normalized name variants for fuzzy venue matching.
 * e.g., "Unipol Dome (Arena Milano), MILANO" → ["unipol dome", "unipol dome - milano", "unipol dome (arena milano)"]
 */
function getVenueNameVariants(rawName) {
  if (!rawName) return [];
  const parts = rawName.split(",");
  const venuePart = parts[0].trim();
  const city = parts[1]?.trim().toLowerCase() || "";
  
  const variants = new Set();
  
  // Base: cleaned name (no parens)
  const cleaned = venuePart.replace(/\s*\([^)]*\)\s*/g, "").trim().toLowerCase();
  variants.add(cleaned);
  
  // With city: "unipol dome - milano"
  if (city) {
    variants.add(`${cleaned} - ${city}`);
  }
  
  // Full before comma, lowercased: "unipol dome (arena milano)"
  variants.add(venuePart.toLowerCase());
  
  // With city and full name: "unipol dome (arena milano) - milano"
  if (city) {
    variants.add(`${venuePart.toLowerCase()} - ${city}`);
  }
  
  return Array.from(variants);
}

/**
 * Loads the venue cache from disk.
 */
async function loadCache() {
  if (cacheLoaded) return;
  try {
    const raw = await readFile(CACHE_FILE, "utf-8");
    venueCache = JSON.parse(raw);
    // Clean expired entries
    const now = Date.now();
    for (const key of Object.keys(venueCache)) {
      if (now - venueCache[key].updatedAt > CACHE_TTL_MS) {
        delete venueCache[key];
      }
    }
    cacheLoaded = true;
    console.log(
      `[venueSectionCache] 💾 Loaded venue cache with ${Object.keys(venueCache).length} venues`
    );
  } catch {
    // File doesn't exist or is corrupted — start fresh
    venueCache = {};
    cacheLoaded = true;
  }
}

/**
 * Persists the venue cache to disk.
 */
async function saveCache() {
  try {
    await mkdir(TOKEN_DIR, { recursive: true });
    await writeFile(CACHE_FILE, JSON.stringify(venueCache, null, 2), "utf-8");
  } catch (err) {
    console.error(
      `[venueSectionCache] ⚠️ Failed to persist venue cache: ${err.message}`
    );
  }
}

/**
 * Merges newly discovered venue block names with previously cached ones without duplicates.
 *
 * @param {string[]} existingNames
 * @param {string[]} incomingNames
 * @returns {string[]}
 */
export function mergeVenueBlockNames(existingNames = [], incomingNames = []) {
  const byUpper = new Map();
  for (const raw of [...(existingNames || []), ...(incomingNames || [])]) {
    const cleaned = String(raw || "").trim();
    if (!cleaned) continue;
    const upper = cleaned.toUpperCase();
    if (!byUpper.has(upper)) {
      byUpper.set(upper, cleaned);
    }
  }
  return Array.from(byUpper.values()).sort((a, b) =>
    a.localeCompare(b, "en", { numeric: true }),
  );
}

/**
 * Caches section/block data for a venue, cumulatively merging discovered block names.
 *
 * @param {string} venueName - Raw venue name from JSON-LD (e.g., "Stadio San Siro, Milano")
 * @param {Array<{ code: string, name: string }>} sections - Section objects with code and display name
 * @param {string[]} blockNames - Raw block names from SeatMapHandler / SeeTickets
 */
export async function cacheVenueSections(venueName, sections, blockNames) {
  const key = normalizeVenueName(venueName);
  if (!key) return;

  await loadCache();

  const existing = venueCache[key];
  const isExistingFresh =
    existing && Date.now() - existing.updatedAt <= CACHE_TTL_MS;
  const mergedBlocks = mergeVenueBlockNames(
    isExistingFresh ? existing.blockNames : [],
    blockNames,
  );

  venueCache[key] = {
    sections,
    blockNames: mergedBlocks,
    rawVenueName: venueName,
    updatedAt: Date.now(),
  };

  console.log(
    `[venueSectionCache] ✅ Cached ${sections.length} sections + ${mergedBlocks.length} blocks for venue "${key}"`
  );

  await saveCache();
}

/**
 * Retrieves cached section data for a venue.
 *
 * @param {string} venueName - Raw venue name from JSON-LD
 * @returns {{ sections: Array<{ code: string, name: string }>, blockNames: string[], rawVenueName: string } | null}
 */
export async function getCachedVenueSections(venueName) {
  await loadCache();

  // Try all name variants for flexible matching
  const variants = getVenueNameVariants(venueName);
  const primaryKey = normalizeVenueName(venueName);
  if (primaryKey && !variants.includes(primaryKey)) {
    variants.unshift(primaryKey);
  }

  for (const key of variants) {
    const entry = venueCache[key];
    if (!entry) continue;

    // Check TTL
    if (Date.now() - entry.updatedAt > CACHE_TTL_MS) {
      delete venueCache[key];
      await saveCache();
      continue;
    }

    const ageHours = Math.round((Date.now() - entry.updatedAt) / (60 * 60 * 1000));
    console.log(
      `[venueSectionCache] 📍 Found cached venue data for "${key}" ` +
        `(${entry.sections.length} sections, ${entry.blockNames.length} blocks, age: ${ageHours}h)`
    );

    return {
      sections: entry.sections,
      blockNames: entry.blockNames,
      rawVenueName: entry.rawVenueName,
    };
  }

  return null;
}

/**
 * Lists all cached venue names (for debugging).
 */
export async function listCachedVenues() {
  await loadCache();
  return Object.keys(venueCache).map((key) => ({
    key,
    rawName: venueCache[key].rawVenueName,
    sectionsCount: venueCache[key].sections.length,
    blocksCount: venueCache[key].blockNames.length,
    ageHours: Math.round(
      (Date.now() - venueCache[key].updatedAt) / (60 * 60 * 1000)
    ),
  }));
}

export { normalizeVenueName };
