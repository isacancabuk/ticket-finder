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

// Signature süresi dolma limiti (8 dakika)
const MAX_CACHE_AGE_MS = 8 * 60 * 1000;
// Lite mode (koltuk haritası yok): sayfadaki kategori durumu tek availability kaynağı olduğu
// için kısa tutulur. Client tarafındaki sınırdan (5 dk) kısa olmalı.
const LITE_CACHE_AGE_MS = 4 * 60 * 1000;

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
async function harvestTokens(eventUrl) {
  const { page: harvestPage } = await ensureBrowser();
  const start = Date.now();
  const userAgent = await harvestPage.evaluate(() => navigator.userAgent);

  try {

  const targetUrl = String(eventUrl || "").split("#")[0];

  // Event sayfasına git
  console.log(`[HARVESTER-TICKETONE] 🧭 Navigating: ${targetUrl}`);
  try {
    await harvestPage.goto(targetUrl, { waitUntil: "networkidle2", timeout: 60000 });
  } catch (navErr) {
    console.warn(`[HARVESTER-TICKETONE] ⚠️ Navigasyon hatası (non-fatal): ${navErr.message}`);
  }
  await new Promise((r) => setTimeout(r, 3000));

  // Cookie consent — "Accetta tutti i Cookie"
  try {
    const clicked = await harvestPage.evaluate(() => {
      const otBtn = document.querySelector("#onetrust-accept-btn-handler");
      if (otBtn) { otBtn.click(); return "onetrust"; }
      const buttons = Array.from(document.querySelectorAll("button, a, span"));
      const acceptBtn = buttons.find((el) => {
        const txt = el.textContent || "";
        return txt.includes("Accetta tutti i Cookie") || txt.includes("Accetta tutti i cookie") || txt.includes("Accetta");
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
  let earlyHtml = "";
  let earlySeatmap = null;
  try {
    earlyHtml = await harvestPage.content();
    const blockedEarly = earlyHtml.includes("Access Denied") || earlyHtml.includes("Error 15") || earlyHtml.includes("blocked by our security");
    if (!blockedEarly) {
      earlySeatmap = parseSeatmapOptions(earlyHtml);
      if (earlySeatmap && earlySeatmap.mappingUrl) {
        console.log(`[HARVESTER-TICKETONE] ⚡ seatmapOptions SSR HTML'de hazır (evId: ${earlySeatmap.evId}) — tab tıklama atlandı`);
      } else if (parseSeatmapEnabled(earlyHtml) === false) {
        seatmapDisabled = true;
        console.log(`[HARVESTER-TICKETONE] ℹ️ Koltuk haritası kapalı (isSeatmapEnabled=false) — beklemeden lite mode`);
      }
    }
  } catch { /* normal akışa devam */ }

  // "Scelta in pianta" tab'ını tıkla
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
            const candidates = document.querySelectorAll(
              '.tabs a, .tab-nav a, [role="tab"], [data-qa*="Tab"], nav a, .event-tabs a'
            );
            for (const el of candidates) {
              if (/scelta\s+in\s+pianta/i.test(el.textContent || "")) {
                el.click();
                return "clicked";
              }
            }
            const anchors = document.querySelectorAll("a");
            for (const el of anchors) {
              if (/scelta\s+in\s+pianta/i.test(el.textContent || "")) {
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
          console.log(`[HARVESTER-TICKETONE] 🗺️ "Scelta in pianta" tab tıklandı (text-match)`);
        }
      } catch { /* ignore */ }
    }
    if (!clicked) {
      console.log(`[HARVESTER-TICKETONE] ℹ️ "Scelta in pianta" tab bulunamadı veya zaten aktif`);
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
  let securityBlockRetries = 0;
  const MAX_SECURITY_RETRIES = 2;

  while (Date.now() - pollStart < maxPollTimeMs) {
    html = await harvestPage.content().catch(() => "");

    // Güvenlik bloğu kontrolü
    if (html.includes("Access Denied") || html.includes("Error 15") || html.includes("blocked by our security")) {
      securityBlockRetries++;
      if (securityBlockRetries > MAX_SECURITY_RETRIES) {
        console.error(`[HARVESTER-TICKETONE] 🚫 Kalıcı güvenlik bloğu — ${MAX_SECURITY_RETRIES} deneme sonrası vazgeçiliyor`);
        break;
      }
      console.warn(`[HARVESTER-TICKETONE] 🚨 Güvenlik bloğu (deneme ${securityBlockRetries}/${MAX_SECURITY_RETRIES}). Cookie temizlenip yeniden deneniyor...`);
      try {
        const client = await harvestPage.createCDPSession();
        await client.send("Network.clearBrowserCookies");
        await client.send("Network.clearBrowserCache");
        await client.detach();
      } catch { /* non-fatal */ }
      await new Promise((r) => setTimeout(r, 2000));
      await harvestPage.goto(eventUrl, { waitUntil: "load", timeout: 45000 }).catch(() => {});
      await new Promise((r) => setTimeout(r, 5000));
      continue;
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

    const metadata = parseEventMetadata(html);
    const priceCategories = parsePriceData(html);

    // Güvenlik bloğu kontrolü — boş sayfa ise cache'leme
    const isBlocked = !metadata?.eventName && !metadata?.eventLocation && priceCategories.length === 0;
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

  } finally {
    // Sayfayı temizle — cross-contamination önleme (tab kapatılmaz, aynı tab kalır)
    try { await harvestPage.goto("about:blank", { timeout: 5000 }); } catch { /* non-fatal */ }
  }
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
        stats: proxyStats,
        uptime: Math.round((Date.now() - proxyStats.startedAt) / 1000),
      });
    } catch (e) {
      res.status(502).json({ status: "error", error: e.message });
    }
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

    // Cache kontrol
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
        res.status(500).json({ success: false, error: err.message });
      }
      return;
    }

    // Harvest başlat
    const harvestPromise = (async () => {
      try {
        const tokens = await runExclusive(() => harvestTokens(eventUrl));
        tokenCache[eventId] = { tokens, _harvestedAt: Date.now() };
        return tokens;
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
      res.status(500).json({ success: false, error: err.message });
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
