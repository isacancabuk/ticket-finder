import { connect } from "puppeteer-real-browser";
import express from "express";
import path from "path";
import fs from "fs";
import {
  parseSeatmapOptions,
  parseSeatmapEnabled,
  parseEventMetadata,
  parsePriceData,
} from "../utils/ticketoneTokenProvider.js";

// ── Konfigürasyon ─────────────────────────────────────────────────────
const PROXY_PORT = 3849;
const ISOLATED_SESSION_DIR = path.resolve("ticketone-session-puppeteer");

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

// Signature süresi dolma limiti (Eventim v7 URL'leri 24+ saat çalışır; 6 saatte bir yenileme yeterli)
const MAX_CACHE_AGE_MS = 6 * 60 * 60 * 1000;
// Lite mode (koltuk haritası yok): sayfadaki kategori durumu tek availability kaynağı olduğu
// için kısa tutulur. Client tarafındaki sınırdan (5 dk) kısa olmalı.
const LITE_CACHE_AGE_MS = 4 * 60 * 1000;

// Akamai Access Denied devre kesici & hız sınırı
const MIN_NAV_GAP_MS = Number(process.env.TICKETONE_MIN_GAP_MS) || 10000;
const NAV_JITTER_MS = Number(process.env.TICKETONE_NAV_JITTER_MS) || 3000;
const GLOBAL_COOLDOWN_BASE_MS =
  Number(process.env.TICKETONE_GLOBAL_COOLDOWN_BASE_MS) || 3 * 60 * 1000;
const GLOBAL_COOLDOWN_MAX_MS =
  Number(process.env.TICKETONE_GLOBAL_COOLDOWN_MAX_MS) || 15 * 60 * 1000;

let lastNavigationAt = 0;
let globalBlockedUntil = 0;
let consecutiveBlocks = 0;
let probeInFlight = false;
let lastBlockedAt = 0;

class SecurityBlockError extends Error {
  constructor(message = "TicketOne güvenlik bloğu (Access Denied)") {
    super(message);
    this.name = "SecurityBlockError";
    this.isSecurityBlock = true;
  }
}

function getGlobalBlockInfo() {
  const remainingMs = globalBlockedUntil - Date.now();
  return {
    active: remainingMs > 0,
    retryInSec: remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0,
    consecutiveBlocks,
    probeInFlight,
    lastBlockedAt: lastBlockedAt || null,
  };
}

function tripGlobalBlock(reason = "Access Denied") {
  consecutiveBlocks++;
  const exponent = Math.min(consecutiveBlocks - 1, 4);
  const cooldownMs = Math.min(
    GLOBAL_COOLDOWN_MAX_MS,
    GLOBAL_COOLDOWN_BASE_MS * Math.pow(2, exponent),
  );
  globalBlockedUntil = Date.now() + cooldownMs;
  lastBlockedAt = Date.now();
  const retryInSec = Math.ceil(cooldownMs / 1000);
  console.error(
    `[HARVESTER-TICKETONE] 🛑 Global devre kesici AÇILDI (${reason}) — arka arkaya ${consecutiveBlocks}. blok, ${retryInSec} sn boyunca istek atılmayacak`,
  );
  return retryInSec;
}

function recordHarvestSuccess() {
  if (consecutiveBlocks > 0 || globalBlockedUntil > 0) {
    console.log(
      `[HARVESTER-TICKETONE] 🟢 Blok sonrası kurtarma başarılı — devre kesici kapatıldı`,
    );
  }
  consecutiveBlocks = 0;
  globalBlockedUntil = 0;
}

function isSecurityBlockHtml(html) {
  if (!html) return false;
  const lower = String(html).toLowerCase();
  if (
    lower.includes("access denied") ||
    lower.includes("error 15") ||
    lower.includes("blocked by our security")
  ) {
    return true;
  }
  if (
    lower.includes("reference #") &&
    lower.includes("edgesuite.net") &&
    !lower.includes("application/configuration")
  ) {
    return true;
  }
  return false;
}

// Tek sekme kullanıldığı için harvest'ler sırayla yapılır (farklı etkinlikler çakışmasın)
let harvestChain = Promise.resolve();
function runExclusive(fn) {
  const run = harvestChain.then(fn, fn);
  harvestChain = run.catch(() => {});
  return run;
}

// In-memory token cache: { [eventId]: { tokens, _harvestedAt } }
const tokenCache = {};

// Per-event concurrency mutex: Map<eventId, Promise>
const activeHarvestPromises = new Map();

// ── Browser state ─────────────────────────────────────────────────────
let browser = null;
let page = null;

/**
 * Browser'ı başlatır. Zaten çalışıyorsa mevcut instance'ı döndürür.
 */
async function ensureBrowser() {
  if (browser && page) {
    try {
      // Browser hâlâ aktif mi kontrol et
      await page.evaluate(() => true);
      return { browser, page };
    } catch {
      console.log("[HARVESTER-TICKETONE] ⚠️ Mevcut browser bağlantısı kopmuş, yeniden başlatılıyor...");
      browser = null;
      page = null;
    }
  }

  console.log("[HARVESTER-TICKETONE] 🌐 Chromium başlatılıyor...");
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
      console.log(`[HARVESTER-TICKETONE] 📐 Chrome penceresi konumlandırıldı: ${left},${top} (${width}x${height})`);
    } catch (e) {
      console.warn(`[HARVESTER-TICKETONE] ⚠️ Window bounds ayarlanamadı: ${e.message}`);
    }
  }

  const ua = await page.evaluate(() => navigator.userAgent);
  console.log(`[HARVESTER-TICKETONE] ✅ Browser aktif — UA: ${ua.substring(0, 60)}...`);

  return { browser, page };
}

/**
 * Event sayfasına navigate edip token'ları harvest eder.
 * Mevcut persistent page kullanılır (yeni tab açılmaz — focus çalınmaz).
 * Cross-contamination, harvest sonunda about:blank'e navigate edilerek önlenir.
 */
async function harvestTokens(eventUrl, { isRecoveryProbe = false } = {}) {
  const { page: harvestPage } = await ensureBrowser();
  const start = Date.now();
  const userAgent = await harvestPage.evaluate(() => navigator.userAgent);

  // Navigasyonlar arası minimum bekleme (Akamai hız limitini tetiklememek için)
  const elapsedSinceNav = Date.now() - lastNavigationAt;
  const targetGap = MIN_NAV_GAP_MS + Math.floor(Math.random() * NAV_JITTER_MS);
  if (lastNavigationAt > 0 && elapsedSinceNav < targetGap) {
    await new Promise((r) => setTimeout(r, targetGap - elapsedSinceNav));
  }
  lastNavigationAt = Date.now();

  const targetUrl = String(eventUrl || "").split("#")[0];
  const eventIdMatch = targetUrl.match(/[-/](\d{6,})\/?(?:\?|$)/);
  const expectedEventId = eventIdMatch ? eventIdMatch[1] : null;

  // Blok sonrası ilk kurtarma denemesinde derin linke soğuk dalmak yerine anasayfayı ziyaret et
  if (isRecoveryProbe) {
    console.log(
      `[HARVESTER-TICKETONE] 🔄 Blok sonrası kurtarma denemesi — önce ticketone.it anasayfa ısıtılıyor...`,
    );
    try {
      await harvestPage.goto("https://www.ticketone.it/", {
        waitUntil: "domcontentloaded",
        timeout: 30000,
      });
      await new Promise((r) => setTimeout(r, 4000));
      const warmHtml = await harvestPage.content().catch(() => "");
      if (isSecurityBlockHtml(warmHtml)) {
        throw new SecurityBlockError("TicketOne anasayfası Access Denied / güvenlik bloğu döndürdü");
      }
    } catch (warmErr) {
      if (warmErr?.isSecurityBlock) throw warmErr;
    }
  }

  // Event sayfasına git
  console.log(`[HARVESTER-TICKETONE] 🧭 Navigating: ${targetUrl}`);
  try {
    await harvestPage.goto(targetUrl, { waitUntil: "networkidle2", timeout: 60000 });
  } catch (navErr) {
    console.warn(`[HARVESTER-TICKETONE] ⚠️ Navigasyon hatası (non-fatal): ${navErr.message}`);
  }
  await new Promise((r) => setTimeout(r, 3000));

  // Erken güvenlik bloğu kontrolü — blokluysa tab/cookie beklemeden ANINDA dur
  let earlyHtml = "";
  try {
    earlyHtml = await harvestPage.content();
    if (isSecurityBlockHtml(earlyHtml)) {
      throw new SecurityBlockError("TicketOne sayfası Access Denied / güvenlik bloğu döndürdü");
    }
  } catch (err) {
    if (err?.isSecurityBlock) throw err;
  }

  // Cookie consent — "Accetta tutti i Cookie" veya İngilizce /en/ eşdeğeri
  try {
    const clicked = await harvestPage.evaluate(() => {
      const otBtn = document.querySelector("#onetrust-accept-btn-handler");
      if (otBtn) { otBtn.click(); return "onetrust"; }
      const cmpBtn = document.querySelector("#cmpbntyestxt, .cmpboxbtnyes");
      if (cmpBtn) { cmpBtn.click(); return "cmp"; }
      const buttons = Array.from(document.querySelectorAll("button, a, span"));
      const acceptBtn = buttons.find((el) => {
        const txt = (el.textContent || "").trim();
        return (
          txt.includes("Accetta tutti i Cookie") ||
          txt.includes("Accetta tutti i cookie") ||
          txt.includes("Accept All Cookies") ||
          txt === "Accept all" ||
          txt === "Accetta"
        );
      });
      if (acceptBtn) { acceptBtn.click(); return "text-match"; }
      return null;
    });
    if (clicked) {
      console.log(`[HARVESTER-TICKETONE] 🍪 Cookie consent tıklandı (${clicked})`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  } catch (err) {
    console.warn(`[HARVESTER-TICKETONE] ⚠️ Cookie consent hatası: ${err.message}`);
  }

  // Koltuk haritası kapalıysa (tükenmiş / haritasız etkinlik) seatmapOptions hiç oluşmaz:
  // sekme tıklama ve 60 sn'lik beklemeyi atla, doğrudan lite mode'a geç.
  // Öte yandan seatmapOptions zaten SSR HTML içinde mevcutsa tıklamaya/beklemeye gerek yok!
  let seatmapDisabled = false;
  let earlySeatmap = null;
  try {
    earlyHtml = await harvestPage.content();
    if (isSecurityBlockHtml(earlyHtml)) {
      throw new SecurityBlockError("TicketOne güvenlik bloğu (Access Denied)");
    }
    earlySeatmap = parseSeatmapOptions(earlyHtml);
    if (earlySeatmap && earlySeatmap.mappingUrl) {
      console.log(`[HARVESTER-TICKETONE] ⚡ seatmapOptions SSR HTML'de hazır (evId: ${earlySeatmap.evId}) — tab tıklama atlandı`);
    } else if (parseSeatmapEnabled(earlyHtml) === false) {
      seatmapDisabled = true;
      console.log(`[HARVESTER-TICKETONE] ℹ️ Koltuk haritası kapalı (isSeatmapEnabled=false) — beklemeden lite mode`);
    }
  } catch (err) {
    if (err?.isSecurityBlock) throw err;
  }

  // "Scelta in pianta" (veya /en/ üzerinde "Select on map" / "Choose on map") tab'ını tıkla
  let tabClicked = false;
  if (!seatmapDisabled && !(earlySeatmap && earlySeatmap.mappingUrl)) try {
    const tabSelector = 'a[data-qa="seatmapTab"]';
    let clicked = false;
    try {
      await harvestPage.waitForSelector(tabSelector, { timeout: 5000 });
      await harvestPage.click(tabSelector);
      clicked = true;
      console.log(`[HARVESTER-TICKETONE] 🗺️ "Scelta in pianta" tab tıklandı (selector)`);
    } catch {
      try {
        const textResult = await Promise.race([
          harvestPage.evaluate(() => {
            const tabRegex = /scelta\s+in\s+pianta|choose\s+on\s+map|select\s+on\s+map/i;
            const candidates = document.querySelectorAll(
              '.tabs a, .tab-nav a, [role="tab"], [data-qa*="Tab"], nav a, .event-tabs a'
            );
            for (const el of candidates) {
              if (tabRegex.test(el.textContent || "")) {
                el.click();
                return "clicked";
              }
            }
            const anchors = document.querySelectorAll("a");
            for (const el of anchors) {
              if (tabRegex.test(el.textContent || "")) {
                el.click();
                return "clicked";
              }
            }
            return "not_found";
          }),
          new Promise((r) => setTimeout(() => r("timeout"), 5000)),
        ]);
        if (textResult === "clicked") {
          clicked = true;
          console.log(`[HARVESTER-TICKETONE] 🗺️ Seatmap tab tıklandı (text-match)`);
        }
      } catch { /* ignore */ }
    }
    if (!clicked) {
      console.log(`[HARVESTER-TICKETONE] ℹ️ Seatmap tab bulunamadı veya zaten aktif`);
    }
    tabClicked = clicked;
    // Seatmap JS'in yüklenmesi için bekle (sekme yoksa yüklenecek bir şey de yok)
    if (clicked) await new Promise((r) => setTimeout(r, 5000));
  } catch (err) {
    console.warn(`[HARVESTER-TICKETONE] ⚠️ Tab tıklama hatası: ${err.message}`);
  }

  // seatmapOptions için poll
  // Sekme tıklandıysa harita JS'i için 60 sn'ye kadar beklenir. Sekme sayfada hiç yoksa
  // (tükenmiş / haritasız etkinlik) seatmapOptions gelmeyecektir: kısa bir kontrol yeterli.
  const maxPollTimeMs = (seatmapDisabled || (earlySeatmap && earlySeatmap.mappingUrl)) ? 0 : tabClicked ? 60 * 1000 : 10 * 1000;
  const pollIntervalMs = 2000;
  const pollStart = Date.now();
  let html = earlyHtml || "";
  let seatmapOptions = earlySeatmap || null;

  while (Date.now() - pollStart < maxPollTimeMs) {
    html = await harvestPage.content().catch(() => "");

    // Güvenlik bloğu kontrolü — çerez silip yeniden deneme YOK (Akamai'yi kızdırır), anında dur
    if (isSecurityBlockHtml(html)) {
      throw new SecurityBlockError("TicketOne güvenlik bloğu (Access Denied)");
    }

    seatmapOptions = parseSeatmapOptions(html);
    if (seatmapOptions && seatmapOptions.mappingUrl) {
      console.log(`[HARVESTER-TICKETONE] ✅ seatmapOptions bulundu! (evId: ${seatmapOptions.evId})`);
      break;
    }

    await new Promise((r) => setTimeout(r, pollIntervalMs));
  }

  // Lite mode fallback
  if (!seatmapOptions || !seatmapOptions.mappingUrl) {
    if (!html) html = await harvestPage.content().catch(() => "");

    if (isSecurityBlockHtml(html)) {
      throw new SecurityBlockError("TicketOne güvenlik bloğu (Access Denied)");
    }

    const currentUrl = harvestPage.url() || "";
    const onTargetSite =
      currentUrl.includes("ticketone.it") &&
      (!expectedEventId || currentUrl.includes(expectedEventId) || currentUrl.includes("event"));

    const metadata = parseEventMetadata(html);
    const priceCategories = parsePriceData(html);

    // Güvenlik bloğu veya eksik sayfa kontrolü — boş/yanlış sayfa ise cache'leme
    const isBlocked =
      !onTargetSite ||
      (!metadata?.eventName && !metadata?.eventLocation && priceCategories.length === 0);
    if (isBlocked) {
      throw new Error("Sayfa güvenlik tarafından engellendi — veri çıkarılamadı");
    }

    console.warn(`[HARVESTER-TICKETONE] ⚠️ seatmapOptions bulunamadı — LITE MODE aktif`);
    const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
    console.log(`[HARVESTER-TICKETONE] 🔄 Lite mode token'ları ${elapsedSec}s'de hazır (${priceCategories.length} kategori)`);

    return {
      seatmapOptions: null,
      seatMapHandlerUrl: null,
      metadata,
      priceCategories,
      userAgent,
      eventUrl,
      liteMode: true,
    };
  }

  // Full mode — metadata ve fiyat kategorilerini parse et
  const metadata = parseEventMetadata(html);
  const priceCategories = parsePriceData(html);

  const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
  console.log(`[HARVESTER-TICKETONE] 🎉 Token'lar ${elapsedSec}s'de harvest edildi (${priceCategories.length} fiyat kategorisi)`);

  return {
    seatmapOptions,
    metadata,
    priceCategories,
    userAgent,
    eventUrl,
  };
}

// ── Express Proxy Sunucusu ────────────────────────────────────────────

async function main() {
  console.log(`\n${"═".repeat(70)}`);
  console.log("🎟️  TICKETONE Harvester Proxy (Port 3849)");
  console.log(`${"═".repeat(70)}\n`);

  // Browser'ı önceden başlat
  await ensureBrowser();

  const app = express();

  let proxyStats = {
    totalRequests: 0,
    successfulRequests: 0,
    failedRequests: 0,
    startedAt: Date.now(),
  };

  // ── GET /health ────────────────────────────────────────────────────
  app.get("/health", async (_req, res) => {
    try {
      const alive = browser && page;
      let pageUrl = "unknown";
      try { pageUrl = page?.url() || "unknown"; } catch { /* ignore */ }
      res.json({
        status: alive ? "ok" : "degraded",
        browserAlive: !!alive,
        pageUrl: pageUrl.substring(0, 80),
        cacheSize: Object.keys(tokenCache).length,
        globalBlock: getGlobalBlockInfo(),
        stats: proxyStats,
        uptime: Math.round((Date.now() - proxyStats.startedAt) / 1000),
      });
    } catch (e) {
      res.status(502).json({ status: "error", error: e.message });
    }
  });

  // ── POST /api/reset-block ──────────────────────────────────────────
  app.post("/api/reset-block", (_req, res) => {
    globalBlockedUntil = 0;
    consecutiveBlocks = 0;
    probeInFlight = false;
    console.log("[HARVESTER-TICKETONE] 🔓 Global devre kesici manuel sıfırlandı");
    res.json({ success: true, globalBlock: getGlobalBlockInfo() });
  });

  // ── GET /api/tokens ────────────────────────────────────────────────
  app.get("/api/tokens", async (req, res) => {
    const { eventUrl, forceRefresh } = req.query;
    const shouldForceRefresh = forceRefresh === "true";
    proxyStats.totalRequests++;

    if (!eventUrl) {
      res.status(400).json({ success: false, error: "eventUrl query parametresi eksik" });
      return;
    }

    // eventId çıkar
    const eventIdMatch = eventUrl.match(/[-/](\d{6,})\/?(?:\?|$|#)/);
    const eventId = eventIdMatch ? eventIdMatch[1] : "unknown";

    // Cache kontrol (global blok aktifken bile taze önbellekten dön)
    const cached = tokenCache[eventId];
    const cacheLimit = cached?.tokens?.liteMode ? LITE_CACHE_AGE_MS : MAX_CACHE_AGE_MS;
    if (!shouldForceRefresh && cached && Date.now() - cached._harvestedAt < cacheLimit) {
      console.log(`[HARVESTER-TICKETONE] 📦 Cache hit — event ${eventId} (age: ${Math.round((Date.now() - cached._harvestedAt) / 1000)}s)`);
      proxyStats.successfulRequests++;
      res.json({ success: true, tokens: cached.tokens, cached: true });
      return;
    }

    // Per-event concurrency mutex
    const existing = activeHarvestPromises.get(eventId);
    if (existing) {
      console.log(`[HARVESTER-TICKETONE] ⏳ Event ${eventId} zaten harvest ediliyor, bekleniyor...`);
      try {
        const tokens = await existing;
        proxyStats.successfulRequests++;
        res.json({ success: true, tokens, cached: false });
      } catch (err) {
        proxyStats.failedRequests++;
        if (err?.isSecurityBlock) {
          const info = getGlobalBlockInfo();
          res.status(503).json({
            success: false,
            blocked: true,
            retryInSec: info.retryInSec || 180,
            error: err.message,
          });
        } else {
          res.status(500).json({ success: false, error: err.message });
        }
      }
      return;
    }

    // Global Akamai devre kesici kontrolü (soğuma bitmeden yeni tarayıcı isteği ATMA)
    const blockInfo = getGlobalBlockInfo();
    if (blockInfo.active) {
      proxyStats.failedRequests++;
      res.status(503).json({
        success: false,
        blocked: true,
        retryInSec: blockInfo.retryInSec,
        error: `TicketOne güvenlik bloğu (Access Denied) — ${blockInfo.retryInSec} sn soğumada`,
      });
      return;
    }

    if (blockInfo.probeInFlight) {
      proxyStats.failedRequests++;
      res.status(503).json({
        success: false,
        blocked: true,
        retryInSec: 15,
        error: "TicketOne blok sonrası kurtarma denemesi sürüyor — kısa süre sonra tekrar deneyin",
      });
      return;
    }

    const isRecoveryProbe = consecutiveBlocks > 0;
    if (isRecoveryProbe) {
      probeInFlight = true;
    }

    // Harvest başlat
    const harvestPromise = (async () => {
      try {
        const tokens = await runExclusive(() =>
          harvestTokens(eventUrl, { isRecoveryProbe }),
        );
        recordHarvestSuccess();
        tokenCache[eventId] = { tokens, _harvestedAt: Date.now() };
        return tokens;
      } catch (err) {
        if (err?.isSecurityBlock) {
          tripGlobalBlock(err.message);
        }
        throw err;
      } finally {
        if (isRecoveryProbe) {
          probeInFlight = false;
        }
        activeHarvestPromises.delete(eventId);
      }
    })();

    activeHarvestPromises.set(eventId, harvestPromise);

    try {
      const tokens = await harvestPromise;
      proxyStats.successfulRequests++;
      res.json({ success: true, tokens, cached: false });
    } catch (err) {
      proxyStats.failedRequests++;
      console.error(`[HARVESTER-TICKETONE] ❌ Harvest hatası: ${err.message}`);
      if (err?.isSecurityBlock) {
        const info = getGlobalBlockInfo();
        res.status(503).json({
          success: false,
          blocked: true,
          retryInSec: info.retryInSec,
          error: err.message,
        });
      } else {
        res.status(500).json({ success: false, error: err.message });
      }
    }
  });

  await ensureBrowser();

  app.listen(PROXY_PORT, () => {
    console.log(`[HARVESTER-TICKETONE] 🚀 Proxy sunucusu Port ${PROXY_PORT} üzerinde dinliyor`);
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
  console.error(`[HARVESTER-TICKETONE] ❌ Başlatma hatası: ${err.message}`);
  process.exit(1);
});
