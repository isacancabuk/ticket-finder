import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { sortManifestSections } from "../../shared/classifyManifestSection.js";

/* ======================================================================
 * Cookie Loading — SecondaryCookies.env (gigsbergEventsCookie)
 * ====================================================================== */
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const cookieFilePath = join(__dirname, "../../../SecondaryCookies.env");

let EVENTS_COOKIE = "";

try {
  const raw = readFileSync(cookieFilePath, "utf-8");
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    if (key === "gigsbergEventsCookie") EVENTS_COOKIE = val;
  }
} catch {
  // Cookies will be empty — fetches may fail
}

const GIGSBERG_BASE = "https://www.gigsberg.com";

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36",
  Accept: "text/x-component, */*",
  "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8,tr;q=0.7",
  "Cache-Control": "no-cache",
  Pragma: "no-cache",
  "Next-Router-State-Tree": "%5B%22%22%2C%7B%7D%5D",
  "Next-Url": "/",
  Rsc: "1",
};

/**
 * Fetches the Gigsberg event page RSC stream and extracts all venue sections.
 *
 * Source: metadata.categories array inside the RSC payload.
 * - Each category (e.g. "Upper Tier") is returned as { code, name }.
 * - Each block within a category (e.g. "C2") is returned as
 *   { code: "C2", name: "Upper Tier › C2" }.
 *
 * The combined list covers ALL sections (active + sold-out) because
 * seatingPlanCategories from eventDetails is used as the canonical source.
 *
 * @param {object} opts
 * @param {string} opts.eventUrl — Full Gigsberg event URL (e.g. https://www.gigsberg.com/.../show-251478)
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string}>, error?: string}>}
 */
export async function fetchGigsbergManifestSections({ eventUrl }) {
  if (!eventUrl) {
    return { success: false, error: "eventUrl is required" };
  }

  // Extract path from URL (e.g. /concert-tickets/rock/muse-tickets/show-251478)
  let path;
  try {
    const parsed = new URL(eventUrl);
    path = parsed.pathname;
  } catch {
    return { success: false, error: "Invalid eventUrl" };
  }

  // Fetch the full HTML page (NOT the RSC endpoint).
  // The RSC endpoint (_rsc=...) only returns translation strings;
  // actual event data (seatingPlanCategories) is embedded in the HTML as escaped JSON.
  const pageUrl = `${GIGSBERG_BASE}${path}`;

  try {
    const res = await fetch(pageUrl, {
      method: "GET",
      headers: {
        "User-Agent": BROWSER_HEADERS["User-Agent"],
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": BROWSER_HEADERS["Accept-Language"],
        Cookie: EVENTS_COOKIE,
        Referer: `${GIGSBERG_BASE}/`,
      },
    });

    const body = await res.text();

    // Gigsberg sayfaları şu an HTTP 500 ile dönüyor ama gövde (seatingPlanCategories dahil)
    // eksiksiz geliyor. Bu yüzden status'e bakmadan önce veriyi ayrıştırmayı dene;
    // veri bulunamazsa aşağıda status ile birlikte hata dön.
    if (!res.ok) {
      console.warn(`[gigsberg-manifest] HTML page returned ${res.status}, trying to parse body anyway`);
    }

    // ── Strategy 1: extract seatingPlanCategories from HTML (escaped JSON) ──
    // In the HTML, JSON is double-escaped: \" becomes \\\"
    // Pattern: \\\"seatingPlanCategories\\\":[{...}],\\\"performerImage
    const escapedMatch = body.match(
      /\\"seatingPlanCategories\\":\s*(\[.*?\])\s*,\s*\\"performerImage/
    );

    if (escapedMatch) {
      let categories;
      try {
        // Unescape: \\\" → "
        const unescaped = escapedMatch[1].replace(/\\"/g, '"');
        categories = JSON.parse(unescaped);
      } catch {
        categories = null;
      }

      if (Array.isArray(categories) && categories.length > 0) {
        return buildSectionsFromCategories(categories);
      }
    }

    // ── Strategy 2: try non-escaped format (RSC/direct JSON) ──
    const directMatch = body.match(
      /"seatingPlanCategories"\s*:\s*(\[[\s\S]*?\])\s*,\s*"performerImage"/
    );

    if (directMatch) {
      let categories;
      try {
        categories = JSON.parse(directMatch[1]);
      } catch {
        categories = null;
      }

      if (Array.isArray(categories) && categories.length > 0) {
        return buildSectionsFromCategories(categories);
      }
    }

    // ── Strategy 3: extract metadata.categories block ──
    const metaMatch = body.match(
      /"categories"\s*:\s*(\[[\s\S]*?\])\s*,\s*"total_tickets"/
    );

    if (metaMatch) {
      let metaCategories;
      try {
        metaCategories = JSON.parse(metaMatch[1]);
      } catch {
        metaCategories = null;
      }

      if (Array.isArray(metaCategories) && metaCategories.length > 0) {
        return buildSectionsFromMetaCategories(metaCategories);
      }
    }

    return {
      success: false,
      error: res.ok
        ? "Could not find category data in Gigsberg HTML response. Cookie may be expired."
        : `Gigsberg HTML page returned ${res.status} and contained no category data`,
    };
  } catch (err) {
    return {
      success: false,
      error: `Fetch error: ${err.message}`,
    };
  }
}

/**
 * Builds the sections array from seatingPlanCategories (eventDetails format).
 *
 * Format: [{ id, name, blocks: "A1,B1,C0,...", type, color }]
 *
 * Returns both:
 * - Category-level entries: { code: "Upper Tier", name: "Upper Tier" }
 * - Block-level entries:    { code: "C2", name: "Upper Tier › C2" }
 */
function buildSectionsFromCategories(categories) {
  const sections = [];
  const seen = new Set();

  for (const cat of categories) {
    const catName = cat.name;
    if (!catName) continue;

    // Add the category itself
    if (!seen.has(catName)) {
      seen.add(catName);
      sections.push({ code: catName, name: catName, category: catName, isCategory: true });
    }

    // Add individual blocks
    const blocksRaw = cat.blocks || "";
    const blocks = blocksRaw
      .split(",")
      .map((b) => b.trim())
      .filter(Boolean);

    for (const block of blocks) {
      // Distinct per-category block key so blocks shared across categories
      // (e.g. Grada Superior 1 › B1 and Grada Inferior 1 › B1) are both preserved
      const fullKey = `${catName} › ${block}`;
      if (!seen.has(fullKey)) {
        seen.add(fullKey);
        const displayName =
          block.toLowerCase() === catName.toLowerCase()
            ? catName
            : `${catName} › ${block}`;
        const code =
          block.toLowerCase() === catName.toLowerCase()
            ? catName
            : `${catName} - ${block}`;
        sections.push({ code, name: displayName, category: catName, block });
      }
    }
  }

  const sorted = sortManifestSections(sections);
  console.log(`[gigsberg-manifest] Found ${sections.length} sections (seatingPlanCategories)`);
  return { success: true, sections: sorted };
}

/**
 * Builds the sections array from metadata.categories (RSC metadata format).
 *
 * Format: [{ id, name, blocks: ["C2","D2",...], category_id, min_price }]
 */
function buildSectionsFromMetaCategories(categories) {
  const sections = [];
  const seen = new Set();

  for (const cat of categories) {
    const catName = cat.name;
    if (!catName) continue;

    // Add the category itself
    if (!seen.has(catName)) {
      seen.add(catName);
      sections.push({ code: catName, name: catName, category: catName, isCategory: true });
    }

    // Add individual blocks
    const blocks = Array.isArray(cat.blocks) ? cat.blocks : [];
    for (const block of blocks) {
      const fullKey = `${catName} › ${block}`;
      if (!seen.has(fullKey)) {
        seen.add(fullKey);
        const displayName =
          block.toLowerCase() === catName.toLowerCase()
            ? catName
            : `${catName} › ${block}`;
        const code =
          block.toLowerCase() === catName.toLowerCase()
            ? catName
            : `${catName} - ${block}`;
        sections.push({ code, name: displayName, category: catName, block });
      }
    }
  }

  const sorted = sortManifestSections(sections);
  console.log(`[gigsberg-manifest] Found ${sections.length} sections (metadata.categories)`);
  return { success: true, sections: sorted };
}
