import { connect } from "puppeteer-real-browser";

let browserInstance = null;
let pageInstance = null;
let launchPromise = null;

/**
 * Returns a persistent page instance of a Puppeteer browser.
 * Re-launches the browser if it got closed or disconnected.
 * @returns {Promise<import("puppeteer").Page>}
 */
export async function getFansaleBrowserPage() {
  if (pageInstance) {
    try {
      // Check if page/browser connection is still alive
      await pageInstance.evaluate(() => 1);
      return pageInstance;
    } catch {
      console.log("[FansaleBrowserProvider] ⚠️ Page connection lost. Closing and re-launching browser...");
      await closeFansaleBrowser();
    }
  }

  if (launchPromise) {
    return launchPromise;
  }

  launchPromise = (async () => {
    console.log("[FansaleBrowserProvider] 🚀 Launching persistent chrome browser...");
    try {
      const { browser, page } = await connect({
        headless: false, // Must be false for stable turnstile bypassing
        turnstile: true,
      });
      browserInstance = browser;
      pageInstance = page;

      // Set FANSALE_COOKIE if available in process.env
      const cookieString = process.env.FANSALE_COOKIE || "";
      if (cookieString) {
        console.log("[FansaleBrowserProvider] Loading FANSALE_COOKIE from environment...");
        const parsedCookies = cookieString.split(';').map(pair => {
          const parts = pair.trim().split('=');
          const name = parts[0];
          const value = parts.slice(1).join('=');
          if (!name) return null;
          return {
            name,
            value,
            domain: ".fansale.it",
            path: '/'
          };
        }).filter(Boolean);
        await page.setCookie(...parsedCookies);
        console.log(`[FansaleBrowserProvider] Set ${parsedCookies.length} cookies.`);
      } else {
        console.warn("[FansaleBrowserProvider] ⚠️ FANSALE_COOKIE is not set in .env!");
      }

      // Navigate to fansale homepage once to establish cookies/trust
      console.log("[FansaleBrowserProvider] Navigating to fansale.it home page...");
      await page.goto("https://www.fansale.it/", { waitUntil: "networkidle2", timeout: 30000 });
      await new Promise((r) => setTimeout(r, 4000)); // wait for cookies/turnstile to settle

      launchPromise = null;
      return pageInstance;
    } catch (err) {
      console.error("[FansaleBrowserProvider] ❌ Failed to launch browser:", err.message);
      launchPromise = null;
      throw err;
    }
  })();

  return launchPromise;
}

/**
 * Closes the persistent browser if open.
 */
export async function closeFansaleBrowser() {
  if (browserInstance) {
    console.log("[FansaleBrowserProvider] 🛑 Closing browser...");
    try {
      await browserInstance.close();
    } catch (err) {
      console.error("[FansaleBrowserProvider] Error closing browser:", err.message);
    }
    browserInstance = null;
    pageInstance = null;
    launchPromise = null;
  }
}
