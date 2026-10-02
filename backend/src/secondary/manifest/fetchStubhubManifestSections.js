import { readFileSync, existsSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { sortManifestSections } from "../../shared/classifyManifestSection.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const envFilePath = join(__dirname, "../../../SecondaryCookies.env");
const sessionFilePath = join(__dirname, "../../../stubhub-session.json");

/** Load live cookies if available */
function getCookieString() {
  if (existsSync(sessionFilePath)) {
    try {
      const data = JSON.parse(readFileSync(sessionFilePath, "utf-8"));
      if (data.cookies) return data.cookies;
    } catch {}
  }
  if (existsSync(envFilePath)) {
    try {
      const raw = readFileSync(envFilePath, "utf-8");
      for (const line of raw.split("\n")) {
        const trimmed = line.trim();
        if (trimmed.startsWith("stubhubSearchCookie=")) {
          let val = trimmed.slice("stubhubSearchCookie=".length).trim();
          if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
          return val;
        }
      }
    } catch {}
  }
  return "";
}

/**
 * Fetches a StubHub event page HTML and extracts all venue sections from window.__INITIAL_STATE__
 * @param {object} params
 * @param {string} params.eventUrl - Full StubHub event URL
 * @returns {Promise<object>} { success: boolean, sections: Array<{ code, name, zone }>, error?: string }
 */
export async function fetchStubhubManifestSections({ eventUrl }) {
  if (!eventUrl) {
    return { success: false, error: "eventUrl parameter is required" };
  }

  try {
    const cookie = getCookieString();
    const res = await fetch(eventUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-IE",
        Cookie: cookie,
      },
    });

    if (!res.ok) {
      return {
        success: false,
        error: `StubHub event page returned HTTP ${res.status}`,
      };
    }

    const html = await res.text();
    const startStr = "window.__INITIAL_STATE__=";
    const startIdx = html.indexOf(startStr);

    if (startIdx === -1) {
      return {
        success: false,
        error: "window.__INITIAL_STATE__ not found in StubHub event HTML",
      };
    }

    const jsonStart = startIdx + startStr.length;
    const scriptEndIdx = html.indexOf("</script>", jsonStart);
    let jsonText = html.slice(jsonStart, scriptEndIdx).trim();
    if (jsonText.endsWith(";")) jsonText = jsonText.slice(0, -1);

    const data = JSON.parse(jsonText);
    const seatingZones = data.event?.venueConfig?.seatingZones || [];

    const sections = [];
    const sectionCodesSet = new Set();

    seatingZones.forEach((zone) => {
      const zoneName = zone.name || zone.zoneName || "";
      (zone.seatingSections || []).forEach((sec) => {
        const fullTitle = sec.name || sec.sectionName || "";
        const code = fullTitle.toUpperCase().trim();

        if (code && !sectionCodesSet.has(code)) {
          sectionCodesSet.add(code);
          sections.push({
            code,
            name: fullTitle,
            zone: zoneName,
            category: zoneName || null,
          });
        }
      });
    });

    const sortedSections = sortManifestSections(sections);

    return {
      success: true,
      eventName: data.event?.name || "",
      venueName: data.event?.venue?.name || "",
      sections: sortedSections,
    };
  } catch (err) {
    console.error("[stubhub-manifest] Error:", err.message);
    return {
      success: false,
      error: `Failed to fetch StubHub sections: ${err.message}`,
    };
  }
}
