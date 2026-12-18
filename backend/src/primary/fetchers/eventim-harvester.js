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
import {
  getEventimPortalInfo,
  parseSeeTicketsHtml,
} from "../utils/seeticketsParser.js";
import { createQueueProxyGuard } from "../utils/queueProxyGuard.js";
import {
  EVENTIM_HARVESTER_DEFAULTS,
  buildEventimGuardOptions,
  normalizeEventimPortalKey,
  isEventimLiteTokens,
  shouldWarmEventimOrigin,
  computeRemainingGapMs,
  isEventimSecurityBlockHtml as isSecurityBlockHtml,
} from "../utils/eventimHarvesterPolicy.js";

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

const MAX_CACHE_AGE_MS = 6 * 60 * 60 * 1000;
const LITE_CACHE_AGE_MS =
  (Number(process.env.EVENTIM_LITE_CACHE_MIN) ||
    EVENTIM_HARVESTER_DEFAULTS.liteCacheMin) *
  60 *
  1000;
const SEETICKETS_CACHE_AGE_MS =
  (Number(process.env.EVENTIM_SEETICKETS_CACHE_MIN) ||
    EVENTIM_HARVESTER_DEFAULTS.seeticketsCacheMin) *
  60 *
  1000;
const RESALE_CACHE_TTL_MS =
  (Number(process.env.EVENTIM_RESALE_CACHE_SEC) ||
    EVENTIM_HARVESTER_DEFAULTS.resaleCacheSec) * 1000;
const NAV_JITTER_MS =
  Number(process.env.EVENTIM_NAV_JITTER_MS) ||
  EVENTIM_HARVESTER_DEFAULTS.navJitterMs;
const POST_NAV_SETTLE_MS =
  Number(process.env.EVENTIM_POST_NAV_SETTLE_MS) ||
  EVENTIM_HARVESTER_DEFAULTS.postNavSettleMs;

const KNOWN_PORTALS = ["DE", "UK", "SEETICKETS"];

const ALLOWED_ORIGINS = new Set([
  "https://www.eventim.de",
  "https://www.eventim.co.uk",
  "https://tickets.eventim.co.uk",
  "https://www.seetickets.com",
]);

function normalizeAllowedOrigin(origin) {
  if (!origin) return "https://www.eventim.de";
  try {
    const o = new URL(origin).origin;
    if (ALLOWED_ORIGINS.has(o)) return o;
  } catch {}
  return "https://www.eventim.de";
}

const portalGuards = new Map();
const portalLastNavAt = new Map();
const portalLastWarmAt = new Map();

function getPortalGuard(portalKey) {
  const key = normalizeEventimPortalKey(portalKey);
  let guard = portalGuards.get(key);
  if (!guard) {
    guard = createQueueProxyGuard(buildEventimGuardOptions(process.env));
    portalGuards.set(key, guard);
  }
  return guard;
}

function getAllPortalSnapshots() {
  const keys = new Set([...KNOWN_PORTALS, ...portalGuards.keys()]);
  const portals = {};
  for (const k of keys) {
    portals[k] = getPortalGuard(k).getSnapshot();
  }
  return portals;
}

function summarizeGlobalBlock(portals) {
  let active = false;
  let maxRetryInSec = 0;
  let maxStreak = 0;
  let probeInFlight = false;
  for (const snap of Object.values(portals)) {
    const gb = snap?.globalBlock;
    if (!gb) continue;
    if (gb.active) {
      active = true;
      if (gb.retryInSec > maxRetryInSec) maxRetryInSec = gb.retryInSec;
    }
    if (gb.streak > maxStreak) maxStreak = gb.streak;
    if (gb.probeInFlight) probeInFlight = true;
  }
  return {
    active,
    retryInSec: maxRetryInSec,
    streak: maxStreak,
    probeInFlight,
  };
}

class SecurityBlockError extends Error {
  constructor(message = "Eventim güvenlik bloğu (Access Denied)") {
    super(message);
    this.name = "SecurityBlockError";
    this.isSecurityBlock = true;
  }
}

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
const originPages = new Map();
const managedPages = new Set();
let creatingManagedTab = 0;

async function isPageAlive(p) {
  if (!p || p.isClosed()) return false;
  try {
    await p.evaluate(() => true);
    return true;
  } catch {
    return false;
  }
}

async function cleanupUnmanagedTabs(activeBrowser) {
  if (!activeBrowser) return;
  try {
    const pages = await activeBrowser.pages();
    for (const p of pages) {
      if (!p.isClosed() && !managedPages.has(p)) {
        await p.close().catch(() => {});
      }
    }
  } catch {
    // ignore
  }
}

async function ensureBrowser() {
  if (browser && page) {
    try {
      await page.evaluate(() => true);
      return { browser, page };
    } catch {
      console.log(
        "[HARVESTER-EVENTIM] ⚠️ Mevcut browser bağlantısı kopmuş, yeniden başlatılıyor...",
      );
      try {
        await browser.close();
      } catch {
        // ignore
      }
      browser = null;
      page = null;
      originPages.clear();
      managedPages.clear();
    }
  }

  console.log("[HARVESTER-EVENTIM] 🌐 Chromium başlatılıyor...");
  clearCrashState(ISOLATED_SESSION_DIR);
  const windowPos = process.env.CHROME_WINDOW_POS || "-2400,-2400";
  const args = [
    "--test-type",
    "--no-first-run",
    "--no-default-browser-check",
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
    turnstile: false,
    args,
  });

  browser = result.browser;
  page = result.page;
  originPages.clear();
  managedPages.clear();
  managedPages.add(page);

  browser.on("targetcreated", async (target) => {
    if (target.type() !== "page") return;
    if (creatingManagedTab > 0) return;
    const extraPage = await target.page().catch(() => null);
    if (extraPage && !extraPage.isClosed() && !managedPages.has(extraPage)) {
      await extraPage.close().catch(() => {});
    }
  });

  await cleanupUnmanagedTabs(browser);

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

async function ensureOriginPage(targetOrigin) {
  const safeOrigin = normalizeAllowedOrigin(targetOrigin);
  const { browser: activeBrowser, page: basePage } = await ensureBrowser();

  const existing = originPages.get(safeOrigin);
  if (existing && (await isPageAlive(existing))) {
    page = existing;
    return existing;
  }
  if (existing) {
    originPages.delete(safeOrigin);
    managedPages.delete(existing);
  }

  const baseOwned = Array.from(originPages.values()).some((p) => p === basePage);
  if (!baseOwned && (await isPageAlive(basePage))) {
    managedPages.add(basePage);
    originPages.set(safeOrigin, basePage);
    page = basePage;
    return basePage;
  }

  creatingManagedTab++;
  try {
    const newPage = await activeBrowser.newPage();
    managedPages.add(newPage);
    originPages.set(safeOrigin, newPage);
    page = newPage;
    console.log(`[HARVESTER-EVENTIM] 🗂️ ${safeOrigin} için izole sekme açıldı`);
    return newPage;
  } finally {
    creatingManagedTab = Math.max(0, creatingManagedTab - 1);
  }
}

async function recreateOriginPage(targetOrigin) {
  const safeOrigin = normalizeAllowedOrigin(targetOrigin);
  const { browser: activeBrowser } = await ensureBrowser();
  const oldPage = originPages.get(safeOrigin) || null;

  let newPage;
  creatingManagedTab++;
  try {
    newPage = await activeBrowser.newPage();
    managedPages.add(newPage);
    originPages.set(safeOrigin, newPage);
    if (!page || page === oldPage || page.isClosed()) {
      page = newPage;
    }
  } finally {
    creatingManagedTab = Math.max(0, creatingManagedTab - 1);
  }

  if (oldPage && oldPage !== newPage) {
    managedPages.delete(oldPage);
    await oldPage.close().catch(() => {});
  }

  console.log(
    `[HARVESTER-EVENTIM] ♻️ ${safeOrigin} için taze sekme açıldı (çerezler korundu)`,
  );
  return newPage;
}

async function ensureEventimOrigin(
  activePage,
  targetOrigin = "https://www.eventim.de",
  { forceWarm = false, isRecoveryProbe = false, portalKey = null } = {},
) {
  const safeOrigin = normalizeAllowedOrigin(targetOrigin);
  const pKey = normalizeEventimPortalKey(portalKey || safeOrigin);
  const curUrl = activePage.url() || "";

  let currentHtmlBlocked = false;
  if (!forceWarm && curUrl.startsWith(safeOrigin)) {
    const curHtml = await activePage.content().catch(() => "");
    currentHtmlBlocked = isSecurityBlockHtml(curHtml);
  }

  const needsWarm = shouldWarmEventimOrigin({
    forceWarm,
    isRecoveryProbe,
    currentUrl: curUrl,
    targetOrigin: safeOrigin,
    currentHtmlBlocked,
    lastWarmAt: portalLastWarmAt.get(pKey) || 0,
    now: Date.now(),
  });

  if (needsWarm) {
    console.log(
      `[HARVESTER-EVENTIM] 🔄 [${pKey}] ${safeOrigin} oturumu ısıtılıyor...`,
    );
    await activePage
      .goto(`${safeOrigin}/`, {
        waitUntil: "networkidle2",
        timeout: 35000,
      })
      .catch(() => {});
    portalLastWarmAt.set(pKey, Date.now());
    await new Promise((r) => setTimeout(r, 2500));
    await acceptCookieConsent(activePage);
    const warmHtml = await activePage.content().catch(() => "");
    if (isSecurityBlockHtml(warmHtml)) {
      throw new SecurityBlockError(
        "Portal anasayfası Access Denied / güvenlik bloğu döndürdü",
      );
    }
    await new Promise((r) => setTimeout(r, 2500));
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
        if (!dlName && (item.event_name || item.event_title || item.item_name)) {
          dlName = item.event_name || item.event_title || item.item_name;
        }
        if (
          !dlVenue &&
          (item.event_venue_name || item.event_venue || item.venue_name || item.item_venue)
        ) {
          dlVenue =
            item.event_venue_name || item.event_venue || item.venue_name || item.item_venue;
        }
        if (
          !dlCity &&
          (item.event_city_name || item.event_city || item.venue_city || item.item_town)
        ) {
          dlCity =
            item.event_city_name || item.event_city || item.venue_city || item.item_town;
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
        /(?:Mo\.|Di\.|Mi\.|Do\.|Fr\.|Sa\.|So\.|Mon\.|Tue\.|Wed\.|Thu\.|Fri\.|Sat\.|Sun\.|Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\s*(\d{1,2}[./]\d{1,2}[./]\d{4})/i,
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

async function extractSeeTicketsDomData(activePage) {
  try {
    return await activePage.evaluate(() => {
      let dlName = null;
      let dlVenue = null;
      let dlTown = null;
      let dlDate = null;
      const dl = Array.isArray(window.dataLayer) ? window.dataLayer : [];
      for (const item of dl) {
        if (!item || typeof item !== "object") continue;
        const src = item.ecommerce?.items?.[0] || item;
        if (!dlName && (src.item_name || item.event_name)) {
          dlName = src.item_name || item.event_name;
        }
        if (!dlVenue && (src.item_venue || item.item_venue || item.event_venue)) {
          dlVenue = src.item_venue || item.item_venue || item.event_venue;
        }
        if (!dlTown && (src.item_town || item.item_town)) {
          dlTown = src.item_town || item.item_town;
        }
        if (!dlDate && (src.event_date || item.event_date)) {
          dlDate = src.event_date || item.event_date;
        }
      }

      const inputName = document.querySelector("#Event_Name")?.value?.trim() || null;
      const inputStarts = document.querySelector("#Event_Starts")?.value?.trim() || null;

      const rows = Array.from(document.querySelectorAll("div.v2-price-row")).map((rowEl) => {
        const priceType = rowEl.getAttribute("data-pricetype") || null;
        const globalId =
          rowEl.getAttribute("data-priceGlobalId") ||
          rowEl.getAttribute("data-priceglobalid") ||
          null;
        const title = rowEl.querySelector(".v2-price-row__price h4, h4")?.textContent?.trim() || null;
        const qtySel = rowEl.querySelector("select.qty-sel");
        const statusEl = rowEl.querySelector(".v2-price-status");
        const statusText = statusEl ? statusEl.textContent.trim() : null;

        let priceCents = null;
        const tp = qtySel?.getAttribute("data-ticket-price");
        if (tp) {
          const v = parseFloat(tp.replace(/,/g, ""));
          if (Number.isFinite(v) && v > 0) priceCents = Math.round(v * 100);
        }

        let maxQuantity = 0;
        if (qtySel) {
          const mq =
            qtySel.getAttribute("data-max-quantity") || qtySel.getAttribute("data-max-sell");
          if (mq && /^\d+$/.test(mq)) {
            maxQuantity = parseInt(mq, 10);
          } else {
            for (const opt of Array.from(qtySel.options || [])) {
              const n = parseInt(opt.value, 10);
              if (n > maxQuantity) maxQuantity = n;
            }
          }
        }

        const selBlocks = rowEl.querySelector("select.sel-blocks");
        const blocks = [];
        if (selBlocks) {
          for (const opt of Array.from(selBlocks.options || [])) {
            const val = (opt.value || "").trim();
            const label = (opt.textContent || "").trim();
            if (!val || /^best\s*available$/i.test(label)) continue;
            const ident = val.split("@")[0].trim() || null;
            blocks.push({ blockIdentifier: ident, label });
          }
        } else {
          // Single-block rows are rewritten by eventim.js from <select> to <text>
          const textBlockEl = rowEl.querySelector(".v2-price-seat-block text");
          const label = (textBlockEl?.textContent || "").trim();
          if (label) {
            const ident = label.split(/\s+-\s+/)[0].trim() || null;
            blocks.push({ blockIdentifier: ident, label });
          }
        }

        return {
          priceType,
          globalId,
          title,
          priceCents,
          available: Boolean(qtySel) && maxQuantity > 0 && !statusText,
          statusText,
          maxQuantity,
          blocks,
        };
      });

      const scriptEl = Array.from(document.scripts || []).find((s) =>
        (s.textContent || "").includes("priceSeatBlockData"),
      );

      return {
        eventName: dlName || inputName || null,
        venue: dlVenue || null,
        town: dlTown || null,
        eventDate: dlDate || inputStarts || null,
        priceSeatBlockData:
          typeof window.priceSeatBlockData !== "undefined" &&
          Array.isArray(window.priceSeatBlockData)
            ? window.priceSeatBlockData
            : null,
        priceSeatBlockScript: scriptEl ? scriptEl.textContent : null,
        rows,
      };
    });
  } catch {
    return null;
  }
}

async function acceptCookieConsent(activePage) {
  try {
    const clicked = await activePage.evaluate(() => {
      const otBtn = document.querySelector("#onetrust-accept-btn-handler");
      if (otBtn) {
        otBtn.click();
        return "onetrust";
      }
      const cmpYes = document.querySelector("#cmpbntyestxt, .cmpboxbtnyes");
      if (cmpYes) {
        cmpYes.click();
        return "cmp";
      }
      const buttons = Array.from(document.querySelectorAll('button, [role="button"]'));
      const acceptBtn = buttons.find((el) => {
        const txt = (el.textContent || "").trim();
        return (
          txt === "Alle akzeptieren" ||
          txt === "Einverstanden" ||
          txt === "Akzeptieren" ||
          txt === "Accept All Cookies" ||
          txt === "Accept all cookies" ||
          txt === "Accept All" ||
          txt === "Accept all" ||
          txt === "Accept"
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

async function harvestTokens(
  eventUrl,
  { isRecoveryProbe = false, portalKey = null, globalStreak = 0 } = {},
) {
  const portalInfo = getEventimPortalInfo(eventUrl);
  const effectivePortalKey = normalizeEventimPortalKey(
    portalKey || portalInfo.portal,
  );
  const portalGuard = getPortalGuard(effectivePortalKey);
  const start = Date.now();

  const remainingGapMs = computeRemainingGapMs({
    lastNavigationAt: portalLastNavAt.get(effectivePortalKey) || 0,
    now: Date.now(),
    currentGapMs: portalGuard.getCurrentGapMs(),
    jitterMs: Math.floor(Math.random() * NAV_JITTER_MS),
  });
  if (remainingGapMs > 0) {
    await new Promise((r) => setTimeout(r, remainingGapMs));
  }

  const targetUrl = String(eventUrl || "").split("#")[0];
  const eventIdMatch = targetUrl.match(/[-/](\d{5,})\/?(?:\?|$)/);
  const eventId = eventIdMatch ? eventIdMatch[1] : null;

  try {
    const harvestPage =
      isRecoveryProbe && globalStreak >= 2
        ? await recreateOriginPage(portalInfo.origin)
        : await ensureOriginPage(portalInfo.origin);
    const userAgent = await harvestPage.evaluate(() => navigator.userAgent);

    await cleanupUnmanagedTabs(browser);
    await ensureEventimOrigin(harvestPage, portalInfo.origin, {
      isRecoveryProbe,
      portalKey: effectivePortalKey,
    });

    // ── Branch A: See Tickets UK v2 SSR Engine ───────────────────────────
    if (portalInfo.engine === "seetickets") {
      console.log(`[HARVESTER-EVENTIM] 🧭 Navigating (SeeTickets UK): ${targetUrl}`);
      const navRes = await harvestPage
        .goto(targetUrl, {
          waitUntil: "domcontentloaded",
          timeout: 45000,
        })
        .catch((navErr) => {
          console.warn(
            `[HARVESTER-EVENTIM] ⚠️ SeeTickets navigasyon hatası (non-fatal): ${navErr.message}`,
          );
          return null;
        });
      const navStatus = navRes?.status() || null;
      if (navStatus === 403 || navStatus === 429) {
        throw new SecurityBlockError(
          `SeeTickets güvenlik bloğu (HTTP ${navStatus})`,
        );
      }

    // Wait briefly for full DOM/inline JS settle or block detection
    const settleDeadline = Date.now() + 8000;
    while (Date.now() < settleDeadline) {
      const ready = await harvestPage
        .evaluate(() => {
          const text = (document.body?.innerText || "").toLowerCase();
          if (
            text.includes("unusual traffic detected") ||
            text.includes("access denied") ||
            text.includes("request blocked")
          ) {
            return "blocked";
          }
          if (
            document.readyState !== "loading" &&
            (document.querySelector(".v2-price-row") || document.querySelector(".v2-price-status"))
          ) {
            return "ready";
          }
          return null;
        })
        .catch(() => null);

      if (ready === "blocked") {
        throw new SecurityBlockError("SeeTickets güvenlik bloğu (Access Denied / Unusual Traffic)");
      }
      if (ready === "ready") {
        await new Promise((r) => setTimeout(r, 500));
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }

    await acceptCookieConsent(harvestPage);

    const html = await harvestPage.content().catch(() => "");
    if (isSecurityBlockHtml(html)) {
      throw new SecurityBlockError("SeeTickets güvenlik bloğu (Access Denied)");
    }

    const domData = await extractSeeTicketsDomData(harvestPage);
    const seeTicketsData = parseSeeTicketsHtml(html, domData);

    if (
      (!seeTicketsData.rows || seeTicketsData.rows.length === 0) &&
      !seeTicketsData.metadata?.eventName
    ) {
      throw new Error(
        "SeeTickets sayfasından etkinlik / bilet verisi çıkarılamadı",
      );
    }

    const totalBlocks = (seeTicketsData.rows || []).reduce(
      (sum, r) => sum + (r.blocks?.length || 0),
      0,
    );
    const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
    console.log(
      `[HARVESTER-EVENTIM] 🎫 SeeTickets SSR ${elapsedSec}s'de hazır (${seeTicketsData.rows.length} satır, ${totalBlocks} blok, places=${seeTicketsData.placesCount})`,
    );

    return {
      engine: "seetickets",
      portal: portalInfo.portal,
      origin: portalInfo.origin,
      seeTicketsData,
      metadata: seeTicketsData.metadata,
      userAgent,
      eventUrl: targetUrl,
      liteMode: true,
    };
  }

  // ── Branch B: CTS Eventim (eventim.de & eventim.co.uk) ──────────────
  let capturedResaleOffers = null;
  const platformId = portalInfo.platformId || 1;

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
          resaleCache.set(`${platformId}:${eventId}`, {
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
    console.log(`[HARVESTER-EVENTIM] 🧭 Navigating (${portalInfo.portal}): ${targetUrl}`);
    const navRes = await harvestPage
      .goto(targetUrl, {
        waitUntil: "networkidle2",
        timeout: 60000,
      })
      .catch((navErr) => {
        console.warn(
          `[HARVESTER-EVENTIM] ⚠️ Navigasyon hatası (non-fatal): ${navErr.message}`,
        );
        return null;
      });
    const navStatus = navRes?.status() || null;
    if (navStatus === 403 || navStatus === 429) {
      throw new SecurityBlockError(
        `Eventim sayfası Access Denied / güvenlik bloğu (HTTP ${navStatus}) döndürdü`,
      );
    }
    await new Promise((r) => setTimeout(r, POST_NAV_SETTLE_MS));

    let earlyHtml = "";
    try {
      earlyHtml = await harvestPage.content();
      if (isSecurityBlockHtml(earlyHtml)) {
        throw new SecurityBlockError("Eventim sayfası Access Denied / güvenlik bloğu döndürdü");
      }
    } catch (err) {
      if (err?.isSecurityBlock) throw err;
    }

    await acceptCookieConsent(harvestPage);

    const domMeta = await extractDomMetadata(harvestPage);
    let earlySeatmap = null;
    let seatmapDisabled = false;

    try {
      earlyHtml = await harvestPage.content();
      if (isSecurityBlockHtml(earlyHtml)) {
        throw new SecurityBlockError("Eventim güvenlik bloğu (Access Denied)");
      }
      earlySeatmap = parseEventimSeatmapOptions(earlyHtml);
      if (earlySeatmap && earlySeatmap.mappingUrl) {
        console.log(
          `[HARVESTER-EVENTIM] ⚡ seatmapOptions SSR HTML'de hazır (evId: ${earlySeatmap.evId}, resaleWidget=${Boolean(earlySeatmap.fromResaleWidget)})`,
        );
      } else if (parseEventimSeatmapEnabled(earlyHtml) === false) {
        seatmapDisabled = true;
        console.log(
          `[HARVESTER-EVENTIM] ℹ️ Koltuk haritası kapalı (isSeatmapEnabled=false) — lite mode`,
        );
      }
    } catch (err) {
      if (err?.isSecurityBlock) throw err;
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
                  if (/saalplanbuchung|seating\s*plan|select\s*seats/i.test(el.textContent || "")) {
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
          console.log(`[HARVESTER-EVENTIM] 🗺️ Seatmap tab tıklandı`);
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

    while (Date.now() - pollStart < maxPollMs) {
      html = await harvestPage.content().catch(() => "");
      if (isSecurityBlockHtml(html)) {
        throw new SecurityBlockError("Eventim güvenlik bloğu (Access Denied)");
      }

      seatmapOptions = parseEventimSeatmapOptions(html);
      if (seatmapOptions && seatmapOptions.mappingUrl) {
        break;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }

    if (!html) html = await harvestPage.content().catch(() => "");
    if (isSecurityBlockHtml(html)) {
      throw new SecurityBlockError("Eventim güvenlik bloğu (Access Denied)");
    }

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
        engine: "cts",
        portal: portalInfo.portal,
        platformId,
        origin: portalInfo.origin,
        seatmapOptions: null,
        metadata,
        priceCategories,
        resaleOffers: capturedResaleOffers,
        userAgent,
        eventUrl: targetUrl,
        liteMode: true,
      };
    }

    const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
    console.log(
      `[HARVESTER-EVENTIM] 🎉 Token'lar ${elapsedSec}s'de harvest edildi (${priceCategories.length} fiyat kategorisi)`,
    );

    return {
      engine: "cts",
      portal: portalInfo.portal,
      platformId,
      origin: portalInfo.origin,
      seatmapOptions,
      metadata,
      priceCategories,
      resaleOffers: capturedResaleOffers,
      userAgent,
      eventUrl: targetUrl,
      liteMode: false,
    };
  } finally {
    harvestPage.off("response", onResponse);
  }
  } finally {
    portalLastNavAt.set(effectivePortalKey, Date.now());
  }
}

async function fetchInBrowserJson(url, extraHeaders = {}, origin = "https://www.eventim.de") {
  const safeOrigin = normalizeAllowedOrigin(origin);
  const portalKey = normalizeEventimPortalKey(safeOrigin);
  const activePage = await ensureOriginPage(safeOrigin);
  await ensureEventimOrigin(activePage, safeOrigin, { portalKey });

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
  console.log("🎪  EVENTIM (DE / UK / SeeTickets) Harvester Proxy (Port 3855)");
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
      const portals = getAllPortalSnapshots();
      res.json({
        status: alive ? "ok" : "degraded",
        browserAlive: !!alive,
        pageUrl: pageUrl.substring(0, 80),
        originTabs: Array.from(originPages.keys()),
        cacheSize: Object.keys(tokenCache).length,
        resaleCacheSize: resaleCache.size,
        portals,
        globalBlock: summarizeGlobalBlock(portals),
        stats: proxyStats,
        uptime: Math.round((Date.now() - proxyStats.startedAt) / 1000),
      });
    } catch (e) {
      res.status(502).json({ status: "error", error: e.message });
    }
  });

  app.post("/api/reset-block", (_req, res) => {
    portalGuards.clear();
    portalLastWarmAt.clear();
    console.log("[HARVESTER-EVENTIM] 🔓 Tüm portal devre kesicileri manuel sıfırlandı");
    const portals = getAllPortalSnapshots();
    res.json({ success: true, portals, globalBlock: summarizeGlobalBlock(portals) });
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

    const portalInfo = getEventimPortalInfo(eventUrl);
    const portalKey = normalizeEventimPortalKey(portalInfo.portal);
    const eventIdMatch = String(eventUrl).match(/[-/](\d{5,})\/?(?:\?|$|#)/);
    const eventId = eventIdMatch ? eventIdMatch[1] : "unknown";
    const cacheKey = `${portalInfo.portal}:${eventId}`;

    const cached = tokenCache[cacheKey];
    const cacheLimit =
      cached?.tokens?.engine === "seetickets"
        ? SEETICKETS_CACHE_AGE_MS
        : isEventimLiteTokens(cached?.tokens)
          ? LITE_CACHE_AGE_MS
          : MAX_CACHE_AGE_MS;
    if (!shouldForceRefresh && cached && Date.now() - cached._harvestedAt < cacheLimit) {
      proxyStats.successfulRequests++;
      res.json({ success: true, tokens: cached.tokens, cached: true });
      return;
    }

    const existing = activeHarvestPromises.get(cacheKey);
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
            portal: portalKey,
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

    const portalGuard = getPortalGuard(portalKey);
    const acq = portalGuard.acquire(eventId);
    if (acq.blocked) {
      proxyStats.failedRequests++;
      res.status(503).json({
        success: false,
        blocked: true,
        portal: portalKey,
        globalCooldown: Boolean(acq.result.globalCooldown),
        retryInSec: acq.result.retryInSec,
        error: `[${portalKey}] ${acq.result.message}`,
      });
      return;
    }

    const isProbe = Boolean(acq.isProbe);
    const snapBefore = portalGuard.getSnapshot();
    const globalStreakBefore = snapBefore.globalBlock?.streak || 0;

    const harvestPromise = (async () => {
      try {
        const tokens = await runExclusive(() =>
          harvestTokens(eventUrl, {
            isRecoveryProbe: isProbe,
            portalKey,
            globalStreak: globalStreakBefore,
          }),
        );
        const rec = portalGuard.recordSuccess(eventId, isProbe);
        if (rec.recoveredFromGlobal) {
          console.log(
            `[HARVESTER-EVENTIM] 🟢 [${portalKey}] Global blok sonrası kurtarma başarılı (pacing=${rec.gapMs}ms)`,
          );
        }
        tokenCache[cacheKey] = { tokens, _harvestedAt: Date.now() };
        return tokens;
      } catch (err) {
        if (err?.isSecurityBlock) {
          const blk = portalGuard.recordBlock(eventId, isProbe);
          err._blockInfo = blk;
          console.error(
            `[HARVESTER-EVENTIM] 🛑 [${portalKey}] Güvenlik bloğu (event=${eventId}, eventStreak=${blk.eventStreak}, ` +
              `globalTriggered=${blk.globalTriggered}, retryIn=${blk.retryInSec}s, gap=${blk.gapMs}ms)`,
          );
        } else {
          portalGuard.recordOther(isProbe);
        }
        throw err;
      } finally {
        activeHarvestPromises.delete(cacheKey);
      }
    })();

    activeHarvestPromises.set(cacheKey, harvestPromise);

    try {
      const tokens = await harvestPromise;
      proxyStats.successfulRequests++;
      res.json({ success: true, tokens, cached: false });
    } catch (err) {
      proxyStats.failedRequests++;
      console.error(`[HARVESTER-EVENTIM] ❌ Harvest hatası: ${err.message}`);
      if (err?.isSecurityBlock) {
        const blk = err._blockInfo;
        res.status(503).json({
          success: false,
          blocked: true,
          portal: portalKey,
          globalCooldown: Boolean(blk?.globalTriggered),
          retryInSec: blk?.retryInSec || 180,
          error: err.message,
        });
      } else {
        res.status(500).json({ success: false, error: err.message });
      }
    }
  });

  app.get("/api/resale", async (req, res) => {
    const eventId = String(req.query.eventId || "").trim();
    const platformId = String(req.query.platformId || "1").trim();
    const defaultOrigin =
      platformId === "5" ? "https://www.eventim.co.uk" : "https://www.eventim.de";
    const origin = normalizeAllowedOrigin(req.query.origin || defaultOrigin);
    const portalKey = normalizeEventimPortalKey(origin);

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

    const blockSnap = getPortalGuard(portalKey).getSnapshot();
    if (blockSnap.globalBlock?.active) {
      res.status(503).json({
        success: false,
        blocked: true,
        portal: portalKey,
        globalCooldown: true,
        retryInSec: blockSnap.globalBlock.retryInSec,
        error: `[${portalKey}] Eventim güvenlik bloğu — ${blockSnap.globalBlock.retryInSec} sn soğumada`,
      });
      return;
    }

    try {
      const targetUrl = `https://api-cloud.eventim.com/ecom/resale/offer-listing/prd/api/v4/platforms/${platformId}/events/${eventId}/offers`;
      const result = await runExclusive(() => fetchInBrowserJson(targetUrl, {}, origin));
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
    const origin = normalizeAllowedOrigin(req.query.origin || "https://www.eventim.de");
    const portalKey = normalizeEventimPortalKey(origin);
    if (
      !targetUrl.startsWith("https://public-api.eventim.com/") &&
      !targetUrl.startsWith("https://api-cloud.eventim.com/")
    ) {
      res.status(400).json({ success: false, error: "Allowlist dışı URL" });
      return;
    }

    const blockSnap = getPortalGuard(portalKey).getSnapshot();
    if (blockSnap.globalBlock?.active) {
      res.status(503).json({
        success: false,
        blocked: true,
        portal: portalKey,
        globalCooldown: true,
        retryInSec: blockSnap.globalBlock.retryInSec,
        error: `[${portalKey}] Eventim güvenlik bloğu — ${blockSnap.globalBlock.retryInSec} sn soğumada`,
      });
      return;
    }

    try {
      const result = await runExclusive(() =>
        fetchInBrowserJson(targetUrl, { "x-version": "7.0.1" }, origin),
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
