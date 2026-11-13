import { connect } from "puppeteer-real-browser";
import path from "path";
import { clearCrashState, killStaleProfileChrome } from "../../shared/puppeteerProfile.js";

/**
 * Fansale tarayıcısı (izole profil).
 *
 * DİKKAT: Bu modülü doğrudan kullanma. Tarayıcının tek sahibi fansaleService.js'tir
 * (Fansale scheduler process'i). Başka bir process aynı profili açarsa iki Chrome
 * birbirinin profil kilidini kırar; diğer process'ler fansaleService üzerinden
 * (HTTP proxy) sorar.
 */

// Isolated session directory — NOT the user's real Chrome profile
const ISOLATED_SESSION_DIR = path.resolve("fansale-session-puppeteer");

const VISIBLE_POSITION = { left: 100, top: 100 };
const HIDDEN_POSITION = { left: -2400, top: -2400 };

let browserInstance = null;
let pageInstance = null;
let launchPromise = null;
let preferVisible = false;

/** Tarayıcı açılırken pencere ekranda mı olsun? (ilk açılıştan önce çağrılır) */
export function setFansaleWindowVisible(visible) {
  preferVisible = Boolean(visible);
}

function initialPosition() {
  // Grid gibi çağıranlar konumu ortam değişkeniyle verebilir
  if (process.env.CHROME_WINDOW_POS) return process.env.CHROME_WINDOW_POS;
  const p = preferVisible ? VISIBLE_POSITION : HIDDEN_POSITION;
  return `${p.left},${p.top}`;
}

/** Grid'in verdiği pencere konumu + boyutu (CHROME_WINDOW_POS / CHROME_WINDOW_SIZE), yoksa null */
function gridBounds() {
  if (!process.env.CHROME_WINDOW_POS || !process.env.CHROME_WINDOW_SIZE) return null;
  const [left, top] = process.env.CHROME_WINDOW_POS.split(",").map(Number);
  const [width, height] = process.env.CHROME_WINDOW_SIZE.split(",").map(Number);
  if ([left, top, width, height].some((n) => !Number.isFinite(n))) return null;
  return { left, top, width, height };
}

async function setWindowBounds(page, bounds) {
  try {
    const cdp = await page.createCDPSession();
    const { windowId } = await cdp.send("Browser.getWindowForTarget");
    await cdp.send("Browser.setWindowBounds", { windowId, bounds: { ...bounds, windowState: "normal" } });
    await cdp.detach();
  } catch (err) {
    console.warn(`[FANSALE-BROWSER] ⚠️ Pencere konumlandırılamadı: ${err.message}`);
  }
}

async function launchBrowser() {
  console.log(
    `[FANSALE-BROWSER] 🚀 Launching Chromium with isolated profile (${preferVisible ? "visible" : "background"})...`
  );

  // Önceki süreç Chrome açıkken öldüyse öksüz Chrome profil kilidini tutar ve açılış başarısız olur
  await killStaleProfileChrome(ISOLATED_SESSION_DIR, "[FANSALE-BROWSER]");
  clearCrashState(ISOLATED_SESSION_DIR);

  const args = [
    "--test-type",
    "--hide-crash-restore-bubble",
    "--disable-session-crashed-bubble",
    `--user-data-dir=${ISOLATED_SESSION_DIR}`,
    `--window-position=${initialPosition()}`,
    // Pencere arka planda / ekran dışındayken sayfanın yavaşlatılmasını engelle
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
  ];
  if (process.env.CHROME_WINDOW_SIZE) args.push(`--window-size=${process.env.CHROME_WINDOW_SIZE}`);

  const { browser, page } = await connect({ headless: false, turnstile: true, args });

  // Grid konum/boyut verdiyse pencereyi oraya yerleştir (diğer harvester'larla aynı davranış)
  const envBounds = gridBounds();
  if (envBounds) await setWindowBounds(page, envBounds);

  console.log(`[FANSALE-BROWSER] ✅ Browser launched. Session dir: ${ISOLATED_SESSION_DIR}`);
  return { browser, page };
}

/**
 * Kalıcı sayfayı döner; tarayıcı kapalıysa (ya da bağlantı koptuysa) yeniden açar.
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
      const { browser, page } = await launchBrowser();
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
 * Pencereyi ekrana getirir (elle müdahale gerekebilecek durumlar için: kalıcı blok, challenge).
 */
export async function showFansaleWindow() {
  if (!pageInstance) return;
  // Grid içindeyse pencere zaten kendi yerinde görünür; yalnızca küçültülmüşse geri getir
  await setWindowBounds(pageInstance, gridBounds() || VISIBLE_POSITION);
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
