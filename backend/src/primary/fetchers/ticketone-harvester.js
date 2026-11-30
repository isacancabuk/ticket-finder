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
import { createQueueProxyGuard } from "../utils/queueProxyGuard.js";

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
  } catch {
    // ignore
  }
}

// Eventim v7 imzalı URL'leri canlıda 24+ saat çalışır; 6 saatte bir yenileme yeterli
const MAX_CACHE_AGE_MS = 6 * 60 * 60 * 1000;
// Lite mode (haritasız / tükenmiş etkinlik): HTML taraması sayfa-içi fetch ile ~350ms sürer
const LITE_CACHE_AGE_MS =
  (Number(process.env.TICKETONE_LITE_CACHE_MIN) || 8) * 60 * 1000;
const NAV_JITTER_MS = Number(process.env.TICKETONE_NAV_JITTER_MS) || 2000;

function createGuard() {
  return createQueueProxyGuard({
    baseGapMs: Number(process.env.TICKETONE_MIN_GAP_MS) || 8000,
    maxGapMs: Number(process.env.TICKETONE_MAX_GAP_MS) || 45000,
    gapIncreaseFactor: 1.5,
    gapDecreaseStepMs: 1500,
    successesPerDecrease: 3,
    eventCooldownBaseMs: 60 * 1000,
    eventCooldownMaxMs: 10 * 60 * 1000,
    globalDistinctThreshold: 2,
    globalConsecutiveThreshold: 2,
    globalWindowMs: 5 * 60 * 1000,
    globalCooldownBaseMs:
      Number(process.env.TICKETONE_GLOBAL_COOLDOWN_BASE_MS) || 3 * 60 * 1000,
    globalCooldownMaxMs:
      Number(process.env.TICKETONE_GLOBAL_COOLDOWN_MAX_MS) || 15 * 60 * 1000,
    probeEventCooldownMs: 15 * 60 * 1000,
    halfOpenDistinctFailThreshold: 2,
  });
}

let guard = createGuard();
let lastNavigationAt = 0;

// Tek sekme kullanıldığı için harvest'ler sırayla yapılır
let harvestChain = Promise.resolve();
function runExclusive(fn) {
  const run = harvestChain.then(fn, fn);
  harvestChain = run.catch(() => {});
  return run;
}

const tokenCache = {}; // eventId -> { tokens, _harvestedAt }
const activeHarvestPromises = new Map();

// ── Browser state ─────────────────────────────────────────────────────
let browser = null;
let page = null;

class SecurityBlockError extends Error {
  constructor(message = "TicketOne güvenlik bloğu (Access Denied)") {
    super(message);
    this.name = "SecurityBlockError";
    this.isSecurityBlock = true;
  }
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

async function ensureBrowser() {
  if (browser && page) {
    try {
      await page.evaluate(() => true);
      return { browser, page };
    } catch {
      console.log(
        "[HARVESTER-TICKETONE] ⚠️ Mevcut browser bağlantısı kopmuş, yeniden başlatılıyor...",
      );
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
      const [width, height] = process.env.CHROME_WINDOW_SIZE
        .split(",")
        .map(Number);
      const session = await page.target().createCDPSession();
      const { windowId } = await session.send("Browser.getWindowForTarget");
      await session.send("Browser.setWindowBounds", {
        windowId,
        bounds: { left, top, width, height, windowState: "normal" },
      });
      await session.detach();
      console.log(
        `[HARVESTER-TICKETONE] 📐 Chrome penceresi konumlandırıldı: ${left},${top} (${width}x${height})`,
      );
    } catch (e) {
      console.warn(
        `[HARVESTER-TICKETONE] ⚠️ Window bounds ayarlanamadı: ${e.message}`,
      );
    }
  }

  const ua = await page.evaluate(() => navigator.userAgent);
  console.log(
    `[HARVESTER-TICKETONE] ✅ Browser aktif — UA: ${ua.substring(0, 60)}...`,
  );

  return { browser, page };
}

async function acceptCookieConsent(activePage) {
  try {
    const clicked = await activePage.evaluate(() => {
      const otBtn = document.querySelector("#onetrust-accept-btn-handler");
      if (otBtn) {
        otBtn.click();
        return "onetrust";
      }
      const cmpBtn = document.querySelector("#cmpbntyestxt, .cmpboxbtnyes");
      if (cmpBtn) {
        cmpBtn.click();
        return "cmp";
      }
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
      if (acceptBtn) {
        acceptBtn.click();
        return "text-match";
      }
      return null;
    });
    if (clicked) {
      console.log(`[HARVESTER-TICKETONE] 🍪 Cookie consent tıklandı (${clicked})`);
      await new Promise((r) => setTimeout(r, 1500));
    }
  } catch {
    // non-fatal
  }
}

async function ensureTicketOneOrigin(activePage, { forceWarm = false } = {}) {
  const curUrl = activePage.url() || "";
  let needsWarm = forceWarm || !curUrl.startsWith("https://www.ticketone.it");
  if (!needsWarm) {
    const curHtml = await activePage.content().catch(() => "");
    if (isSecurityBlockHtml(curHtml)) {
      needsWarm = true;
    }
  }

  if (needsWarm) {
    console.log(
      `[HARVESTER-TICKETONE] 🔄 ticketone.it anasayfa oturumu ısıtılıyor...`,
    );
    await activePage
      .goto("https://www.ticketone.it/", {
        waitUntil: "networkidle2",
        timeout: 45000,
      })
      .catch(() => {});
    await new Promise((r) => setTimeout(r, 2500));
    await acceptCookieConsent(activePage);
    const warmHtml = await activePage.content().catch(() => "");
    if (isSecurityBlockHtml(warmHtml)) {
      throw new SecurityBlockError(
        "TicketOne anasayfası Access Denied / güvenlik bloğu döndürdü",
      );
    }
    // Akamai _abck / bm_sz telemetri çerezinin oturması için kısa bekleme
    await new Promise((r) => setTimeout(r, 1500));
  }
}

async function fetchEventHtmlInBrowser(activePage, targetUrl) {
  const parsed = new URL(targetUrl);
  const relPath = `${parsed.pathname}${parsed.search}`;

  return activePage.evaluate(async (pathAndQuery) => {
    const res = await fetch(pathAndQuery, {
      method: "GET",
      credentials: "same-origin",
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });
    const html = await res.text();
    return { status: res.status, ok: res.ok, url: res.url, html };
  }, relPath);
}

/**
 * Fallback: bazı nadir etkinliklerde `seatmapOptions` SSR HTML içinde değil,
 * "Scelta in pianta" sekmesine tıklandığında JS ile yüklenir.
 */
async function harvestViaFullNavigation(
  harvestPage,
  targetUrl,
  expectedEventId,
  userAgent,
  start,
) {
  console.log(`[HARVESTER-TICKETONE] 🧭 Full navigation fallback: ${targetUrl}`);
  try {
    await harvestPage.goto(targetUrl, {
      waitUntil: "networkidle2",
      timeout: 60000,
    });
  } catch (navErr) {
    console.warn(
      `[HARVESTER-TICKETONE] ⚠️ Navigasyon hatası (non-fatal): ${navErr.message}`,
    );
  }
  await new Promise((r) => setTimeout(r, 2500));

  let html = await harvestPage.content().catch(() => "");
  if (isSecurityBlockHtml(html)) {
    throw new SecurityBlockError(
      "TicketOne sayfası Access Denied / güvenlik bloğu döndürdü",
    );
  }

  await acceptCookieConsent(harvestPage);
  html = await harvestPage.content().catch(() => "");
  if (isSecurityBlockHtml(html)) {
    throw new SecurityBlockError("TicketOne güvenlik bloğu (Access Denied)");
  }

  let seatmapOptions = parseSeatmapOptions(html);
  const seatmapDisabled = parseSeatmapEnabled(html) === false;

  if (!seatmapDisabled && (!seatmapOptions || !seatmapOptions.mappingUrl)) {
    const clicked = await harvestPage
      .evaluate(() => {
        const direct = document.querySelector('a[data-qa="seatmapTab"]');
        if (direct) {
          direct.click();
          return "selector";
        }
        const tabRegex = /scelta\s+in\s+pianta|choose\s+on\s+map|select\s+on\s+map/i;
        const candidates = document.querySelectorAll(
          '.tabs a, .tab-nav a, [role="tab"], [data-qa*="Tab"], nav a, .event-tabs a',
        );
        for (const el of candidates) {
          if (tabRegex.test(el.textContent || "")) {
            el.click();
            return "text-match";
          }
        }
        return null;
      })
      .catch(() => null);

    if (clicked) {
      console.log(
        `[HARVESTER-TICKETONE] 🗺️ Seatmap tab tıklandı (${clicked})`,
      );
      const pollStart = Date.now();
      while (Date.now() - pollStart < 30000) {
        await new Promise((r) => setTimeout(r, 2000));
        html = await harvestPage.content().catch(() => "");
        if (isSecurityBlockHtml(html)) {
          throw new SecurityBlockError("TicketOne güvenlik bloğu (Access Denied)");
        }
        seatmapOptions = parseSeatmapOptions(html);
        if (seatmapOptions && seatmapOptions.mappingUrl) break;
      }
    }
  }

  const currentUrl = harvestPage.url() || "";
  const onTargetSite =
    currentUrl.includes("ticketone.it") &&
    (!expectedEventId || currentUrl.includes(expectedEventId) || currentUrl.includes("event"));

  const metadata = parseEventMetadata(html);
  const priceCategories = parsePriceData(html);

  if (!seatmapOptions || !seatmapOptions.mappingUrl) {
    if (
      !onTargetSite ||
      (!metadata?.eventName && !metadata?.eventLocation && priceCategories.length === 0)
    ) {
      throw new Error("Sayfa güvenlik tarafından engellendi — veri çıkarılamadı");
    }

    const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
    console.log(
      `[HARVESTER-TICKETONE] 🔄 Lite mode token'ları ${elapsedSec}s'de hazır (${priceCategories.length} kategori)`,
    );
    return {
      seatmapOptions: null,
      metadata,
      priceCategories,
      userAgent,
      eventUrl: targetUrl,
      liteMode: true,
    };
  }

  const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
  console.log(
    `[HARVESTER-TICKETONE] 🎉 Token'lar ${elapsedSec}s'de harvest edildi (${priceCategories.length} fiyat kategorisi)`,
  );
  return {
    seatmapOptions,
    metadata,
    priceCategories,
    userAgent,
    eventUrl: targetUrl,
  };
}

/**
 * Etkinlik verilerini sıcak `ticketone.it` sekmesi içinden hafif same-origin
 * SSR `fetch()` ile toplar (tam Chrome navigasyonu + tab tıklama olmadan).
 * Sadece JS ile yüklenen nadir seatmap sekmelerinde full navigasyona düşer.
 */
async function harvestTokens(eventUrl, { isRecoveryProbe = false } = {}) {
  const { page: harvestPage } = await ensureBrowser();
  const start = Date.now();
  const userAgent = await harvestPage.evaluate(() => navigator.userAgent);

  // AIMD uyarlamalı hız sınırı + jitter
  const elapsedSinceNav = Date.now() - lastNavigationAt;
  const targetGap =
    guard.getCurrentGapMs() + Math.floor(Math.random() * NAV_JITTER_MS);
  if (lastNavigationAt > 0 && elapsedSinceNav < targetGap) {
    await new Promise((r) => setTimeout(r, targetGap - elapsedSinceNav));
  }
  lastNavigationAt = Date.now();

  const targetUrl = String(eventUrl || "").split("#")[0];
  const eventIdMatch = targetUrl.match(/[-/](\d{6,})\/?(?:\?|$)/);
  const expectedEventId = eventIdMatch ? eventIdMatch[1] : null;

  await ensureTicketOneOrigin(harvestPage, { forceWarm: isRecoveryProbe });

  console.log(`[HARVESTER-TICKETONE] ⚡ SSR fetch: ${targetUrl}`);
  let fetched;
  try {
    fetched = await fetchEventHtmlInBrowser(harvestPage, targetUrl);
  } catch (err) {
    console.warn(
      `[HARVESTER-TICKETONE] ⚠️ Same-origin fetch hatası (${err.message}) — full navigasyon deneniyor`,
    );
    return harvestViaFullNavigation(
      harvestPage,
      targetUrl,
      expectedEventId,
      userAgent,
      start,
    );
  }

  const html = fetched?.html || "";
  if (
    fetched?.status === 403 ||
    fetched?.status === 429 ||
    isSecurityBlockHtml(html) ||
    (html.length > 0 && html.length < 30000 && !html.includes("application/configuration"))
  ) {
    throw new SecurityBlockError(
      `TicketOne sayfası Access Denied / güvenlik doğrulaması (HTTP ${fetched?.status || 403}, ${html.length}B) döndürdü`,
    );
  }

  const seatmapOptions = parseSeatmapOptions(html);
  const seatmapEnabled = parseSeatmapEnabled(html);
  const metadata = parseEventMetadata(html);
  const priceCategories = parsePriceData(html);

  // Full Mode: seatmapOptions SSR HTML'de hazır
  if (seatmapOptions && seatmapOptions.mappingUrl) {
    const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
    console.log(
      `[HARVESTER-TICKETONE] 🎉 SSR ile ${elapsedSec}s'de harvest edildi (${priceCategories.length} kategori, evId=${seatmapOptions.evId})`,
    );
    return {
      seatmapOptions,
      metadata,
      priceCategories,
      userAgent,
      eventUrl,
    };
  }

  const hasSeatmapTab = html.includes('data-qa="seatmapTab"');

  // Lite Mode: koltuk haritası kapalı veya harita sekmesi yok + kategori/metadata ayrıştırıldı
  if (
    seatmapEnabled === false ||
    (!hasSeatmapTab && (priceCategories.length > 0 || metadata?.eventName))
  ) {
    const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
    console.log(
      `[HARVESTER-TICKETONE] 🔄 SSR Lite mode ${elapsedSec}s'de hazır (${priceCategories.length} kategori)`,
    );
    return {
      seatmapOptions: null,
      metadata,
      priceCategories,
      userAgent,
      eventUrl,
      liteMode: true,
    };
  }

  // Nadir durum: seatmapTab var ama seatmapOptions ilk HTML'de yok -> lazy load olabilir
  if (hasSeatmapTab) {
    return harvestViaFullNavigation(
      harvestPage,
      targetUrl,
      expectedEventId,
      userAgent,
      start,
    );
  }

  throw new Error("Sayfa güvenlik tarafından engellendi — veri çıkarılamadı");
}

// ── Express Proxy Sunucusu ────────────────────────────────────────────

async function main() {
  console.log(`\n${"═".repeat(70)}`);
  console.log("🎟️  TICKETONE Harvester Proxy (Port 3849)");
  console.log(`${"═".repeat(70)}\n`);

  await ensureBrowser();
  // Başlangıçta anasayfayı ve Akamai oturum çerezlerini ısıt (ilk istek soğuk düşmesin)
  try {
    await ensureTicketOneOrigin(page, { forceWarm: true });
    console.log("[HARVESTER-TICKETONE] ✅ Anasayfa oturumu ısıtıldı");
  } catch (warmErr) {
    console.warn(`[HARVESTER-TICKETONE] ⚠️ Başlangıç ısıtması uyarısı: ${warmErr.message}`);
  }

  const app = express();

  const proxyStats = {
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
      try {
        pageUrl = page?.url() || "unknown";
      } catch {
        // ignore
      }
      const snap = guard.getSnapshot();
      res.json({
        status: alive ? "ok" : "degraded",
        browserAlive: !!alive,
        pageUrl: pageUrl.substring(0, 80),
        cacheSize: Object.keys(tokenCache).length,
        globalBlock: snap.globalBlock,
        pacing: snap.pacing,
        recent: snap.recent,
        blockedEvents: snap.blockedEvents,
        stats: proxyStats,
        uptime: Math.round((Date.now() - proxyStats.startedAt) / 1000),
      });
    } catch (e) {
      res.status(502).json({ status: "error", error: e.message });
    }
  });

  // ── POST /api/reset-block ──────────────────────────────────────────
  app.post("/api/reset-block", (_req, res) => {
    guard = createGuard();
    console.log("[HARVESTER-TICKETONE] 🔓 Devre kesici ve cooldown manuel sıfırlandı");
    res.json({ success: true, ...guard.getSnapshot() });
  });

  // ── GET /api/tokens ────────────────────────────────────────────────
  app.get("/api/tokens", async (req, res) => {
    const { eventUrl, forceRefresh } = req.query;
    const shouldForceRefresh = forceRefresh === "true";
    proxyStats.totalRequests++;

    if (!eventUrl) {
      res
        .status(400)
        .json({ success: false, error: "eventUrl query parametresi eksik" });
      return;
    }

    const eventIdMatch = String(eventUrl).match(/[-/](\d{6,})\/?(?:\?|$|#)/);
    const eventId = eventIdMatch ? eventIdMatch[1] : "unknown";

    // Cache kontrolü
    const cached = tokenCache[eventId];
    const cacheLimit = cached?.tokens?.liteMode
      ? LITE_CACHE_AGE_MS
      : MAX_CACHE_AGE_MS;
    if (
      !shouldForceRefresh &&
      cached &&
      Date.now() - cached._harvestedAt < cacheLimit
    ) {
      proxyStats.successfulRequests++;
      res.json({ success: true, tokens: cached.tokens, cached: true });
      return;
    }

    // Per-event concurrency mutex
    const existing = activeHarvestPromises.get(eventId);
    if (existing) {
      try {
        const tokens = await existing;
        proxyStats.successfulRequests++;
        res.json({ success: true, tokens, cached: false });
      } catch (err) {
        proxyStats.failedRequests++;
        if (err?.isSecurityBlock) {
          const blk = err._blockInfo;
          res.status(503).json({
            success: false,
            blocked: true,
            globalCooldown: Boolean(blk?.globalTriggered),
            retryInSec: blk?.retryInSec || 180,
            error: err.message,
          });
        } else {
          res.status(500).json({ success: false, error: err.message });
        }
      }
      return;
    }

    // QueueProxyGuard: global + per-event cooldown + half-open probe kilidi
    const acq = guard.acquire(eventId);
    if (acq.blocked) {
      proxyStats.failedRequests++;
      res.status(503).json({
        success: false,
        blocked: true,
        globalCooldown: Boolean(acq.result.globalCooldown),
        retryInSec: acq.result.retryInSec,
        error: acq.result.message,
      });
      return;
    }

    const isProbe = Boolean(acq.isProbe);

    const harvestPromise = (async () => {
      try {
        const tokens = await runExclusive(() =>
          harvestTokens(eventUrl, { isRecoveryProbe: isProbe }),
        );
        const rec = guard.recordSuccess(eventId, isProbe);
        if (rec.recoveredFromGlobal) {
          console.log(
            `[HARVESTER-TICKETONE] 🟢 Global blok sonrası kurtarma başarılı (pacing=${rec.gapMs}ms)`,
          );
        }
        tokenCache[eventId] = { tokens, _harvestedAt: Date.now() };
        return tokens;
      } catch (err) {
        if (err?.isSecurityBlock) {
          const blk = guard.recordBlock(eventId, isProbe);
          err._blockInfo = blk;
          console.error(
            `[HARVESTER-TICKETONE] 🛑 Güvenlik bloğu (event=${eventId}, eventStreak=${blk.eventStreak}, ` +
              `globalTriggered=${blk.globalTriggered}, retryIn=${blk.retryInSec}s, gap=${blk.gapMs}ms)`,
          );
        } else {
          guard.recordOther(isProbe);
        }
        throw err;
      } finally {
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
        const blk = err._blockInfo;
        res.status(503).json({
          success: false,
          blocked: true,
          globalCooldown: Boolean(blk?.globalTriggered),
          retryInSec: blk?.retryInSec || 180,
          error: err.message,
        });
      } else {
        res.status(500).json({ success: false, error: err.message });
      }
    }
  });

  app.listen(PROXY_PORT, () => {
    console.log(
      `[HARVESTER-TICKETONE] 🚀 Proxy sunucusu Port ${PROXY_PORT} üzerinde dinliyor`,
    );
  });

  const cleanup = async () => {
    try {
      if (browser) await browser.close();
    } catch {
      // ignore
    }
    process.exit(0);
  };
  process.on("SIGINT", cleanup);
  process.on("SIGTERM", cleanup);
}

main().catch((err) => {
  console.error(`[HARVESTER-TICKETONE] ❌ Başlatma hatası: ${err.message}`);
  process.exit(1);
});
