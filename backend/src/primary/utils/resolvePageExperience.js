import prisma from "../../prisma.js";
import axios from "axios";
import { getTmCookie } from "./tmCookieStore.js";

/**
 * Resolves the pageExperience of an event.
 * If pageExperience is not yet cached in eventLocation (marked with '||'),
 * it fetches the HTML once, detects the value, and updates all matching queries in the database.
 * 
 * @param {string} domain
 * @param {string} eventId
 * @param {string} eventUrl
 * @param {string|null} currentEventLocation
 * @returns {Promise<string>} 'staticMap' | 'ismAvailable' | ...
 */
// Sayfa okunamazsa (blok vb.) her tick'te yeniden çekilmesin: domain:eventId → yeniden deneme zamanı
const FAILURE_RETRY_MS = 10 * 60 * 1000;
const failedUntil = new Map();

export async function resolvePageExperience(domain, eventId, eventUrl, currentEventLocation) {
  const locStr = currentEventLocation || "";

  // 1. If pageExperience is already cached in eventLocation
  if (locStr.includes("||")) {
    const parts = locStr.split("||");
    return parts[parts.length - 1]; // e.g. "staticMap" or "ismAvailable"
  }

  // Son deneme başarısızdı → bekleme süresi dolana kadar sayfayı tekrar çekme
  const failKey = `${domain}:${eventId}`;
  if ((failedUntil.get(failKey) ?? 0) > Date.now()) {
    return "ismAvailable";
  }

  // 2. Otherwise, fetch the HTML once to resolve and cache it
  console.log(`[resolvePageExperience] Cache miss for eventId=${eventId}. Fetching page experience...`);
  try {
    const config = {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml",
      }
    };

    // Attach domain specific cookies if available
    const cookieEnvMap = {
      ES: "TM_ES_COOKIE",
      BE: "TM_BE_COOKIE",
      CH: "TM_CH_COOKIE",
    };
    const envVar = cookieEnvMap[domain];
    const domainCookie = envVar ? getTmCookie(domain) : "";
    if (domainCookie) {
      config.headers["Cookie"] = domainCookie;
      config.headers["Referer"] = `https://www.ticketmaster.${domain.toLowerCase()}/`;
      config.headers["Origin"] = `https://www.ticketmaster.${domain.toLowerCase()}`;
    }

    const res = await axios.get(eventUrl, { ...config, timeout: 5000, responseType: "text" });
    const html = typeof res.data === "string" ? res.data : "";

    let pageExperience = "ismAvailable";
    const peMatch = html.match(/"pageExperience"\s*:\s*"([^"]+)"/);
    if (peMatch) {
      pageExperience = peMatch[1];
    }

    // Strip out any existing '||' tags just in case
    const cleanLocation = locStr.split("||")[0];
    const newLocation = `${cleanLocation}||${pageExperience}`;

    // Update all query records with the same eventId + domain to cache the result
    console.log(`[resolvePageExperience] Caching pageExperience="${pageExperience}" for eventId=${eventId}`);
    await prisma.query.updateMany({
      where: {
        eventId,
        domain,
      },
      data: {
        eventLocation: newLocation,
      },
    });

    return pageExperience;
  } catch (err) {
    console.error(`[resolvePageExperience] Failed to resolve for eventId=${eventId}: ${err.message} (10 dk sonra tekrar)`);
    failedUntil.set(failKey, Date.now() + FAILURE_RETRY_MS);
    // If request fails (e.g. 403), do not write anything to avoid corrupting, just return ismAvailable as safe default
    return "ismAvailable";
  }
}
