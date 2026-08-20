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

    // 1. Extract from venueConfiguration (stadium map)
    if (venueConfig && typeof venueConfig === "object") {
      for (const entry of Object.values(venueConfig)) {
        addSection(entry.sectionName);
      }
    }

    // 2. Extract from active listing items in grid
    const items = indexData?.grid?.items || indexData?.items || [];
    if (Array.isArray(items)) {
      for (const item of items) {
        addSection(item.section);
        addSection(item.rawSectionName);
        addSection(item.sectionName);
        addSection(item.ticketClassName);
      }
    }

    // 3. Extract from ticketTypeGroups
    const groups = indexData?.ticketTypeGroups || [];
    if (Array.isArray(groups)) {
      for (const group of groups) {
        addSection(group.name);
        addSection(group.description);
      }
    }

    // 4. Extract from GA section descriptions
    const gaDescs = indexData?.gaSectionDescriptions;
    if (gaDescs && typeof gaDescs === "object") {
      for (const val of Object.values(gaDescs)) {
        if (typeof val === "string") addSection(val);
      }
    }

    // 5. Fallback for General Admission only events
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
