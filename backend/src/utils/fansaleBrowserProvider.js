import { connect } from "puppeteer-real-browser";
import { exec } from "child_process";
import path from "path";

// Use real Chrome user data directory for established Akamai trust
const REAL_CHROME_USER_DATA = path.join(
  process.env.HOME,
  "Library/Application Support/Google/Chrome"
);

let browserInstance = null;
let pageInstance = null;
let launchPromise = null;

/**
 * Captures the currently focused (frontmost) application name on macOS.
 */
function getFrontmostApp() {
  return new Promise((resolve) => {
    exec(`osascript -e 'tell application "System Events" to get name of first application process whose frontmost is true'`, (err, stdout) => {
      if (err) resolve(null);
      else resolve(stdout.trim() || null);
    });
  });
}

/**
 * Hides Chrome and restores focus to the previously active app on macOS.
 */
function restoreFocusOnMac(previousApp) {
  if (!previousApp) return;
  const script = [
    'tell application "System Events"',
    '  set visible of process "Google Chrome" to false',
    `  set frontmost of process "${previousApp}" to true`,
    'end tell',
  ].join("\n");

  exec(`osascript -e '${script}'`, (err) => {
    if (err) {
      console.log(`[FansaleBrowserProvider] 🙈 Chrome hidden (could not restore ${previousApp}).`);
    } else {
      console.log(`[FansaleBrowserProvider] 🙈 Chrome hidden, focus restored to ${previousApp}.`);
    }
  });
}

/**
 * Returns a persistent page instance using the REAL Chrome user profile.
 * This is critical for Fansale because Akamai's _abck cookie requires
 * the browser's JavaScript sensor to run — static cookies don't work.
 * 
 * By using the real Chrome profile, we get:
 * 1. Established Akamai trust from normal browsing
 * 2. Valid _abck sensor data
 * 3. All session cookies (JSESSIONID, etc.)
 */
export async function getFansaleBrowserPage() {
  if (pageInstance) {
    try {
      await pageInstance.evaluate(() => 1);
      return pageInstance;
    } catch {
      console.log("[FansaleBrowserProvider] ⚠️ Page connection lost. Closing and re-launching...");
      await closeFansaleBrowser();
    }
  }

  if (launchPromise) return launchPromise;

  launchPromise = (async () => {
    console.log("[FansaleBrowserProvider] 🚀 Launching Chrome with REAL user profile for Akamai trust...");
    const previousApp = await getFrontmostApp();

    try {
      const { browser, page } = await connect({
        headless: false,
        turnstile: true,
        customArgs: [
          `--user-data-dir=${REAL_CHROME_USER_DATA}`,
          "--profile-directory=Default",
          "--window-position=-2400,-2400",
        ],
      });

      browserInstance = browser;
      pageInstance = page;

      restoreFocusOnMac(previousApp);

      console.log("[FansaleBrowserProvider] ✅ Browser launched with real Chrome profile. Ready for navigation.");

      launchPromise = null;
      return pageInstance;
    } catch (err) {
      console.error("[FansaleBrowserProvider] ❌ Failed to launch browser:", err.message);
      restoreFocusOnMac(previousApp);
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
