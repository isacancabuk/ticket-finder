import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { sortManifestSections } from "../../shared/classifyManifestSection.js";

/* ======================================================================
 * Cookie Loading — reuses SecondaryCookies.env (searchResultCookie)
 * ====================================================================== */
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const cookieFilePath = join(__dirname, "../../../SecondaryCookies.env");

function getViagogoResultCookies() {
  let resultCookie = "";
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
      if (key === "searchResultCookie") resultCookie = val;
    }
  } catch {}
  return resultCookie;
}

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36",
  Accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
  "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8,tr;q=0.7",
};

/**
 * Fetch the Viagogo event page HTML and extract section names
 * from <script id="index-data"> JSON (grid.venueMapData.venueConfiguration).
 *
 * @param {object} params
 * @param {string} params.eventUrl - Full Viagogo event URL
 * @returns {Promise<{success: boolean, sections: Array<{name: string, category: string|null}>, error: string|null}>}
 */
export async function fetchViagogoManifestSections({ eventUrl }) {
  if (!eventUrl) {
    return { success: false, sections: [], error: "eventUrl is required" };
  }

  try {
    const url = new URL(eventUrl);
    // Ensure we request quantity=1 just to load the initial page data
    if (!url.searchParams.has("quantity")) {
      url.searchParams.set("quantity", "1");
    }

    const res = await fetch(url.toString(), {
      headers: {
        ...BROWSER_HEADERS,
        Cookie: getViagogoResultCookies(),
      },
      redirect: "follow",
    });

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
      indexData?.venueConfiguration ||
      null;

    if (!venueConfig || typeof venueConfig !== "object") {
      return {
        success: false,
        error: "venueConfiguration not found in index-data",
      };
    }

    // Collect unique section names
    const seen = new Set();
    const sections = [];

    for (const entry of Object.values(venueConfig)) {
      const name = entry.sectionName;
      if (!name || seen.has(name)) continue;
      seen.add(name);
      sections.push({ code: name, name });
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
