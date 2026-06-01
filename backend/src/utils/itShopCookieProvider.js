import { connect } from "puppeteer-real-browser";
import { writeFile, readFile } from "fs/promises";
import path from "path";

const COOKIE_FILE = path.resolve("shop-it-cookies.json");
const MAX_COOKIE_AGE_MS = 90 * 60 * 1000; // 1.5 hours (Akamai/Incapsula session expiration limit)

// Default user-agent fallback
const DEFAULT_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

// In-memory cache
let cachedCredentials = null;
let lastRefreshedAt = 0;

/**
 * Parses cookies array into a cookie map and formats the Cookie header string.
 *
 * @param {object[]} cookies - Puppeteer cookies
 * @returns {string} - "name=value; name=value" formatted string
 */
function formatCookieString(cookies) {
  return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}

/**
 * Loads cached credentials from local JSON file if present and not expired.
 */
async function loadPersistedCredentials() {
  try {
    const raw = await readFile(COOKIE_FILE, "utf-8");
    const data = JSON.parse(raw);

    if (data && data.cookieString && data.userAgent && data._harvestedAt) {
      const age = Date.now() - data._harvestedAt;
      if (age < MAX_COOKIE_AGE_MS) {
        cachedCredentials = {
          cookieString: data.cookieString,
          userAgent: data.userAgent,
        };
        lastRefreshedAt = data._harvestedAt;
        console.log(
          `[itShopCookieProvider] 💾 Loaded fresh persisted credentials from shop-it-cookies.json (age: ${Math.round(age / 60000)} mins)`
        );
        return true;
      }
    }
  } catch (err) {
    // File doesn't exist or is corrupted, ignore and proceed
  }
  return false;
}

/**
 * Saves resolved credentials atomically to local JSON file for persistence.
 *
 * @param {string} cookieString
 * @param {string} userAgent
 */
async function persistCredentials(cookieString, userAgent) {
  try {
    const data = {
      cookieString,
      userAgent,
      _harvestedAt: Date.now(),
    };
    await writeFile(COOKIE_FILE, JSON.stringify(data, null, 2), "utf-8");
  } catch (err) {
    console.error(`[itShopCookieProvider] ⚠️ Failed to persist credentials to file: ${err.message}`);
  }
}

/**
 * Launches a headless browser using puppeteer-real-browser,
 * navigates to Ticketmaster IT Shop, solves bot checks, and retrieves fresh cookies & user-agent.
 *
 * @returns {Promise<{ cookieString: string, userAgent: string }>} Fresh credentials object
 */
async function harvestFromBrowser() {
  console.log("[itShopCookieProvider] 🌐 Launching background headless browser to harvest fresh session cookies...");
  const start = Date.now();

  const { browser, page } = await connect({
    headless: false,
    turnstile: true,
  });

  try {
    // Get the browser's User-Agent so we can synchronize Axios calls exactly
    const userAgent = await page.evaluate(() => navigator.userAgent);
    console.log(`[itShopCookieProvider] Browser running with User-Agent: ${userAgent}`);

    // Navigate to Shop IT active partner page to initialize both security and session cookies
    const targetUrl = "https://shop.ticketmaster.it/partner-02/the-weeknd-after-hours-til-dawn-tour_spm_14543.html";
    console.log(`[itShopCookieProvider] 🧭 Navigating to: ${targetUrl}`);
    await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 45000 });

    // Wait 10 seconds to allow Imperva/Akamai security handshakes & script telemetry to run
    console.log("[itShopCookieProvider] ⏳ Waiting 10s for Akamai/Incapsula challenge solving...");
    await new Promise((r) => setTimeout(r, 10000));

    const cookies = await page.cookies();
    const cookieString = formatCookieString(cookies);

    // Basic sanity checks
    const hasShopToken = cookies.some((c) => c.name.includes("cdToken"));
    const hasJSession = cookies.some((c) => c.name === "JSESSIONID");
    const hasIncap = cookies.some((c) => c.name.includes("incap"));

    console.log(
      `[itShopCookieProvider] 📊 Retrieved ${cookies.length} cookies. ` +
        `incap: ${hasIncap ? "✅" : "❌"}, ` +
        `cdToken: ${hasShopToken ? "✅" : "❌"}, ` +
        `JSESSIONID: ${hasJSession ? "✅" : "❌"}`
    );

    // Close the browser to free memory immediately
    await browser.close();

    const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
    console.log(`[itShopCookieProvider] 🎉 Successfully harvested fresh cookies in ${elapsedSec}s!`);

    const credentials = { cookieString, userAgent };

    // Cache in memory and persist to file
    cachedCredentials = credentials;
    lastRefreshedAt = Date.now();
    await persistCredentials(cookieString, userAgent);

    return credentials;
  } catch (err) {
    // Always attempt to close browser to avoid memory leaks
    try {
      await browser.close();
    } catch {}
    console.error(`[itShopCookieProvider] ❌ Headless cookie harvesting failed: ${err.message}`);
    throw err;
  }
}

/**
 * Dynamic entry point: resolves valid cookies and the synchronized user-agent from cache or triggers
 * a background harvester refresh if expired/forced.
 *
 * @param {boolean} forceRefresh - If true, bypasses cache and forces a browser refresh
 * @returns {Promise<{ cookieString: string, userAgent: string }>} Fresh credentials object
 */
export async function getITShopCredentials(forceRefresh = false) {
  // If memory cache is fresh and not forced, return it
  if (!forceRefresh && cachedCredentials && Date.now() - lastRefreshedAt < MAX_COOKIE_AGE_MS) {
    return cachedCredentials;
  }

  // Attempt to load from persisted file cache on startup/empty cache
  if (!forceRefresh && !cachedCredentials) {
    const loaded = await loadPersistedCredentials();
    if (loaded) return cachedCredentials;
  }

  // Trigger browser harvester refresh
  if (forceRefresh) {
    console.log("[itShopCookieProvider] ⚠️ Force refresh requested (previous session 403 or invalid).");
  } else {
    console.log("[itShopCookieProvider] ⏳ Cached credentials expired or missing.");
  }

  try {
    return await harvestFromBrowser();
  } catch (err) {
    // If browser refresh fails, fallback to last known expired credentials (better than hard failing)
    if (cachedCredentials) {
      console.warn("[itShopCookieProvider] ⚠️ Harvester failed, falling back to expired/cached credentials.");
      return cachedCredentials;
    }
    throw err;
  }
}
