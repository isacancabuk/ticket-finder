import { connect } from "puppeteer-real-browser";
import express from "express";
import path from "path";
import fs from "fs";

// ── Konfigürasyon ─────────────────────────────────────────────────────
const PROXY_PORT = 3850;
const ISOLATED_SESSION_DIR = path.resolve("shop-it-session-puppeteer");

function clearCrashState(sessionDir) {
  try {
    const prefPath = path.join(sessionDir, "Default", "Preferences");
    if (fs.existsSync(prefPath)) {
      const data = JSON.parse(fs.readFileSync(prefPath, "utf-8"));
      if (data.profile) {
        data.profile.exit_type = "Normal";
        data.profile.exited_cleanly = true;
      }
      fs.writeFileSync(prefPath, JSON.stringify(data));
    }
  } catch {}
}

// Cache TTL'leri
const SHOP_CACHE_AGE_MS = 90 * 60 * 1000; // 1.5 saat — Shop IT session
const IT_COOKIE_CACHE_AGE_MS = 30 * 60 * 1000; // 30 dakika — Standard TM IT cookie
// Fetcher "force" ile yeni oturum istediğinde cache atlanır; ama aynı anahtar için bundan
// daha sık yeniden harvest yapılmaz (kalıcı hatalı bir etkinlik sürekli navigasyon tetiklemesin).
const FORCE_MIN_INTERVAL_MS = 3 * 60 * 1000;
// Başarısız bir harvest'ten sonra aynı etkinlik için bu süre boyunca sayfa yeniden açılmaz;
// aksi halde her sorgu turunda güvenlik kontrolü sayfası tekrar tekrar tetiklenir.
const FAILURE_BACKOFF_MS = 10 * 60 * 1000;
// Etkinlik sayfası artık yoksa (üst dizine yönleniyorsa) daha uzun süre denenmez.
const PAGE_GONE_BACKOFF_MS = 60 * 60 * 1000;

// { [cacheKey]: { at, until, message } } — son başarısız harvest
const harvestFailures = {};

/**
 * Etkinlik sayfası artık yoksa site üst dizine yönlendirir (ör. …/presale-02/). O durumda
 * alınacak oturum o etkinlik için işe yaramaz. Sayfa blok / güvenlik kontrolü gösterirken
 * çağrılmamalıdır (o sırada adres güvenilir değildir).
 */
function assertEventPageExists(page, targetUrl) {
  let wanted, landed;
  try {
    wanted = new URL(targetUrl);
    landed = new URL(page.url());
  } catch {
    return;
  }
  const idMatch = wanted.pathname.match(/[-_](\d+)\.html$/);
  if (idMatch && landed.hostname === wanted.hostname && !landed.pathname.includes(idMatch[1])) {
    throw new Error(`SHOP_EVENT_PAGE_GONE: Etkinlik sayfası bulunamadı — ${landed.pathname} adresine yönlendi. Sorgu büyük olasılıkla artık geçersiz.`);
  }
}

// In-memory cache'ler
const shopCredentialsCache = {}; // { [cacheKey]: { cookieString, userAgent, _harvestedAt } }
const itCookieCache = { cookieString: null, userAgent: null, _harvestedAt: 0 };

// Global concurrency mutex (tek browser, tek harvest)
let activeMutex = null;

// ── Browser state ─────────────────────────────────────────────────────
let browser = null;
let page = null;

/**
 * Browser'ı başlatır. Zaten çalışıyorsa mevcut instance'ı döndürür.
 */
async function ensureBrowser() {
  if (browser && page) {
    try {
      await page.evaluate(() => true);
      return { browser, page };
    } catch {
      console.log("[HARVESTER-IT-SHOP] ⚠️ Browser bağlantısı kopmuş, yeniden başlatılıyor...");
      browser = null;
      page = null;
    }
  }

  console.log("[HARVESTER-IT-SHOP] 🌐 Chromium başlatılıyor...");
  clearCrashState(ISOLATED_SESSION_DIR);
  const windowPos = process.env.CHROME_WINDOW_POS || "-2400,-2400";
  const args = [
    "--test-type",
    "--hide-crash-restore-bubble",
    "--disable-session-crashed-bubble",
    `--user-data-dir=${ISOLATED_SESSION_DIR}`,
    `--window-position=${windowPos}`,
  ];
  if (process.env.CHROME_WINDOW_SIZE) {
    args.push(`--window-size=${process.env.CHROME_WINDOW_SIZE}`);
  }

  const result = await connect({
    headless: false,
    turnstile: true,
    args,
  });

  browser = result.browser;
  page = result.page;

  if (process.env.CHROME_WINDOW_POS && process.env.CHROME_WINDOW_SIZE) {
    try {
      const [left, top] = process.env.CHROME_WINDOW_POS.split(",").map(Number);
      const [width, height] = process.env.CHROME_WINDOW_SIZE.split(",").map(Number);
      const session = await page.target().createCDPSession();
      const { windowId } = await session.send("Browser.getWindowForTarget");
      await session.send("Browser.setWindowBounds", {
        windowId,
        bounds: { left, top, width, height, windowState: "normal" },
      });
      await session.detach();
      console.log(`[HARVESTER-IT-SHOP] 📐 Chrome penceresi konumlandırıldı: ${left},${top} (${width}x${height})`);
    } catch (e) {
      console.warn(`[HARVESTER-IT-SHOP] ⚠️ Window bounds ayarlanamadı: ${e.message}`);
    }
  }

  const ua = await page.evaluate(() => navigator.userAgent);
  console.log(`[HARVESTER-IT-SHOP] ✅ Browser aktif — UA: ${ua.substring(0, 60)}...`);

  return { browser, page };
}

// ── CDP ile tüm cookie'leri al ────────────────────────────────────────
async function getAllCookies(page) {
  try {
    const client = await page.target().createCDPSession();
    const { cookies } = await client.send("Network.getAllCookies");
    return cookies || [];
  } catch (err) {
    console.warn(`[HARVESTER-IT-SHOP] ⚠️ CDP getAllCookies hatası: ${err.message}`);
    return await page.cookies().catch(() => []);
  }
}

function formatCookieString(cookies) {
  return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}

/**
 * Tarayıcıdaki tüm cookie'ler yerine yalnızca bu adrese gönderilecek olanları seçer
 * (alan adı + yol eşleşmesi). Böylece başka sitelerin cookie'leri isteğe karışmaz ve
 * /partner/ ile /partner-02/ gibi farklı yolların aynı adlı oturum cookie'leri çakışmaz.
 */
function cookiesForUrl(cookies, targetUrl) {
  let host, pathname;
  try {
    ({ hostname: host, pathname } = new URL(targetUrl));
  } catch {
    return cookies;
  }
  return cookies.filter((c) => {
    const domain = String(c.domain || "").replace(/^\./, "");
    const domainOk = domain && (host === domain || host.endsWith(`.${domain}`));
    const cookiePath = c.path || "/";
    const pathOk = cookiePath === "/" || pathname === cookiePath || pathname.startsWith(cookiePath.endsWith("/") ? cookiePath : `${cookiePath}/`);
    return domainOk && pathOk;
  });
}

// ── Imperva/Incapsula Blok Algılama ───────────────────────────────────
function isImpervaBlocked(html) {
  if (!html || html.length === 0) return { blocked: false, reason: "empty_response" };
  const markers = [
    { pattern: "Error 15", reason: "error_15" },
    { pattern: "Access Denied", reason: "access_denied" },
    { pattern: "Access denied", reason: "access_denied" },
    { pattern: "blocked by our security service", reason: "security_block" },
    { pattern: "Incident ID", reason: "incident_id" },
  ];
  for (const { pattern, reason } of markers) {
    if (html.includes(pattern)) return { blocked: true, reason };
  }
  return { blocked: false, reason: null };
}

/**
 * Shop IT sayfasına gidip Imperva/Incapsula challenge'ları çözerek cookie harvest eder.
 * itShopCookieProvider.js'teki harvestFromBrowser logic'inin proxy versiyonu.
 */
async function harvestShopCredentials(targetUrl, cdApplication) {
  const { page } = await ensureBrowser();
  const start = Date.now();
  const userAgent = await page.evaluate(() => navigator.userAgent);

  // Hedef sayfaya git (cookie temizlemeden — mevcut session korunur)
  console.log(`[HARVESTER-IT-SHOP] 🧭 Navigating: ${targetUrl}`);
  try {
    await page.goto(targetUrl, { waitUntil: "load", timeout: 45000 });
    console.log(`[HARVESTER-IT-SHOP] ✅ İlk navigasyon tamamlandı. URL: ${page.url()}`);
  } catch (navErr) {
    console.warn(`[HARVESTER-IT-SHOP] ⚠️ Navigasyon hatası (non-fatal): ${navErr.message}`);
  }

  // Stabilizasyon — Incapsula JS challenge'ı çalışsın
  await new Promise((r) => setTimeout(r, 5000));

  // Imperva blok kontrolü ve kurtarma
  let pageContent = await page.content().catch(() => "");
  let blockResult = isImpervaBlocked(pageContent);

  // Etkinlik sayfası artık yoksa boşuna güvenlik kontrolü döngüsüne girme, açık hata ver
  if (!blockResult.blocked) assertEventPageExists(page, targetUrl);

  let reloadCount = 0;
  const MAX_RELOADS = 6;
  while (blockResult.blocked && reloadCount < MAX_RELOADS) {
    reloadCount++;
    console.warn(`[HARVESTER-IT-SHOP] 🚨 Imperva blok (reason: ${blockResult.reason}). Kurtarma ${reloadCount}/${MAX_RELOADS}...`);

    const backoffMs = 2000 + reloadCount * 2000;
    await new Promise((r) => setTimeout(r, backoffMs));

    if (reloadCount <= 2) {
      // Strategy A: Cookie temizle + root domain'e git
      console.log("[HARVESTER-IT-SHOP] 🧹 Strategy A: Cookie temizle + root domain...");
      try {
        const cdpClient = await page.target().createCDPSession();
        await cdpClient.send("Network.clearBrowserCookies");
      } catch {}
      try { await page.goto("https://shop.ticketmaster.it/", { waitUntil: "load", timeout: 45000 }); } catch {}
      await new Promise((r) => setTimeout(r, 5000));
      try { await page.goto(targetUrl, { waitUntil: "load", timeout: 45000 }); } catch {}
    } else if (reloadCount <= 4) {
      // Strategy B: page.reload
      console.log("[HARVESTER-IT-SHOP] 🔄 Strategy B: page.reload...");
      try { await page.reload({ waitUntil: "load", timeout: 45000 }); } catch {
        await page.goto(targetUrl, { waitUntil: "load", timeout: 45000 }).catch(() => {});
      }
    } else {
      // Strategy C: Son çare — full reset
      console.log("[HARVESTER-IT-SHOP] 🚀 Strategy C: Full reset...");
      try {
        const cdpClient = await page.target().createCDPSession();
        await cdpClient.send("Network.clearBrowserCookies");
      } catch {}
      await page.goto(targetUrl, { waitUntil: "load", timeout: 45000 }).catch(() => {});
    }

    await new Promise((r) => setTimeout(r, 4000));
    pageContent = await page.content().catch(() => "");
    blockResult = isImpervaBlocked(pageContent);

    if (!blockResult.blocked) {
      console.log(`[HARVESTER-IT-SHOP] ✅ Imperva blok ${reloadCount} denemede çözüldü!`);
    }
  }

  if (blockResult.blocked) {
    console.error(`[HARVESTER-IT-SHOP] ❌ ${MAX_RELOADS} deneme sonrası hâlâ bloklanmış. Polling loop'a devam ediliyor...`);
  }

  await new Promise((r) => setTimeout(r, 2000));

  // Challenge polling loop — 90 saniye
  const maxPollTimeMs = 90 * 1000;
  const pollIntervalMs = 1000;
  const startTime = Date.now();
  let solved = false;
  let challengeDetected = false;
  let lastClickTime = 0;
  let loopReloadCount = 0;
  let jsOnlyChallengeCount = 0;

  console.log("[HARVESTER-IT-SHOP] 🕵️ Challenge monitoring loop başladı...");

  while (Date.now() - startTime < maxPollTimeMs) {
    const currentPageContent = await page.content().catch(() => "");

    // In-loop Imperva blok kontrolü
    const loopBlockResult = isImpervaBlocked(currentPageContent);
    if (loopBlockResult.blocked && loopReloadCount < 4) {
      loopReloadCount++;
      console.warn(`[HARVESTER-IT-SHOP] 🚨 Polling loop'ta blok (reason: ${loopBlockResult.reason}). Kurtarma ${loopReloadCount}/4...`);
      await new Promise((r) => setTimeout(r, 2000 + loopReloadCount * 2000));
      try {
        const cdpClient = await page.target().createCDPSession();
        await cdpClient.send("Network.clearBrowserCookies");
      } catch {}
      try { await page.goto("https://shop.ticketmaster.it/", { waitUntil: "load", timeout: 45000 }); } catch {}
      await new Promise((r) => setTimeout(r, 5000));
      try { await page.goto(targetUrl, { waitUntil: "load", timeout: 45000 }); } catch {}
      await new Promise((r) => setTimeout(r, 4000));
      continue;
    }

    const cookies = await getAllCookies(page);
    const hasJSession = cookies.some((c) => c.name === "JSESSIONID");
    const hasIncap = cookies.some((c) => c.name.includes("incap"));

    // Challenge frame tespiti
    const frames = page.frames();
    let hasIncapsulaChallenge = false;
    let hcaptchaCheckboxFrame = null;

    for (const frame of frames) {
      const frameUrl = frame.url();
      if (frameUrl.includes("_Incapsula_Resource") && frameUrl.includes("incident_id")) {
        hasIncapsulaChallenge = true;
      }
      if (frameUrl.includes("newassets.hcaptcha.com") && frameUrl.includes("frame=checkbox")) {
        hcaptchaCheckboxFrame = frame;
      }
    }

    const challengeReasons = [];
    if (hasIncapsulaChallenge) challengeReasons.push("incapsula_challenge_iframe");
    if (hcaptchaCheckboxFrame) challengeReasons.push("hcaptcha_checkbox_frame");
    const pageTitle = await page.title().catch(() => "");
    if (pageTitle.includes("Additional security check")) challengeReasons.push("title:security_check");
    if (pageTitle.includes("Pardon Our Interruption")) challengeReasons.push("title:pardon");
    if (currentPageContent.includes("Additional security check")) challengeReasons.push("content:security_check");
    if (currentPageContent.includes("Pardon Our Interruption")) challengeReasons.push("content:pardon");
    const isChallengePage = challengeReasons.length > 0;

    if (isChallengePage) {
      if (!challengeDetected) {
        challengeDetected = true;
        console.warn(`[HARVESTER-IT-SHOP] 🚨 IMPERVA CHALLENGE! (triggers: ${challengeReasons.join(", ")})`);
      }

      // JS-only challenge check
      const hasHCaptcha = !!hcaptchaCheckboxFrame;
      const isJsOnlyChallenge = hasIncapsulaChallenge && !hasHCaptcha &&
        !challengeReasons.some(r => r.includes("security_check") || r.includes("pardon"));

      if (isJsOnlyChallenge) {
        jsOnlyChallengeCount++;
        if (jsOnlyChallengeCount <= 3) {
          console.log(`[HARVESTER-IT-SHOP] 🔄 JS-only challenge (${jsOnlyChallengeCount}/3). 8s bekleniyor...`);
          await new Promise((r) => setTimeout(r, 8000));
          try { await page.reload({ waitUntil: "load", timeout: 45000 }); } catch {
            await page.goto(targetUrl, { waitUntil: "load", timeout: 45000 }).catch(() => {});
          }
          await new Promise((r) => setTimeout(r, 3000));
          continue;
        } else {
          console.log("[HARVESTER-IT-SHOP] 🧹 JS challenge ısrarcı. Cookie temizle + root navigate...");
          try {
            const cdpClient = await page.target().createCDPSession();
            await cdpClient.send("Network.clearBrowserCookies");
          } catch {}
          try { await page.goto("https://shop.ticketmaster.it/", { waitUntil: "load", timeout: 45000 }); } catch {}
          await new Promise((r) => setTimeout(r, 6000));
          try { await page.goto(targetUrl, { waitUntil: "load", timeout: 45000 }); } catch {}
          await new Promise((r) => setTimeout(r, 4000));
          jsOnlyChallengeCount = 0;
          continue;
        }
      }

      // hCaptcha auto-click
      if (hasHCaptcha) {
        console.warn("🤖 hCaptcha auto-click deneniyor...");
        const now = Date.now();
        if (now - lastClickTime > 5000) {
          try {
            if (hcaptchaCheckboxFrame) {
              const selectors = ["#checkbox", "[role='checkbox']", "#anchor"];
              for (const sel of selectors) {
                const elem = await hcaptchaCheckboxFrame.$(sel).catch(() => null);
                if (elem) {
                  await elem.click();
                  lastClickTime = now;
                  console.log(`[HARVESTER-IT-SHOP] ✅ hCaptcha tıklandı (${sel})`);
                  break;
                }
              }
            }
          } catch (clickErr) {
            console.error(`[HARVESTER-IT-SHOP] ⚠️ hCaptcha click hatası: ${clickErr.message}`);
          }
        }
      }
    }

    // Session hazır mı?
    const requiresJSession = targetUrl.includes("/partner/") || targetUrl.includes("/partner-02/");
    const isSessionReady = requiresJSession ? (hasJSession && hasIncap) : hasIncap;

    // Sayfa hâlâ blok sayfasıysa eldeki eski cookie'ler "hazır oturum" sayılmaz
    if (isSessionReady && !isChallengePage && !loopBlockResult.blocked) {
      console.log(`[HARVESTER-IT-SHOP] 🎉 Session hazır! (incap=${hasIncap}, jsession=${hasJSession})`);
      solved = true;
      break;
    }

    await new Promise((r) => setTimeout(r, pollIntervalMs));
  }

  // Güvenlik kontrolü geçildikten sonra da bak: sayfa üst dizine düştüyse etkinlik yoktur
  if (solved) assertEventPageExists(page, targetUrl);

  if (!solved) {
    throw new Error("Challenge çözülemedi veya cookie alınamadı — timeout");
  }

  const allCookies = await getAllCookies(page);
  const cookies = cookiesForUrl(allCookies, targetUrl);
  const cookieString = formatCookieString(cookies);

  const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
  console.log(`[HARVESTER-IT-SHOP] 🎉 Cookie harvest tamamlandı — ${elapsedSec}s (${cookies.length}/${allCookies.length} cookie)`);

  return { cookieString, userAgent };
}

/**
 * Standard TM IT (www.ticketmaster.it) cookie'lerini harvest eder.
 */
async function harvestITCookies() {
  const { page } = await ensureBrowser();
  const start = Date.now();
  const userAgent = await page.evaluate(() => navigator.userAgent);

  console.log("[HARVESTER-IT-SHOP] 🧭 www.ticketmaster.it'ye navigating...");
  await page.goto("https://www.ticketmaster.it/", { waitUntil: "load", timeout: 45000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, 5000));

  // Cookie consent
  try {
    const clicked = await page.evaluate(() => {
      const otBtn = document.querySelector("#onetrust-accept-btn-handler");
      if (otBtn) { otBtn.click(); return "onetrust"; }
      return null;
    });
    if (clicked) {
      console.log(`[HARVESTER-IT-SHOP] 🍪 TM IT cookie consent tıklandı`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  } catch {}

  // Cookie'leri topla
  const cookies = await getAllCookies(page);
  const tmItCookies = cookies.filter((c) =>
    c.domain.includes("ticketmaster.it") || c.domain.includes(".ticketmaster.it")
  );
  const cookieString = formatCookieString(tmItCookies);

  const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
  console.log(`[HARVESTER-IT-SHOP] ✅ TM IT cookie'ler alındı — ${elapsedSec}s (${tmItCookies.length} cookie)`);

  return { cookieString, userAgent };
}

// ── Express Proxy Sunucusu ────────────────────────────────────────────

async function main() {
  console.log(`\n${"═".repeat(70)}`);
  console.log("🎟️  TM IT Shop Harvester Proxy (Port 3850)");
  console.log(`${"═".repeat(70)}\n`);

  await ensureBrowser();

  const app = express();

  let proxyStats = {
    totalRequests: 0,
    successfulRequests: 0,
    failedRequests: 0,
    startedAt: Date.now(),
  };

  // ── Mutex helper: tek seferde tek harvest ─────────────────────────
  async function withMutex(fn) {
    while (activeMutex) {
      console.log("[HARVESTER-IT-SHOP] ⏳ Başka harvest devam ediyor, bekleniyor...");
      await activeMutex;
    }
    let resolve;
    activeMutex = new Promise((r) => { resolve = r; });
    try {
      return await fn();
    } finally {
      activeMutex = null;
      resolve();
    }
  }

  // ── GET /health ────────────────────────────────────────────────────
  app.get("/health", async (_req, res) => {
    try {
      const alive = browser && page;
      let pageUrl = "unknown";
      try { pageUrl = page?.url() || "unknown"; } catch {}
      res.json({
        status: alive ? "ok" : "degraded",
        browserAlive: !!alive,
        pageUrl: pageUrl.substring(0, 80),
        shopCacheSize: Object.keys(shopCredentialsCache).length,
        itCookieFresh: itCookieCache._harvestedAt > 0 && Date.now() - itCookieCache._harvestedAt < IT_COOKIE_CACHE_AGE_MS,
        stats: proxyStats,
        uptime: Math.round((Date.now() - proxyStats.startedAt) / 1000),
      });
    } catch (e) {
      res.status(502).json({ status: "error", error: e.message });
    }
  });

  // ── GET /api/credentials — Shop IT cookie'leri ─────────────────────
  app.get("/api/credentials", async (req, res) => {
    const { eventUrl, cdApplication = "PARTNER2" } = req.query;
    const force = req.query.force === "1" || req.query.force === "true";
    proxyStats.totalRequests++;

    // Cache key hesapla
    const appKey = (cdApplication || "PARTNER2").toUpperCase();
    let eventId = "COMMON";
    if (eventUrl) {
      const match = eventUrl.match(/[-_](\d+)\.html/);
      if (match) eventId = match[1];
    }
    const cacheKey = `${appKey}_${eventId}`;

    // Cache kontrol
    const cached = shopCredentialsCache[cacheKey];
    const cachedAge = cached ? Date.now() - cached._harvestedAt : Infinity;
    // force: fetcher bu oturumla 403/412 aldı → cache'i atla. Çok yeni harvest edilmişse tekrar etme.
    const bypassCache = force && cachedAge >= FORCE_MIN_INTERVAL_MS;
    if (force && cached && !bypassCache) {
      console.log(`[HARVESTER-IT-SHOP] ⏱️ Force istendi ama ${cacheKey} ${Math.round(cachedAge / 1000)}s önce yenilendi — aynı oturum döndürülüyor`);
    }
    if (cached && cachedAge < SHOP_CACHE_AGE_MS && !bypassCache) {
      console.log(`[HARVESTER-IT-SHOP] 📦 Cache hit — ${cacheKey}`);
      proxyStats.successfulRequests++;
      res.json({
        success: true,
        credentials: { cookieString: cached.cookieString, userAgent: cached.userAgent },
        cached: true,
      });
      return;
    }

    // Fallback URL
    const targetUrl = eventUrl || (
      appKey === "PARTNER0"
        ? "https://shop.ticketmaster.it/partner/bruno-mars-the-romantic-tour_spm_15471.html"
        : "https://shop.ticketmaster.it/partner-02/the-weeknd-after-hours-til-dawn-tour_spm_14543.html"
    );

    // Yakın zamanda başarısız olduysa sayfayı yeniden açma (güvenlik kontrolünü tekrar tetiklemesin)
    const lastFailure = harvestFailures[cacheKey];
    if (lastFailure && Date.now() < lastFailure.until) {
      const waitMin = Math.ceil((lastFailure.until - Date.now()) / 60000);
      console.log(`[HARVESTER-IT-SHOP] ⏸️ ${cacheKey} için ${waitMin} dk daha denenmeyecek — son hata: ${lastFailure.message}`);
      proxyStats.failedRequests++;
      res.status(500).json({ success: false, error: `${lastFailure.message} (${waitMin} dk sonra yeniden denenecek)` });
      return;
    }

    if (bypassCache) console.log(`[HARVESTER-IT-SHOP] 🔁 Force refresh — ${cacheKey} (önceki oturum ${Math.round(cachedAge / 60000)} dk'lık)`);

    try {
      const credentials = await withMutex(() => harvestShopCredentials(targetUrl, cdApplication));
      delete harvestFailures[cacheKey];

      shopCredentialsCache[cacheKey] = {
        cookieString: credentials.cookieString,
        userAgent: credentials.userAgent,
        _harvestedAt: Date.now(),
      };

      proxyStats.successfulRequests++;
      res.json({ success: true, credentials, cached: false });
    } catch (err) {
      proxyStats.failedRequests++;
      const pageGone = /SHOP_EVENT_PAGE_GONE/.test(err.message);
      const backoff = pageGone ? PAGE_GONE_BACKOFF_MS : FAILURE_BACKOFF_MS;
      harvestFailures[cacheKey] = { at: Date.now(), until: Date.now() + backoff, message: err.message };
      console.error(`[HARVESTER-IT-SHOP] ❌ Credential harvest hatası: ${err.message} — ${Math.round(backoff / 60000)} dk yeniden denenmeyecek`);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ── GET /api/it-cookies — Standard TM IT cookie'leri ───────────────
  app.get("/api/it-cookies", async (_req, res) => {
    proxyStats.totalRequests++;

    // Cache kontrol
    if (itCookieCache._harvestedAt > 0 && Date.now() - itCookieCache._harvestedAt < IT_COOKIE_CACHE_AGE_MS) {
      console.log("[HARVESTER-IT-SHOP] 📦 IT cookie cache hit");
      proxyStats.successfulRequests++;
      res.json({
        success: true,
        credentials: { cookieString: itCookieCache.cookieString, userAgent: itCookieCache.userAgent },
        cached: true,
      });
      return;
    }

    try {
      const credentials = await withMutex(() => harvestITCookies());

      itCookieCache.cookieString = credentials.cookieString;
      itCookieCache.userAgent = credentials.userAgent;
      itCookieCache._harvestedAt = Date.now();

      proxyStats.successfulRequests++;
      res.json({ success: true, credentials, cached: false });
    } catch (err) {
      proxyStats.failedRequests++;
      console.error(`[HARVESTER-IT-SHOP] ❌ IT cookie harvest hatası: ${err.message}`);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.listen(PROXY_PORT, () => {
    console.log(`[HARVESTER-IT-SHOP] 🚀 Proxy sunucusu Port ${PROXY_PORT} üzerinde dinliyor`);
  });

  const cleanup = async () => {
    try {
      if (browser) await browser.close();
    } catch {}
    process.exit(0);
  };
  process.on("SIGINT", cleanup);
  process.on("SIGTERM", cleanup);
}

main().catch((err) => {
  console.error(`[HARVESTER-IT-SHOP] ❌ Başlatma hatası: ${err.message}`);
  process.exit(1);
});
