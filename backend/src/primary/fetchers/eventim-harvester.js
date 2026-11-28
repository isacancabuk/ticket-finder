import { connect } from "puppeteer-real-browser";
import express from "express";
import path from "path";
import fs from "fs";
import {
  parseEventimSeatmapOptions,
  parseEventimSeatmapEnabled,
  parseEventimMetadata,
  parseEventimPriceData,
} from "../utils/eventimTokenProvider.js";

// ── Konfigürasyon ─────────────────────────────────────────────────────
const PROXY_PORT = 3855;
const ISOLATED_SESSION_DIR = path.resolve("eventim-session-puppeteer");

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

const MAX_CACHE_AGE_MS = 8 * 60 * 1000;
const LITE_CACHE_AGE_MS = 4 * 60 * 1000;
const RESALE_CACHE_TTL_MS = 15 * 1000;

let harvestChain = Promise.resolve();
function runExclusive(fn) {
  const run = harvestChain.then(fn, fn);
  harvestChain = run.catch(() => {});
  return run;
}

const tokenCache = {}; // eventId -> { tokens, _harvestedAt }
const resaleCache = new Map(); // `${platformId}:${eventId}` -> { offers, fetchedAt }
const activeHarvestPromises = new Map();

// ── Browser state ─────────────────────────────────────────────────────
let browser = null;
let page = null;

async function ensureBrowser() {
  if (browser && page) {
    try {
      await page.evaluate(() => true);
      return { browser, page };
    } catch {
      console.log(
        "[HARVESTER-EVENTIM] ⚠️ Mevcut browser bağlantısı kopmuş, yeniden başlatılıyor...",
      );
      browser = null;
      page = null;
    }
  }

  console.log("[HARVESTER-EVENTIM] 🌐 Chromium başlatılıyor...");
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
    } catch (e) {
      console.warn(
        `[HARVESTER-EVENTIM] ⚠️ Window bounds ayarlanamadı: ${e.message}`,
      );
    }
  }

  const ua = await page.evaluate(() => navigator.userAgent);
  console.log(
    `[HARVESTER-EVENTIM] ✅ Browser aktif — UA: ${ua.substring(0, 60)}...`,
  );

  return { browser, page };
}

async function ensureEventimOrigin(activePage) {
  const curUrl = activePage.url() || "";
  if (!curUrl.startsWith("https://www.eventim.de")) {
    await activePage.goto("https://www.eventim.de/", {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    await new Promise((r) => setTimeout(r, 1500));
  }
}

async function extractDomMetadata(activePage) {
  try {
    return await activePage.evaluate(() => {
      const ogTitle =
        document
          .querySelector('meta[property="og:title"]')
          ?.getAttribute("content") || null;

      let dlName = null;
      let dlVenue = null;
      let dlCity = null;
      let dlDate = null;

      const dl = Array.isArray(window.dataLayer) ? window.dataLayer : [];
      for (const item of dl) {
        if (!item || typeof item !== "object") continue;
        if (!dlName && (item.event_name || item.event_title)) {
          dlName = item.event_name || item.event_title;
        }
        if (!dlVenue && (item.event_venue || item.venue_name)) {
          dlVenue = item.event_venue || item.venue_name;
        }
        if (!dlCity && (item.event_city || item.venue_city)) {
          dlCity = item.event_city || item.venue_city;
        }
        if (!dlDate && (item.event_date || item.event_start_date)) {
          dlDate = item.event_date || item.event_start_date;
        }
      }

      const h1Text =
        document.querySelector("h1")?.textContent?.trim() || null;

      const bodyText = document.body?.innerText || "";
      let domDate = null;
      const dateMatch = bodyText.match(
        /(?:Mo\.|Di\.|Mi\.|Do\.|Fr\.|Sa\.|So\.|Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag),?\s*(\d{1,2}\.\d{1,2}\.\d{4})/i,
      );
      if (dateMatch) domDate = dateMatch[1];

      const venueEl =
        document.querySelector('[data-qa="event-venue"], .event-location, .stage-venue')
          ?.textContent?.trim() || null;

      return {
        ogTitle,
        eventName: dlName || h1Text || null,
        eventLocation:
          dlVenue && dlCity
            ? `${dlVenue}, ${dlCity}`
            : dlVenue || venueEl || null,
        eventDate: dlDate || domDate || null,
      };
    });
  } catch {
    return null;
  }
}

async function acceptCookieConsent(activePage) {
  try {
    const clicked = await activePage.evaluate(() => {
      const cmpYes = document.querySelector("#cmpbntyestxt, .cmpboxbtnyes");
      if (cmpYes) {
        cmpYes.click();
        return "cmp";
      }
      const otBtn = document.querySelector("#onetrust-accept-btn-handler");
      if (otBtn) {
        otBtn.click();
        return "onetrust";
      }
      const buttons = Array.from(document.querySelectorAll("button, a, span"));
      const acceptBtn = buttons.find((el) => {
        const txt = (el.textContent || "").trim();
        return (
          txt === "Alle akzeptieren" ||
          txt === "Einverstanden" ||
          txt === "Akzeptieren"
        );
      });
      if (acceptBtn) {
        acceptBtn.click();
        return "text-match";
      }
      return null;
    });
    if (clicked) {
      console.log(`[HARVESTER-EVENTIM] 🍪 Cookie consent tıklandı (${clicked})`);
      await new Promise((r) => setTimeout(r, 1500));
    }
  } catch {
    // non-fatal
  }
}

async function harvestTokens(eventUrl) {
  const { page: harvestPage } = await ensureBrowser();
  const start = Date.now();
  const userAgent = await harvestPage.evaluate(() => navigator.userAgent);

  const targetUrl = String(eventUrl || "").split("#")[0];
  const eventIdMatch = targetUrl.match(/[-/](\d{6,})\/?(?:\?|$)/);
  const eventId = eventIdMatch ? eventIdMatch[1] : null;

  let capturedResaleOffers = null;

  const onResponse = async (res) => {
    try {
      const url = res.url();
      if (
        eventId &&
        url.includes("api-cloud.eventim.com") &&
        url.includes(`/events/${eventId}/offers`) &&
        res.status() === 200
      ) {
        const json = await res.json().catch(() => null);
        if (Array.isArray(json)) {
          capturedResaleOffers = json;
          resaleCache.set(`1:${eventId}`, {
            offers: json,
            fetchedAt: Date.now(),
          });
        }
      }
    } catch {
      // ignore response parse errors
    }
  };

  harvestPage.on("response", onResponse);

  try {
    console.log(`[HARVESTER-EVENTIM] 🧭 Navigating: ${targetUrl}`);
    try {
      await harvestPage.goto(targetUrl, {
        waitUntil: "networkidle2",
        timeout: 60000,
      });
    } catch (navErr) {
      console.warn(
        `[HARVESTER-EVENTIM] ⚠️ Navigasyon hatası (non-fatal): ${navErr.message}`,
      );
    }
    await new Promise((r) => setTimeout(r, 2500));

    await acceptCookieConsent(harvestPage);

    const domMeta = await extractDomMetadata(harvestPage);
    let earlyHtml = "";
    let earlySeatmap = null;
    let seatmapDisabled = false;

    try {
      earlyHtml = await harvestPage.content();
      const blockedEarly =
        earlyHtml.includes("Access Denied") ||
        earlyHtml.includes("Error 15") ||
        earlyHtml.includes("blocked by our security");

      if (!blockedEarly) {
        earlySeatmap = parseEventimSeatmapOptions(earlyHtml);
        if (earlySeatmap && earlySeatmap.mappingUrl) {
          console.log(
            `[HARVESTER-EVENTIM] ⚡ seatmapOptions SSR HTML'de hazır (evId: ${earlySeatmap.evId})`,
          );
        } else if (parseEventimSeatmapEnabled(earlyHtml) === false) {
          seatmapDisabled = true;
          console.log(
            `[HARVESTER-EVENTIM] ℹ️ Koltuk haritası kapalı (isSeatmapEnabled=false) — lite mode`,
          );
        }
      }
    } catch {
      // continue
    }

    let tabClicked = false;
    if (!seatmapDisabled && !(earlySeatmap && earlySeatmap.mappingUrl)) {
      try {
        const tabSelector = 'a[data-qa="seatmapTab"]';
        let clicked = false;
        try {
          await harvestPage.waitForSelector(tabSelector, { timeout: 4000 });
          await harvestPage.click(tabSelector);
          clicked = true;
        } catch {
          try {
            const textResult = await Promise.race([
              harvestPage.evaluate(() => {
                const els = document.querySelectorAll("a, button, [role='tab']");
                for (const el of els) {
                  if (/saalplanbuchung/i.test(el.textContent || "")) {
                    el.click();
                    return "clicked";
                  }
                }
                return "not_found";
              }),
              new Promise((r) => setTimeout(() => r("timeout"), 4000)),
            ]);
            if (textResult === "clicked") clicked = true;
          } catch {
            // ignore
          }
        }
        tabClicked = clicked;
        if (clicked) {
          console.log(`[HARVESTER-EVENTIM] 🗺️ "Saalplanbuchung" tab tıklandı`);
          await new Promise((r) => setTimeout(r, 4000));
        }
      } catch {
        // ignore
      }
    }

    const maxPollMs =
      seatmapDisabled || (earlySeatmap && earlySeatmap.mappingUrl)
        ? 0
        : tabClicked
          ? 25000
          : 4000;
    const pollStart = Date.now();
    let html = earlyHtml || "";
    let seatmapOptions = earlySeatmap || null;
    let securityRetries = 0;

    while (Date.now() - pollStart < maxPollMs) {
      html = await harvestPage.content().catch(() => "");
      if (
        html.includes("Access Denied") ||
        html.includes("Error 15") ||
        html.includes("blocked by our security")
      ) {
        securityRetries++;
        if (securityRetries > 2) break;
        console.warn(
          `[HARVESTER-EVENTIM] 🚨 Güvenlik bloğu (deneme ${securityRetries}/2) — çerez temizlenip yenileniyor...`,
        );
        try {
          const client = await harvestPage.createCDPSession();
          await client.send("Network.clearBrowserCookies");
          await client.send("Network.clearBrowserCache");
          await client.detach();
        } catch {
          // ignore
        }
        await new Promise((r) => setTimeout(r, 2000));
        await harvestPage.goto(targetUrl, { waitUntil: "load", timeout: 45000 }).catch(() => {});
        await new Promise((r) => setTimeout(r, 4000));
        continue;
      }

      seatmapOptions = parseEventimSeatmapOptions(html);
      if (seatmapOptions && seatmapOptions.mappingUrl) {
        break;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }

    if (!html) html = await harvestPage.content().catch(() => "");
    const freshDomMeta = (await extractDomMetadata(harvestPage)) || domMeta;
    const metadata = parseEventimMetadata(html, freshDomMeta);
    const priceCategories = parseEventimPriceData(html);

    if (!seatmapOptions || !seatmapOptions.mappingUrl) {
      const isBlocked =
        !metadata?.eventName &&
        !metadata?.eventLocation &&
        priceCategories.length === 0;
      if (isBlocked) {
        throw new Error(
          "Sayfa güvenlik tarafından engellendi — veri çıkarılamadı",
        );
      }

      const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
      console.log(
        `[HARVESTER-EVENTIM] 🔄 Lite mode token'ları ${elapsedSec}s'de hazır (${priceCategories.length} kategori)`,
      );

      return {
        seatmapOptions: null,
        metadata,
        priceCategories,
        resaleOffers: capturedResaleOffers,
        userAgent,
        eventUrl,
        liteMode: true,
      };
    }

    const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
    console.log(
      `[HARVESTER-EVENTIM] 🎉 Token'lar ${elapsedSec}s'de harvest edildi (${priceCategories.length} fiyat kategorisi)`,
    );

    return {
      seatmapOptions,
      metadata,
      priceCategories,
      resaleOffers: capturedResaleOffers,
      userAgent,
      eventUrl,
      liteMode: false,
    };
  } finally {
    harvestPage.off("response", onResponse);
  }
}

async function fetchInBrowserJson(url, extraHeaders = {}) {
  const { page: activePage } = await ensureBrowser();
  await ensureEventimOrigin(activePage);

  return activePage.evaluate(
    async ({ targetUrl, hdrs }) => {
      const res = await fetch(targetUrl, {
        method: "GET",
        headers: {
          Accept: "application/json",
          ...hdrs,
        },
        credentials: "same-origin",
      });
      const text = await res.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
      return { ok: res.ok, status: res.status, data };
    },
    { targetUrl: url, hdrs: extraHeaders },
  );
}

// ── Express Proxy Sunucusu ────────────────────────────────────────────

async function main() {
  console.log(`\n${"═".repeat(70)}`);
  console.log("🎪  EVENTIM DE Harvester Proxy (Port 3855)");
  console.log(`${"═".repeat(70)}\n`);

  await ensureBrowser();

  const app = express();
  const proxyStats = {
    totalRequests: 0,
    successfulRequests: 0,
    failedRequests: 0,
    startedAt: Date.now(),
  };

  app.get("/health", async (_req, res) => {
    try {
      const alive = browser && page;
      let pageUrl = "unknown";
      try {
        pageUrl = page?.url() || "unknown";
      } catch {
        // ignore
      }
      res.json({
        status: alive ? "ok" : "degraded",
        browserAlive: !!alive,
        pageUrl: pageUrl.substring(0, 80),
        cacheSize: Object.keys(tokenCache).length,
        resaleCacheSize: resaleCache.size,
        stats: proxyStats,
        uptime: Math.round((Date.now() - proxyStats.startedAt) / 1000),
      });
    } catch (e) {
      res.status(502).json({ status: "error", error: e.message });
    }
  });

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

    const cached = tokenCache[eventId];
    const cacheLimit = cached?.tokens?.liteMode
      ? LITE_CACHE_AGE_MS
      : MAX_CACHE_AGE_MS;
    if (!shouldForceRefresh && cached && Date.now() - cached._harvestedAt < cacheLimit) {
      proxyStats.successfulRequests++;
      res.json({ success: true, tokens: cached.tokens, cached: true });
      return;
    }

    const existing = activeHarvestPromises.get(eventId);
    if (existing) {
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
      console.error(`[HARVESTER-EVENTIM] ❌ Harvest hatası: ${err.message}`);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.get("/api/resale", async (req, res) => {
    const eventId = String(req.query.eventId || "").trim();
    const platformId = String(req.query.platformId || "1").trim();

    if (!/^\d+$/.test(eventId) || !/^\d+$/.test(platformId)) {
      res.status(400).json({ success: false, error: "Geçersiz eventId/platformId" });
      return;
    }

    const cacheKey = `${platformId}:${eventId}`;
    const cached = resaleCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < RESALE_CACHE_TTL_MS) {
      res.json({ success: true, offers: cached.offers, cached: true });
      return;
    }

    try {
      const targetUrl = `https://api-cloud.eventim.com/ecom/resale/offer-listing/prd/api/v4/platforms/${platformId}/events/${eventId}/offers`;
      const result = await runExclusive(() => fetchInBrowserJson(targetUrl));
      if (!result.ok) {
        res.status(result.status || 502).json({
          success: false,
          error: `Resale API HTTP ${result.status}`,
        });
        return;
      }
      const offers = Array.isArray(result.data) ? result.data : [];
      resaleCache.set(cacheKey, { offers, fetchedAt: Date.now() });
      res.json({ success: true, offers, cached: false });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.get("/api/proxy-json", async (req, res) => {
    const targetUrl = String(req.query.url || "");
    if (
      !targetUrl.startsWith("https://public-api.eventim.com/") &&
      !targetUrl.startsWith("https://api-cloud.eventim.com/")
    ) {
      res.status(400).json({ success: false, error: "Allowlist dışı URL" });
      return;
    }

    try {
      const result = await runExclusive(() =>
        fetchInBrowserJson(targetUrl, { "x-version": "7.0.1" }),
      );
      if (!result.ok) {
        res.status(result.status || 502).json({
          success: false,
          error: `Eventim proxy HTTP ${result.status}`,
        });
        return;
      }
      res.json({ success: true, data: result.data });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.listen(PROXY_PORT, () => {
    console.log(
      `[HARVESTER-EVENTIM] 🚀 Proxy sunucusu Port ${PROXY_PORT} üzerinde dinliyor`,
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
  console.error(`[HARVESTER-EVENTIM] ❌ Başlatma hatası: ${err.message}`);
  process.exit(1);
});
