import { sortManifestSections } from "../../shared/classifyManifestSection.js";
import {
  getVividHeaders,
  updateVividCookiesFromResponse,
  VIVID_BASE,
} from "../shared/vividCookieStore.js";

/**
 * Fetches the Vivid Seats listings API for a productionId and extracts all venue sections.
 *
 * Source: `sections` and `groups` arrays inside the `/hermes/api/v1/listings` API response.
 * - Each group (e.g. "200 Level") is returned as { code: "200 Level", name: "200 Level" }.
 * - Each section (e.g. "Section 216") is returned as { code: "Section 216", name: "200 Level › Section 216" }.
 *
 * The combined list covers ALL sections (active + sold-out).
 *
 * @param {object} opts
 * @param {string} opts.eventUrl — Full Vivid Seats event URL (e.g. https://www.vividseats.com/.../production/7154934)
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string}>, error?: string}>}
 */
export async function fetchVividManifestSections({ eventUrl }) {
  if (!eventUrl) {
    return { success: false, error: "eventUrl is required" };
  }

  // Extract productionId from eventUrl (e.g. /production/7154934)
  let productionId = null;
  const prodMatch = eventUrl.match(/\/production\/(\d+)/);
  if (prodMatch) {
    productionId = prodMatch[1];
  } else {
    const idMatch = eventUrl.match(/[?&]id=(\d+)/);
    if (idMatch) productionId = idMatch[1];
  }

  if (!productionId) {
    return { success: false, error: "Could not extract productionId from eventUrl" };
  }

  const listingsUrl = `${VIVID_BASE}/hermes/api/v1/listings?productionId=${productionId}&currency=USD`;

  try {
    const headers = getVividHeaders({ Referer: eventUrl });

    const res = await fetch(listingsUrl, {
      method: "GET",
      headers,
    });
    updateVividCookiesFromResponse(res);

    if (!res.ok) {
      return {
        success: false,
        error: `Vivid listings API returned ${res.status}`,
      };
    }

    const data = await res.json();
    return buildSectionsFromVividListings(data);
  } catch (err) {
    return {
      success: false,
      error: `Fetch error: ${err.message}`,
    };
  }
}

/**
 * Builds the sections array from Vivid Seats listings JSON payload (`groups` and `sections`).
 */
function buildSectionsFromVividListings(data) {
  const groups = data.groups || [];
  const sections = data.sections || [];

  // Group ID -> Group Name map
  const groupMap = new Map();
  groups.forEach((g) => {
    if (g.i && g.n) {
      groupMap.set(String(g.i), g.n.trim());
    }
  });

  const sectionList = [];
  const seenCodes = new Set();

  // 1. Add Category / Group level entries
  groups.forEach((g) => {
    const gName = (g.n || "").trim();
    if (gName && !seenCodes.has(gName.toUpperCase())) {
      seenCodes.add(gName.toUpperCase());
      sectionList.push({
        code: gName,
        name: gName,
      });
    }
  });

  // 2. Add Specific Section entries
  sections.forEach((s) => {
    const sName = (s.n || "").trim();
    if (!sName || sName === "(Block)") return;

    const groupName = groupMap.get(String(s.g)) || "";
    const fullName = groupName ? `${groupName} › ${sName}` : sName;

    const codeKey = sName.toUpperCase();
    if (!seenCodes.has(codeKey)) {
      seenCodes.add(codeKey);
      sectionList.push({
        code: sName,
        name: sName,
      });
    }
  });

  const sorted = sortManifestSections(sectionList);

  return {
    success: true,
    sections: sorted,
  };
}
