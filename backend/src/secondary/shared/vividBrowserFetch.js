import { connect } from "puppeteer-real-browser";
import { exec } from "child_process";
import path from "path";
import { VIVID_BASE } from "./vividCookieStore.js";
import { clearCrashState, killStaleProfileChrome } from "../../shared/puppeteerProfile.js";

/* ======================================================================
 * Vivid Seats in-browser fetch
 *
 * /hermes/api/v1/productions Akamai Bot Manager arkasında: Node fetch / curl /
 * got-scraping ile (header, cookie ve User-Agent birebir kopyalansa bile) JSON 404
 * dönüyor; aynı istek gerçek Chrome'un içinden atılınca 200 dönüyor.
 * Bu yüzden bu istekler ihtiyaç anında açılan, ekran dışındaki bir Chrome'un
 * sayfası içinden atılır. Tarayıcı IDLE_CLOSE_MS boyunca kullanılmazsa kapanır.
 * ====================================================================== */

const ISOLATED_SESSION_DIR = path.resolve("vivid-session-puppeteer");
const WARMUP_URL = `${VIVID_BASE}/explore`;
const IDLE_CLOSE_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 20 * 1000;
const SETTLE_MS = 3000;
const SETTLE_MAX_MS = 15000;
const NAV_RETRIES = 3;

let browserInstance = null;
let pageInstance = null;
let launchPromise = null;
let idleTimer = null;

function getFrontmostApp() {
  return new Promise((resolve) => {
    exec(
      `osascript -e 'tell application "System Events" to get name of first application process whose frontmost is true'`,
      (err, stdout) => resolve(err ? null : stdout.trim() || null)
    );
  });
}

/** Odağı önceki uygulamaya geri ver. Chrome'u gizleme: gizlenen pencerede sayfa throttle ediliyor. */
function restoreFocusOnMac(previousApp) {
  if (!previousApp) return;
  exec(
    `osascript -e 'tell application "System Events" to set frontmost of process "${previousApp}" to true'`,
    () => {}
  );
}

async function closeBrowser(reason) {
  clearTimeout(idleTimer);
  idleTimer = null;
  const browser = browserInstance;
  browserInstance = null;
  pageInstance = null;
  if (browser) {
    console.log(`[vivid-browser] 🔒 Chrome kapatılıyor (${reason})`);
    await browser.close().catch(() => {});
  }
}

function scheduleIdleClose() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => closeBrowser("boşta"), IDLE_CLOSE_MS);
  idleTimer.unref?.();
}

/** Ana frame SETTLE_MS boyunca yeni bir navigasyon yapmayana kadar (en fazla SETTLE_MAX_MS) bekle. */
async function waitForNavigationSettle(page) {
  let lastNav = Date.now();
  const onNav = (frame) => {
    if (frame === page.mainFrame()) lastNav = Date.now();
  };
  page.on("framenavigated", onNav);
  const deadline = Date.now() + SETTLE_MAX_MS;
  try {
    while (Date.now() < deadline && Date.now() - lastNav < SETTLE_MS) {
      await new Promise((r) => setTimeout(r, 250));
    }
  } finally {
    page.off("framenavigated", onNav);
  }
}

function isNavigationError(err) {
  return /Execution context was destroyed|Cannot find context|navigat/i.test(err?.message || "");
}

async function launch() {
  const start = Date.now();
  console.log("[vivid-browser] 🌐 Chrome açılıyor (Vivid productions istekleri için)...");

  await killStaleProfileChrome(ISOLATED_SESSION_DIR, "[vivid-browser]");
  clearCrashState(ISOLATED_SESSION_DIR);
  const previousApp = await getFrontmostApp();

  const { browser, page } = await connect({
    headless: false,
    turnstile: true,
    args: [
      "--test-type",
      "--hide-crash-restore-bubble",
      "--disable-session-crashed-bubble",
      `--user-data-dir=${ISOLATED_SESSION_DIR}`,
      "--window-position=-2400,-2400",
      "--window-size=1440,900",
      // Pencere arka planda / ekran dışındayken sayfanın yavaşlatılmasını engelle
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
    ],
  });

  restoreFocusOnMac(previousApp);

  browser.on("disconnected", () => {
    if (browserInstance === browser) {
      browserInstance = null;
      pageInstance = null;
    }
  });

  try {
    // networkidle2: Akamai sensör script'inin çalışıp tarayıcıyı doğrulaması için
    await page.goto(WARMUP_URL, { waitUntil: "networkidle2", timeout: 45000 });
  } catch (err) {
    console.warn(`[vivid-browser] goto uyarısı: ${err.message}`);
  }

  // Vivid /explore sayfası yüklendikten ~1-3 sn sonra kendini yeniden yönlendiriyor
  // (ör. ?location=...). Bu sırada page.evaluate "Execution context was destroyed"
  // ile patlıyor; sayfa yönlendirmesi bitip sakinleşene kadar bekle.
  await waitForNavigationSettle(page);

  browserInstance = browser;
  pageInstance = page;
  console.log(`[vivid-browser] ✓ Hazır (${((Date.now() - start) / 1000).toFixed(1)}s)`);
}

async function getPage() {
  if (pageInstance && browserInstance?.connected) return pageInstance;
  if (!launchPromise) {
    launchPromise = launch().finally(() => {
      launchPromise = null;
    });
  }
  await launchPromise;
  if (!pageInstance) throw new Error("Vivid tarayıcısı açılamadı");
  return pageInstance;
}

/**
 * Vivid API'sine Chrome sayfasının içinden GET isteği at.
 *
 * @param {string} url - Tam URL (VIVID_BASE ile başlamalı)
 * @returns {Promise<{status: number, contentType: string, body: string}>}
 */
export async function vividBrowserGet(url) {
  clearTimeout(idleTimer);
  try {
    const page = await getPage();
    for (let attempt = 0; ; attempt++) {
      try {
        return await page.evaluate(
          async (u, timeoutMs) => {
            const controller = new AbortController();
            const t = setTimeout(() => controller.abort(), timeoutMs);
            try {
              const res = await fetch(u, {
                headers: { Accept: "application/json", "brand-name": "vs" },
                signal: controller.signal,
              });
              return {
                status: res.status,
                contentType: res.headers.get("content-type") || "",
                body: await res.text(),
              };
            } finally {
              clearTimeout(t);
            }
          },
          url,
          REQUEST_TIMEOUT_MS
        );
      } catch (err) {
        // Sayfa istek sırasında yeniden yönlendirildiyse tarayıcıyı kapatmadan sakinleşmesini bekle ve tekrar dene
        if (!isNavigationError(err) || attempt >= NAV_RETRIES) throw err;
        console.warn(`[vivid-browser] Sayfa yönlendi, tekrar deneniyor (${attempt + 1}/${NAV_RETRIES})`);
        await waitForNavigationSettle(page);
      }
    }
  } catch (err) {
    // Sayfa/tarayıcı bozulduysa bir sonraki istekte temiz açılış yapılsın
    await closeBrowser(`hata: ${err.message}`);
    throw err;
  } finally {
    if (browserInstance) scheduleIdleClose();
  }
}
