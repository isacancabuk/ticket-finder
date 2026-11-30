import axios from "axios";
import { gotScraping } from "got-scraping";
import { Mutex } from "async-mutex";

const ANDRE_ORIGIN = "https://officialtickets.andrerieu.com";
const DEFAULT_PROXY_PORT = Number(process.env.ANDRE_PROXY_PORT) || 3854;
const PROXY_BASE_URL = `http://127.0.0.1:${DEFAULT_PROXY_PORT}`;

const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MAX_PAGE_AGE_MS = 20 * 60 * 1000; // 20 dk'da bir sayfayı tazele
const FALLBACK_IDLE_CLOSE_MS = 10 * 60 * 1000; // Fallback tarayıcıyı 10 dk boşta kalınca kapat
const BMAK_WAIT_TIMEOUT_MS = 15000;

/**
 * Tekil bir headless Puppeteer oturumu üzerinden Paylogic (Akamai Web SDK)
 * için taze `akamai-bm-telemetry` header'ı üreten oturum yöneticisi.
 *
 * Hem bağımsız `andre-harvester.js` servisi hem de harvester kapalıyken
 * otomatik devreye giren dahili fallback tarafından ortak kullanılır.
 */
export function createPaylogicTelemetrySession({ logTag = "ANDRE-TELEMETRY", idleCloseMs = 0 } = {}) {
  const mutex = new Mutex();
  let browser = null;
  let page = null;
  let userAgent = DEFAULT_USER_AGENT;
  let pageReadyAt = 0;
  let idleTimer = null;
  let totalCalls = 0;
  let totalRefreshes = 0;

  function resetIdleTimer() {
    if (!idleCloseMs) return;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      close().catch(() => {});
    }, idleCloseMs);
    idleTimer.unref?.();
  }

  async function close() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    const b = browser;
    browser = null;
    page = null;
    pageReadyAt = 0;
    if (b) {
      try {
        await b.close();
      } catch {
        // Kapanış hatasını yoksay
      }
    }
  }

  async function waitForBmak(targetPage) {
    const deadline = Date.now() + BMAK_WAIT_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const ready = await targetPage
        .evaluate(() => typeof window.bmak?.get_telemetry === "function" && Boolean(window.bmak.get_telemetry()))
        .catch(() => false);
      if (ready) return;
      await new Promise((r) => setTimeout(r, 400));
    }
    throw new Error("Paylogic Akamai SDK (window.bmak.get_telemetry) zaman aşımına uğradı");
  }

  async function bootstrapPage({ forceReload = false } = {}) {
    let needsLaunch = !browser || !page || page.isClosed();
    if (!needsLaunch) {
      const alive = await page.evaluate(() => true).catch(() => false);
      if (!alive) needsLaunch = true;
    }

    if (needsLaunch) {
      await close();
      const { default: puppeteer } = await import("puppeteer");
      console.log(`[${logTag}] 🌐 Headless Chromium başlatılıyor...`);
      browser = await puppeteer.launch({
        headless: true,
        args: ["--no-sandbox", "--disable-blink-features=AutomationControlled"],
      });
      browser.on("disconnected", () => {
        browser = null;
        page = null;
        pageReadyAt = 0;
      });
      page = await browser.newPage();
      await page.setUserAgent(DEFAULT_USER_AGENT);
      userAgent = await page.evaluate(() => navigator.userAgent).catch(() => DEFAULT_USER_AGENT);
      forceReload = true;
    }

    const isExpired = pageReadyAt > 0 && Date.now() - pageReadyAt > MAX_PAGE_AGE_MS;
    if (forceReload || isExpired || pageReadyAt === 0) {
      console.log(`[${logTag}] 🔄 Akamai telemetri oturumu ${pageReadyAt ? "yenileniyor" : "hazırlanıyor"}...`);
      if (pageReadyAt > 0) {
        try {
          const cdp = await page.target().createCDPSession();
          await cdp.send("Network.clearBrowserCookies");
          await cdp.detach();
        } catch {
          // CDP temizleme hatasını yoksay
        }
        await page
          .evaluate(() => {
            try {
              localStorage.clear();
              sessionStorage.clear();
            } catch {}
          })
          .catch(() => {});
      }
      await page.goto(`${ANDRE_ORIGIN}/`, { waitUntil: "domcontentloaded", timeout: 30000 });
      await waitForBmak(page);
      pageReadyAt = Date.now();
      totalRefreshes++;
      console.log(`[${logTag}] ✅ Paylogic telemetri oturumu hazır`);
    }
  }

  /**
   * Taze `akamai-bm-telemetry` değeri üretir.
   * `refreshAfterTs` verilirse yalnızca mevcut sayfa o zamandan eskiyse sayfayı yeniler
   * (eşzamanlı 403 retry'larında gereksiz çift reload önlenir).
   */
  async function getTelemetry({ forceRefresh = false, refreshAfterTs = 0 } = {}) {
    return mutex.runExclusive(async () => {
      const shouldReload = forceRefresh && (!refreshAfterTs || pageReadyAt <= refreshAfterTs);
      await bootstrapPage({ forceReload: shouldReload });

      let telemetry = await page
        .evaluate(() => (typeof window.bmak?.get_telemetry === "function" ? window.bmak.get_telemetry() : null))
        .catch(() => null);

      if (!telemetry) {
        await bootstrapPage({ forceReload: true });
        telemetry = await page.evaluate(() => window.bmak.get_telemetry());
      }

      if (!telemetry) {
        throw new Error("window.bmak.get_telemetry() boş döndü");
      }

      totalCalls++;
      resetIdleTimer();
      return {
        telemetry,
        userAgent,
        issuedAt: Date.now(),
      };
    });
  }

  function getStatus() {
    return {
      ready: Boolean(browser && page && pageReadyAt > 0),
      userAgent,
      pageAgeSec: pageReadyAt ? Math.round((Date.now() - pageReadyAt) / 1000) : null,
      totalCalls,
      totalRefreshes,
    };
  }

  return { getTelemetry, close, getStatus };
}

// Dahili fallback oturumu (harvester ayrı terminalde çalışmıyorsa lazy açılır)
let fallbackSession = null;
let loggedFallbackNotice = false;

function getFallbackSession() {
  if (!fallbackSession) {
    fallbackSession = createPaylogicTelemetrySession({
      logTag: "ANDRE-FALLBACK",
      idleCloseMs: FALLBACK_IDLE_CLOSE_MS,
    });
  }
  return fallbackSession;
}

// Sinyal dinleyicisi eklemek Node'un "sinyalde kapan" varsayılanını kapatır. Bu modül API ve
// scheduler süreçlerine de yüklendiği için, sinyali başka dinleyen yoksa tarayıcıyı kapatıp süreci
// biz sonlandırıyoruz — yoksa ilk Ctrl+C yutulur ve terminal kapanınca süreç öksüz kalır.
const SIGNAL_EXIT_CODES = { SIGINT: 130, SIGTERM: 143 };
for (const sig of Object.keys(SIGNAL_EXIT_CODES)) {
  process.once(sig, async () => {
    const othersHandle = process.listenerCount(sig) > 0; // ör. andre-harvester kendi shutdown'ını yapar
    try {
      await Promise.race([
        fallbackSession?.close() ?? Promise.resolve(),
        new Promise((r) => setTimeout(r, 3000).unref()),
      ]);
    } catch {
      // Kapanış hatasını yoksay
    }
    if (!othersHandle) process.exit(SIGNAL_EXIT_CODES[sig]);
  });
}

/**
 * Önce çalışan Andre Harvester proxy'sinden (localhost:3854),
 * ulaşılamazsa dahili lazy headless fallback oturumundan taze telemetri alır.
 */
export async function getAndreTelemetry({ forceRefresh = false, refreshAfterTs = 0 } = {}) {
  try {
    const res = await axios.get(`${PROXY_BASE_URL}/api/telemetry`, {
      params: {
        ...(forceRefresh ? { force: 1 } : {}),
        ...(refreshAfterTs ? { after: refreshAfterTs } : {}),
      },
      timeout: 45000,
      proxy: false,
    });
    if (res.data?.success && res.data.telemetry) {
      return {
        telemetry: res.data.telemetry,
        userAgent: res.data.userAgent || DEFAULT_USER_AGENT,
        issuedAt: res.data.issuedAt || Date.now(),
      };
    }
  } catch (err) {
    const isConnErr =
      err.code === "ECONNREFUSED" ||
      err.code === "ECONNRESET" ||
      err.code === "ETIMEDOUT" ||
      err.code === "ECONNABORTED";
    if (!isConnErr) {
      console.warn(`[ANDRE-TELEMETRY] Harvester proxy hatası (${err.message}), dahili fallback deneniyor`);
    } else if (!loggedFallbackNotice) {
      loggedFallbackNotice = true;
      console.log(
        `[ANDRE-TELEMETRY] Harvester (localhost:${DEFAULT_PROXY_PORT}) çalışmıyor — dahili headless Chromium fallback aktif`,
      );
    }
  }

  return getFallbackSession().getTelemetry({ forceRefresh, refreshAfterTs });
}

/**
 * `gotScraping` yanıtını Axios benzeri `{ status, data, headers }` şekline dönüştürür.
 * 2xx dışındaki HTTP yanıtları için `err.response` taşıyan hata fırlatır.
 */
export function normalizePaylogicResponse(res) {
  let data = res.body;
  if (typeof data === "string") {
    const contentType = String(res.headers?.["content-type"] || "").toLowerCase();
    const trimmed = data.trimStart();
    if (contentType.includes("json") || trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        data = JSON.parse(data);
      } catch {
        // Geçersiz JSON ise ham metin olarak bırak
      }
    }
  }

  if (res.statusCode >= 200 && res.statusCode < 300) {
    return { status: res.statusCode, data, headers: res.headers };
  }

  const httpErr = new Error(`Request failed with status code ${res.statusCode}`);
  httpErr.response = { status: res.statusCode, data, headers: res.headers };
  throw httpErr;
}

let customHttpClient = null;

/** Yalnızca birim testlerinde Paylogic HTTP istemcisini taklit etmek için. */
export function _setPaylogicHttpClient(fn) {
  customHttpClient = typeof fn === "function" ? fn : null;
}

/**
 * Paylogic Protected Shopping API için Akamai telemetri header'lı GET isteği.
 * Plain Node.js axios TLS parmak izi Akamai tarafından 403 ile engellendiği için
 * `gotScraping` (Chrome TLS/HTTP2 parmak izi) kullanılır.
 * İlk denemede 403 alınırsa telemetri oturumunu zorla yenileyip 1 kez tekrar dener.
 */
export async function paylogicGet(url, { headers = {}, timeout = 15000 } = {}) {
  const sendWithTelemetry = async (creds) => {
    const httpClient = customHttpClient || gotScraping;
    let res;
    try {
      res = await httpClient({
        url,
        headers: {
          Accept: "application/json, text/plain, */*",
          Origin: ANDRE_ORIGIN,
          Referer: `${ANDRE_ORIGIN}/`,
          ...headers,
          "User-Agent": creds.userAgent,
          "akamai-bm-telemetry": creds.telemetry,
        },
        throwHttpErrors: false,
        timeout: { request: timeout },
      });
    } catch (err) {
      if (err.name === "TimeoutError" || err.code === "ETIMEDOUT") {
        err.code = "ECONNABORTED";
      }
      throw err;
    }
    return normalizePaylogicResponse(res);
  };

  const creds = await getAndreTelemetry();
  try {
    return await sendWithTelemetry(creds);
  } catch (err) {
    if (err.response?.status === 403) {
      console.warn(`[ANDRE-TELEMETRY] ⚠️ 403 alındı (${url.split("?")[0]}), telemetri yenilenip tekrar deneniyor...`);
      const freshCreds = await getAndreTelemetry({
        forceRefresh: true,
        refreshAfterTs: creds.issuedAt,
      });
      return await sendWithTelemetry(freshCreds);
    }
    throw err;
  }
}

export async function closeFallbackSession() {
  if (fallbackSession) {
    await fallbackSession.close();
  }
}
