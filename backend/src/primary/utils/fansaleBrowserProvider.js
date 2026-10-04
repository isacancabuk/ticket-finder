import { connect } from "puppeteer-real-browser";
import path from "path";
import readline from "readline";
import { clearCrashState, killStaleProfileChrome } from "../../shared/puppeteerProfile.js";

// Isolated session directory — NOT the user's real Chrome profile
const ISOLATED_SESSION_DIR = path.resolve("fansale-session-puppeteer");

let browserInstance = null;
let pageInstance = null;
let launchPromise = null;

/**
 * Launches Chromium with the isolated profile.
 *
 * @param {boolean} visible - If true, opens on-screen (for interactive session setup).
 *                            If false, opens off-screen (for background scheduler).
 * @returns {Promise<{ browser: object, page: object }>}
 */
async function launchBrowser(visible = false) {
  const windowPosition = visible ? "--window-position=100,100" : "--window-position=-2400,-2400";

  console.log(
    `[FANSALE-BROWSER] 🚀 Launching Chromium with isolated profile (${visible ? "visible" : "background"})...`
  );

  // Önceki süreç Chrome açıkken öldüyse öksüz Chrome profil kilidini tutar ve açılış başarısız olur
  await killStaleProfileChrome(ISOLATED_SESSION_DIR, "[FANSALE-BROWSER]");
  clearCrashState(ISOLATED_SESSION_DIR);

  const { browser, page } = await connect({
    headless: false,
    turnstile: true,
    args: [
      "--test-type",
      "--hide-crash-restore-bubble",
      "--disable-session-crashed-bubble",
      `--user-data-dir=${ISOLATED_SESSION_DIR}`,
      windowPosition,
      // Pencere arka planda / ekran dışındayken sayfanın yavaşlatılmasını engelle
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
    ],
  });

  console.log(`[FANSALE-BROWSER] ✅ Browser launched. Session dir: ${ISOLATED_SESSION_DIR}`);
  return { browser, page };
}

/**
 * Interactive session initializer.
 *
 * Opens Chromium visibly with the isolated profile, navigates to fansale.it,
 * and waits for the user to solve any Akamai/Turnstile challenges.
 * Once the user presses Enter, the browser window is moved off-screen
 * and the same browser instance is reused by the scheduler.
 *
 * Call this BEFORE starting the scheduler in "fansale" mode.
 */
export async function initFansaleSession() {
  console.log(`\n${"═".repeat(65)}`);
  console.log("🎟️  FANSALE.IT — Interactive Session Initializer");
  console.log(`${"═".repeat(65)}`);
  console.log("  Chromium izole profil ile açılıyor...");
  console.log(`${"═".repeat(65)}\n`);

  const { browser, page } = await launchBrowser(true);

  browserInstance = browser;
  pageInstance = page;

  // Navigate to fansale.it
  try {
    await page.goto("https://www.fansale.it/", {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    console.log("[FANSALE-BROWSER] 🌐 Navigated to fansale.it");
  } catch (err) {
    console.warn(`[FANSALE-BROWSER] ⚠️ Navigation warning: ${err.message}`);
  }

  // Prompt user
  console.log(`\n${"═".repeat(65)}`);
  console.log("  ✅ Chromium açıldı ve fansale.it yüklendi.");
  console.log("");
  console.log("  → Varsa Turnstile/Akamai challenge'larını çözün.");
  console.log("  → Gerekirse giriş yapın.");
  console.log("  → Hazır olduğunuzda buraya gelip ENTER'a basın.");
  console.log(`${"═".repeat(65)}\n`);

  // Wait for Enter key
  await new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl.question("  ▶ Scheduler'ı başlatmak için ENTER'a basın... ", () => {
      rl.close();
      resolve();
    });
  });

  // Move browser window off-screen via CDP
  try {
    const cdp = await page.createCDPSession();
    const { windowId } = await cdp.send("Browser.getWindowForTarget");
    await cdp.send("Browser.setWindowBounds", {
      windowId,
      bounds: { left: -2400, top: -2400 },
    });
    console.log("[FANSALE-BROWSER] 🙈 Browser penceresi arka plana alındı.");
  } catch (err) {
    console.warn(`[FANSALE-BROWSER] ⚠️ Pencere gizleme başarısız (sorun değil): ${err.message}`);
  }

  console.log("[FANSALE-BROWSER] ✅ Session hazır. Scheduler başlatılıyor...\n");
}

/**
 * Returns a persistent page instance using the shared isolated profile.
 *
 * If initFansaleSession() was called beforehand, returns the already-open page.
 * Otherwise, launches a new browser in background mode (for mode="all" or
 * when the scheduler runs without interactive init).
 */
export async function getFansaleBrowserPage() {
  if (pageInstance) {
    try {
      await pageInstance.evaluate(() => 1);
      return pageInstance;
    } catch {
      console.log("[FANSALE-BROWSER] ⚠️ Page connection lost. Re-launching...");
      await closeFansaleBrowser();
    }
  }

  if (launchPromise) return launchPromise;

  launchPromise = (async () => {
    try {
      const { browser, page } = await launchBrowser(false);
      browserInstance = browser;
      pageInstance = page;
      launchPromise = null;
      return pageInstance;
    } catch (err) {
      console.error("[FANSALE-BROWSER] ❌ Failed to launch browser:", err.message);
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
    console.log("[FANSALE-BROWSER] 🛑 Closing browser...");
    try {
      await browserInstance.close();
    } catch (err) {
      console.error("[FANSALE-BROWSER] Error closing browser:", err.message);
    }
    browserInstance = null;
    pageInstance = null;
    launchPromise = null;
  }
}
