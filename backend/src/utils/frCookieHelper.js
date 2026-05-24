import { readFile } from "fs/promises";
import path from "path";

const MAX_COOKIE_AGE_MS = 15 * 60 * 1000; // 15 minutes

/**
 * Dynamically loads the harvested French Ticketmaster cookies.
 * Falls back to process.env.TM_FR_COOKIE if fr-cookies.json doesn't exist
 * or is expired.
 *
 * @returns {Promise<{ cookieString: string, userAgent: string, source: "harvested"|"static" }>}
 */
export async function getFrHeaders() {
  const defaultUA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36";
  const staticCookie = process.env.TM_FR_COOKIE || "";

  try {
    const filePath = path.resolve("fr-cookies.json");
    const raw = await readFile(filePath, "utf-8");
    const parsed = JSON.parse(raw);

    if (parsed && parsed.cookieString) {
      const age = Date.now() - (parsed._harvestedAt || 0);
      if (age <= MAX_COOKIE_AGE_MS) {
        return {
          cookieString: parsed.cookieString,
          userAgent: parsed.userAgent || defaultUA,
          source: "harvested"
        };
      } else {
        console.warn(`[frCookieHelper] ⚠️ Harvested FR cookies are expired (age: ${Math.round(age / 60000)}m)`);
        // If no static cookie is set in .env, use the harvested one anyway as the best effort
        if (!staticCookie) {
          return {
            cookieString: parsed.cookieString,
            userAgent: parsed.userAgent || defaultUA,
            source: "harvested"
          };
        }
      }
    }
  } catch (err) {
    // File not found or corrupt — silent fallback
  }

  return {
    cookieString: staticCookie,
    userAgent: defaultUA,
    source: "static"
  };
}
