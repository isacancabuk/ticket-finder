import { writeFile, readFile, mkdir } from "fs/promises";
import path from "path";

// ── Configuration ─────────────────────────────────────────────────────
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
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
  return venuePart.toLowerCase();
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
 * Caches section/block data for a venue.
 *
 * @param {string} venueName - Raw venue name from JSON-LD (e.g., "Stadio San Siro, Milano")
 * @param {Array<{ code: string, name: string }>} sections - Section objects with code and display name
 * @param {string[]} blockNames - Raw block names from SeatMapHandler
 */
export async function cacheVenueSections(venueName, sections, blockNames) {
  const key = normalizeVenueName(venueName);
  if (!key) return;

  await loadCache();

  venueCache[key] = {
    sections,
    blockNames,
    rawVenueName: venueName,
    updatedAt: Date.now(),
  };

  console.log(
    `[venueSectionCache] ✅ Cached ${sections.length} sections + ${blockNames.length} blocks for venue "${key}"`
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
  const key = normalizeVenueName(venueName);
  if (!key) return null;

  await loadCache();

  const entry = venueCache[key];
  if (!entry) return null;

  // Check TTL
  if (Date.now() - entry.updatedAt > CACHE_TTL_MS) {
    delete venueCache[key];
    await saveCache();
    return null;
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
