import { connect } from "puppeteer-real-browser";
import { writeFile, readFile, rename } from "fs/promises";
import { mkdirSync } from "fs";
import express from "express";
import path from "path";

// ── Configuration ─────────────────────────────────────────────────────
const COOKIE_CHECK_INTERVAL_MS = 15 * 1000;    // Check readiness every 15s
const KEEP_ALIVE_BASE_MS = 300 * 1000;          // Keep-alive base: 5min (upgraded from 2.5min)
const KEEP_ALIVE_JITTER_MS = 180 * 1000;        // Keep-alive jitter: up to +3min (so 5–8min)
const MAX_CONSECUTIVE_403 = 3;                  // After this many 403s, navigate back to target

// Proxy server port — MUST differ from Shop proxy (3847)
const PROXY_PORT = 3848;

// Canonical resale ticket-list page.
const RESALE_TARGET_URL =
  "https://fwc26-resale-usd.tickets.fifa.com/secure/selection/event/date/product/10229225515651/contact-advantages/10229997382729/lang/en";

const RESALE_BASE_URL = "https://fwc26-resale-usd.tickets.fifa.com";

// SHA-256 of empty string — stx_advantage_ids uses this when no advantages are selected
const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

// Cookie refresh via HTTP every Nth keep-alive tick (~15-24min)
const COOKIE_REFRESH_EVERY_N_TICKS = 3;

// ── Readiness Check ───────────────────────────────────────────────────
function checkCookieReadiness(cookies) {
  const map = {};
  for (const c of cookies) map[c.name] = c.value;

  const results = {};

  // 1. datadome — anti-bot token
  results.datadome = map.datadome
    ? { ok: true, detail: "present" }
    : { ok: false, detail: "MISSING" };

  // 2. Core session — STX_SESSION or PKP_ID
  const sessionName = map.STX_SESSION ? "STX_SESSION" : map.PKP_ID ? "PKP_ID" : null;
  results.session = sessionName
    ? { ok: true, detail: sessionName }
    : { ok: false, detail: "MISSING (need STX_SESSION or PKP_ID)" };

  // 3. CACHE_PKP_TOKEN — auth/session token
  results.CACHE_PKP_TOKEN = map.CACHE_PKP_TOKEN
    ? { ok: true, detail: `present (${map.CACHE_PKP_TOKEN.substring(0, 20)}…)` }
    : { ok: false, detail: "MISSING" };

  // 4. stx_advantage_ids — must exist AND not be the empty-state hash
  const advIds = map.stx_advantage_ids;
  if (!advIds) {
    results.stx_advantage_ids = { ok: false, detail: "MISSING" };
  } else if (advIds === EMPTY_SHA256) {
    results.stx_advantage_ids = { ok: false, detail: `EMPTY HASH (${advIds.substring(0, 16)}…)` };
  } else {
    results.stx_advantage_ids = { ok: true, detail: `set (${advIds.substring(0, 16)}…)` };
  }

  // 5. AcpAT-*-Resale — resale-specific auth token
  const resaleCookie = cookies.find(
    (c) => c.name.startsWith("AcpAT") && c.name.includes("Resale"),
  );
  results.resaleAuth = resaleCookie
    ? { ok: true, detail: resaleCookie.name }
    : { ok: false, detail: "MISSING (no AcpAT-*-Resale cookie found)" };

  const issues = Object.entries(results)
    .filter(([, v]) => !v.ok)
    .map(([k, v]) => `${k}: ${v.detail}`);

  return { ready: issues.length === 0, issues, results, map };
}

// ── Page State Validation (SIMPLIFIED) ────────────────────────────────
async function validatePageState(page) {
  try {
    const url = page.url();

    if (url.includes("fwc26-resale")) {
      return { valid: true, reason: `On resale domain ✓ (${url.substring(0, 60)}…)` };
    }

    if (url.includes("access.tickets.fifa.com")) {
      return { valid: false, reason: `WAITING ROOM / ACCESS DENIED detected (${url.substring(0, 80)}…)` };
    }

    return { valid: false, reason: `Page is NOT on resale domain (current: ${url.substring(0, 80)}…)` };
  } catch (e) {
    return { valid: false, reason: `Validation error: ${e.message}` };
  }
}

// ── Atomic Cookie File Write ──────────────────────────────────────────
async function atomicWriteCookies(cookieData) {
  const tmpPath = "fifa-cookies.json.tmp";
  const finalPath = "fifa-cookies.json";
  const json = JSON.stringify(cookieData, null, 2);
  await writeFile(tmpPath, json, "utf-8");
  await rename(tmpPath, finalPath);
}

// ── Human-like Mouse Movement ─────────────────────────────────────────
async function simulateHumanActivity(page) {
  try {
    const viewport = page.viewport() || { width: 1280, height: 800 };
    const w = viewport.width;
    const h = viewport.height;

    const moveCount = 3 + Math.floor(Math.random() * 4);
    for (let i = 0; i < moveCount; i++) {
      const x = 100 + Math.floor(Math.random() * (w - 200));
      const y = 100 + Math.floor(Math.random() * (h - 200));
      await page.mouse.move(x, y, { steps: 5 + Math.floor(Math.random() * 10) });
      await new Promise(r => setTimeout(r, 200 + Math.random() * 600));
    }

    const scrollAmount = (Math.random() > 0.5 ? 1 : -1) * (50 + Math.floor(Math.random() * 150));
    await page.evaluate((delta) => {
      window.scrollBy({ top: delta, behavior: "smooth" });
    }, scrollAmount);

    return { success: true, moves: moveCount, scroll: scrollAmount };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

// ── Lightweight Pre-Fetch Activity ────────────────────────────────────
async function simulatePreFetchActivity(page) {
  try {
    const viewport = page.viewport() || { width: 1280, height: 800 };
    const w = viewport.width;
    const h = viewport.height;

    const moveCount = 2 + Math.floor(Math.random() * 2);
    for (let i = 0; i < moveCount; i++) {
      const x = 100 + Math.floor(Math.random() * (w - 200));
      const y = 100 + Math.floor(Math.random() * (h - 200));
      await page.mouse.move(x, y, { steps: 3 + Math.floor(Math.random() * 5) });
      await new Promise(r => setTimeout(r, 100 + Math.random() * 300));
    }

    const scrollAmount = (Math.random() > 0.5 ? 1 : -1) * (30 + Math.floor(Math.random() * 80));
    await page.evaluate((delta) => {
      window.scrollBy({ top: delta, behavior: "smooth" });
    }, scrollAmount);

    await new Promise(r => setTimeout(r, 500 + Math.random() * 1000));

    return { success: true, moves: moveCount };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

// ── Simple Mutex for Request Serialization ────────────────────────────
class SimpleMutex {
  constructor() {
    this._locked = false;
    this._waitQueue = [];
  }

  async acquire() {
    if (!this._locked) {
      this._locked = true;
      return;
    }
    return new Promise((resolve) => {
      this._waitQueue.push(resolve);
    });
  }

  release() {
    if (this._waitQueue.length > 0) {
      const next = this._waitQueue.shift();
      next();
    } else {
      this._locked = false;
    }
  }
}

// ── Cookie Harvesting Loop ────────────────────────────────────────────
async function startHarvesting(page) {
  let initialCaptured = false;
  let consecutiveInvalid = 0;

  return new Promise((resolveInitial) => {
    const interval = setInterval(async () => {
      const now = new Date().toLocaleTimeString();

      try {
        const cookies = await page.cookies();
        const { ready, issues, results } = checkCookieReadiness(cookies);

        if (!ready) {
          console.log(`[${now}] ⏳ RESALE session not ready yet:`);
          for (const issue of issues) {
            console.log(`         ❌ ${issue}`);
          }
          const okItems = Object.entries(results)
            .filter(([, v]) => v.ok)
            .map(([k, v]) => `${k}=${v.detail}`);
          if (okItems.length > 0) {
            console.log(`         ✅ Present: ${okItems.join(", ")}`);
          }
          return;
        }

        const pageValidation = await validatePageState(page);
        if (!pageValidation.valid) {
          consecutiveInvalid++;
          console.log(`[${now}] ⏳ Cookies ready but page state invalid:`);
          console.log(`         ❌ ${pageValidation.reason}`);

          if (consecutiveInvalid % 10 === 0) {
            console.log(`\n${"═".repeat(70)}`);
            console.log(`[${now}] ⚠️  ${consecutiveInvalid} consecutive page validation failures!`);
            console.log(`[${now}] ⚠️  Lütfen tarayıcıda resale sayfasına manuel olarak gidin.`);
            console.log(`${"═".repeat(70)}\n`);
          }
          return;
        }

        if (consecutiveInvalid > 0) {
          console.log(`[${now}] ✅ Page validation recovered after ${consecutiveInvalid} failures`);
          consecutiveInvalid = 0;
        }

        const cookieMap = {};
        for (const c of cookies) cookieMap[c.name] = c.value;
        cookieMap["_harvestedAt"] = Date.now();

        let allCookies = {};
        try {
          const existing = await readFile("fifa-cookies.json", "utf-8");
          allCookies = JSON.parse(existing);
        } catch {
          // File doesn't exist yet
        }

        allCookies["resale"] = cookieMap;
        delete allCookies["shop"];

        await atomicWriteCookies(allCookies);

        if (!initialCaptured) {
          console.log(`\n[${now}] ${"═".repeat(60)}`);
          console.log(`[${now}] ✅ RESALE COOKIES CAPTURED SUCCESSFULLY`);
          console.log(`[${now}] ${"═".repeat(60)}`);
          console.log(`[${now}]   📋 Cookie count: ${Object.keys(cookieMap).length - 1}`);
          console.log(`[${now}]   🔑 Session: ${results.session.detail}`);
          console.log(`[${now}]   🛡️ CACHE_PKP_TOKEN: present`);
          console.log(`[${now}]   🎫 stx_advantage_ids: ${results.stx_advantage_ids.detail}`);
          console.log(`[${now}]   🔐 Resale auth: ${results.resaleAuth.detail}`);
          console.log(`[${now}]   📄 Page: ${pageValidation.reason}`);
          console.log(`[${now}] ${"═".repeat(60)}\n`);
          initialCaptured = true;
          resolveInitial(true);
        } else {
          console.log(`[${now}] 🔄 RESALE cookies refreshed (${Object.keys(cookieMap).length - 1} cookies)`);
        }
      } catch (e) {
        if (e.message.includes("Session closed") || e.message.includes("Target closed")) {
          clearInterval(interval);
          if (!initialCaptured) resolveInitial(false);
        } else {
          console.error(`[${now}] ❌ Cookie read error: ${e.message}`);
        }
      }
    }, COOKIE_CHECK_INTERVAL_MS);
  });
}

// ── Keep-Alive: Hybrid (Mouse + Cookie Refresh + Recovery) ───────────
// Same layered approach as Shop harvester, but with RECOVERY navigation:
// Resale domain is more tolerant of auto-reload, so we keep the
// "refresh page after N consecutive 403s" behavior.
function startKeepAlive(page) {
  let keepAliveCount = 0;
  let consecutive403 = 0;

  function scheduleNext() {
    const jitter = Math.random() * KEEP_ALIVE_JITTER_MS;
    const intervalMs = KEEP_ALIVE_BASE_MS + jitter;
    const nextMinutes = (intervalMs / 60000).toFixed(1);

    return setTimeout(async () => {
      const now = new Date().toLocaleTimeString();
      keepAliveCount++;

      try {
        const pageState = await validatePageState(page);

        if (!pageState.valid) {
          console.log(
            `[${now}] ⚠️ Keep-alive #${keepAliveCount}: Page left resale domain`,
          );
          console.log(
            `[${now}]    ❌ ${pageState.reason}`,
          );
          console.log(
            `[${now}]    ℹ️  Lütfen tarayıcıda manuel olarak resale sayfasına geri dönün.`,
          );
          scheduleNext();
          return;
        }

        // Layer 1: Human activity simulation — EVERY tick
        const activity = await simulateHumanActivity(page);

        // Layer 2: Server-side cookie refresh — every Nth tick
        let cookieRefreshResult = null;
        if (keepAliveCount % COOKIE_REFRESH_EVERY_N_TICKS === 0) {
          try {
            cookieRefreshResult = await page.evaluate(async () => {
              try {
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 8000);

                const res = await fetch(window.location.href, {
                  method: "GET",
                  credentials: "include",
                  signal: controller.signal,
                });

                clearTimeout(timeoutId);

                if (res.body) {
                  const reader = res.body.getReader();
                  await reader.read();
                  reader.cancel();
                }

                return { ok: true, status: res.status };
              } catch (e) {
                if (e.name === "AbortError") {
                  return { ok: true, status: "aborted-after-headers" };
                }
                return { ok: false, error: e.message };
              }
            });

            // Check for 403 in cookie refresh
            if (cookieRefreshResult.ok && (cookieRefreshResult.status === 403 || cookieRefreshResult.status === 0)) {
              consecutive403++;
              console.log(
                `[${now}] ⚠️ Keep-alive cookie refresh got ${cookieRefreshResult.status} (${consecutive403}/${MAX_CONSECUTIVE_403} before recovery)`,
              );

              if (consecutive403 >= MAX_CONSECUTIVE_403) {
                console.log(`[${now}] 🔄 Recovery: refreshing page…`);
                consecutive403 = 0;
                try {
                  await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
                  console.log(`[${now}] ✓ Page refreshed — readiness checks will re-evaluate`);
                } catch (navErr) {
                  console.error(`[${now}] ❌ Page refresh failed: ${navErr.message}`);
                }
              }
            } else if (cookieRefreshResult.ok) {
              if (consecutive403 > 0) {
                console.log(`[${now}] 💓 Cookie refresh OK — error counter reset`);
              }
              consecutive403 = 0;
            }
          } catch (evalErr) {
            cookieRefreshResult = { ok: false, error: evalErr.message };
          }
        }

        // Log results
        const parts = [];
        if (activity.success) {
          parts.push(`${activity.moves} mouse moves, scroll=${activity.scroll > 0 ? "↓" : "↑"}${Math.abs(activity.scroll)}px`);
        } else {
          parts.push(`mouse-sim failed: ${activity.error}`);
        }

        if (cookieRefreshResult) {
          if (cookieRefreshResult.ok) {
            parts.push(`🔑 cookie-refresh OK (HTTP ${cookieRefreshResult.status})`);
          } else {
            parts.push(`⚠️ cookie-refresh failed: ${cookieRefreshResult.error}`);
          }
        }

        console.log(
          `[${now}] 💓 Keep-alive #${keepAliveCount}: ${parts.join(" | ")} (next in ${nextMinutes}min)`,
        );
      } catch (e) {
        if (e.message.includes("Session closed") || e.message.includes("Target closed")) {
          console.log(`[${now}] ⚠️ Browser tab closed — stopping keep-alive`);
          return;
        } else {
          console.error(`[${now}] ❌ Keep-alive error: ${e.message}`);
        }
      }
      scheduleNext();
    }, intervalMs);
  }

  scheduleNext();
}

// ══════════════════════════════════════════════════════════════════════
// EXPRESS PROXY SERVER — Routes scheduler API calls through the browser
// ══════════════════════════════════════════════════════════════════════

function startProxyServer(page, mutex) {
  const app = express();

  let proxyStats = {
    totalRequests: 0,
    successfulRequests: 0,
    failedRequests: 0,
    startedAt: Date.now(),
  };

  // ── GET /health ─────────────────────────────────────────────────────
  app.get("/health", async (_req, res) => {
    try {
      const pageState = await validatePageState(page);
      res.json({
        status: pageState.valid ? "ok" : "degraded",
        browserAlive: true,
        onResaleDomain: pageState.valid,
        pageUrl: page.url().substring(0, 80),
        reason: pageState.reason,
        stats: proxyStats,
        uptime: Math.round((Date.now() - proxyStats.startedAt) / 1000),
      });
    } catch (e) {
      res.status(502).json({
        status: "error",
        browserAlive: false,
        error: e.message,
      });
    }
  });

  // ── GET /api/availability ───────────────────────────────────────────
  // Query params: perfId, productId
  app.get("/api/availability", async (req, res) => {
    const { perfId, productId } = req.query;
    const now = new Date().toLocaleTimeString();
    proxyStats.totalRequests++;

    if (!perfId || !productId) {
      res.status(400).json({ error: "Missing perfId or productId query params" });
      return;
    }

    try {
      const pageState = await validatePageState(page);
      if (!pageState.valid) {
        console.log(`[${now}] 🔌 Proxy /api/availability — browser not on resale domain: ${pageState.reason}`);
        proxyStats.failedRequests++;
        res.status(503).json({
          error: "BROWSER_NOT_READY",
          reason: pageState.reason,
          message: "Browser is not on the resale domain. Please navigate back manually.",
        });
        return;
      }
    } catch (e) {
      proxyStats.failedRequests++;
      res.status(502).json({ error: "BROWSER_DEAD", message: e.message });
      return;
    }

    try {
      await mutex.acquire();
      console.log(`[${now}] 🔌 Proxy /api/availability — perfId=${perfId} productId=${productId}`);

      // Human activity before API call
      const activity = await simulatePreFetchActivity(page);
      if (activity.success) {
        console.log(`[${now}]    🖱️ Pre-fetch activity: ${activity.moves} mouse moves`);
      }

      // Execute availability fetch inside the browser
      const availUrl =
        `${RESALE_BASE_URL}/tnwr/v1/secure/seatmap/availability` +
        `?perfId=${perfId}&productId=${productId}` +
        `&isSeasonTicketMode=false&advantageId=&withPriceRange=true` +
        `&ppid=&reservationIdx=&crossSellId=&baseOperationIdsString=`;

      const fetchStart = Date.now();
      const result = await page.evaluate(async (url) => {
        try {
          const resp = await fetch(url, {
            method: "GET",
            credentials: "include",
            headers: {
              "Accept": "application/json, text/plain, */*",
              "Sec-Fetch-Dest": "empty",
              "Sec-Fetch-Mode": "cors",
              "Sec-Fetch-Site": "same-origin",
              "X-Secutix-Host": "fwc26-resale-usd.tickets.fifa.com",
            },
          });
          const text = await resp.text();
          return { status: resp.status, body: text };
        } catch (e) {
          return { status: -1, error: e.message };
        }
      }, availUrl);

      const latency = Date.now() - fetchStart;

      if (result.status === 200) {
        proxyStats.successfulRequests++;
        console.log(`[${now}]    ✅ Availability API success (${latency}ms)`);
        res.setHeader("Content-Type", "application/json");
        res.status(200).send(result.body);
      } else if (result.status === 403) {
        proxyStats.failedRequests++;
        console.log(`[${now}]    ⚠️ Availability API 403 (${latency}ms) — DataDome block`);
        res.status(403).json({
          error: "DATADOME_BLOCKED",
          httpStatus: 403,
          message: "DataDome blocked the request. Session may need recovery.",
        });
      } else {
        proxyStats.failedRequests++;
        console.log(`[${now}]    ❌ Availability API error: status=${result.status} (${latency}ms) error=${result.error || "none"}`);
        res.status(502).json({
          error: "FETCH_FAILED",
          httpStatus: result.status,
          message: result.error || `Unexpected status ${result.status}`,
        });
      }
    } catch (e) {
      proxyStats.failedRequests++;
      if (e.message.includes("Session closed") || e.message.includes("Target closed")) {
        console.error(`[${now}]    ❌ Browser session closed during availability fetch`);
        res.status(502).json({ error: "BROWSER_DEAD", message: "Browser session was closed" });
      } else {
        console.error(`[${now}]    ❌ Proxy availability error: ${e.message}`);
        res.status(500).json({ error: "PROXY_ERROR", message: e.message });
      }
    } finally {
      mutex.release();
    }
  });

  // ── GET /api/metadata ───────────────────────────────────────────────
  // Query params: perfId
  app.get("/api/metadata", async (req, res) => {
    const { perfId } = req.query;
    const now = new Date().toLocaleTimeString();
    proxyStats.totalRequests++;

    if (!perfId) {
      res.status(400).json({ error: "Missing perfId query param" });
      return;
    }

    try {
      const pageState = await validatePageState(page);
      if (!pageState.valid) {
        proxyStats.failedRequests++;
        res.status(503).json({
          error: "BROWSER_NOT_READY",
          reason: pageState.reason,
        });
        return;
      }
    } catch (e) {
      proxyStats.failedRequests++;
      res.status(502).json({ error: "BROWSER_DEAD", message: e.message });
      return;
    }

    try {
      await mutex.acquire();
      console.log(`[${now}] 🔌 Proxy /api/metadata — perfId=${perfId}`);

      await simulatePreFetchActivity(page);

      const pageUrl = `${RESALE_BASE_URL}/secure/selection/event/seat/performance/${perfId}/lang/en`;
      const fetchStart = Date.now();

      const result = await page.evaluate(async (url) => {
        try {
          const resp = await fetch(url, {
            method: "GET",
            credentials: "include",
            headers: {
              "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
              "Sec-Fetch-Dest": "document",
              "Sec-Fetch-Mode": "navigate",
              "Sec-Fetch-Site": "same-origin",
              "X-Secutix-Host": "fwc26-resale-usd.tickets.fifa.com",
            },
          });
          const text = await resp.text();
          return { status: resp.status, body: text };
        } catch (e) {
          return { status: -1, error: e.message };
        }
      }, pageUrl);

      const latency = Date.now() - fetchStart;

      if (result.status !== 200) {
        proxyStats.failedRequests++;
        console.log(`[${now}]    ❌ Metadata page failed: status=${result.status} (${latency}ms)`);
        res.status(result.status === 403 ? 403 : 502).json({
          error: result.status === 403 ? "DATADOME_BLOCKED" : "FETCH_FAILED",
          httpStatus: result.status,
        });
        return;
      }

      const body = result.body;

      // Extract productId
      const productMatch = body.match(/product_description_header\s+product_(\d+)/);
      if (!productMatch) {
        proxyStats.failedRequests++;
        console.log(`[${now}]    ❌ Metadata parse failed: productId not found (${latency}ms)`);
        res.status(422).json({
          error: "PARSE_ERROR",
          message: "productId not found in page HTML. Session may be expired.",
        });
        return;
      }

      const productId = productMatch[1];
      let eventName = null;
      let eventDate = null;
      let eventLocation = null;

      // Extract from JSON-LD
      const ldJsonMatch = body.match(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/);
      if (ldJsonMatch) {
        try {
          const schema = JSON.parse(ldJsonMatch[1]);
          if (schema.name) eventName = schema.name;
          if (schema.startDate) {
            const d = new Date(schema.startDate);
            const day = String(d.getUTCDate()).padStart(2, "0");
            const month = String(d.getUTCMonth() + 1).padStart(2, "0");
            const year = d.getUTCFullYear();
            const hours = String(d.getUTCHours()).padStart(2, "0");
            const mins = String(d.getUTCMinutes()).padStart(2, "0");
            eventDate = `${day}.${month}.${year} - ${hours}:${mins}`;
          }
          if (schema.location?.name) eventLocation = schema.location.name;
        } catch {
          // JSON parse failed
        }
      }

      // Fallback: og:title
      if (!eventName) {
        const ogMatch = body.match(/<meta\s+property="og:title"\s+content="([^"]+)"/);
        if (ogMatch) {
          const ogTitle = ogMatch[1];
          if (/\bvs\.?\b/i.test(ogTitle)) {
            eventName = ogTitle;
          } else {
            if (!eventDate || !eventLocation) {
              const ogParts = ogTitle.split("|").map((s) => s.trim());
              if (ogParts.length >= 2) {
                if (!eventLocation && ogParts[0]) eventLocation = ogParts[0];
                if (!eventDate && ogParts[1]) eventDate = ogParts[1];
              }
            }
          }
        }
      }

      // Fallback: team name extraction from HTML spans
      if (!eventName) {
        const hostMatch = body.match(/<span class="team host">\s*([^<]+?)\s*(?:<img)/s);
        const opposingMatch = body.match(/class="team opposing">[\s\S]*?<img[^>]*>\s*([\s\S]*?)\s*<\/span>/);
        if (hostMatch && opposingMatch) {
          const home = hostMatch[1].trim();
          const away = opposingMatch[1].trim();
          if (home && away) eventName = `${home} vs ${away}`;
        }
      }

      proxyStats.successfulRequests++;
      console.log(`[${now}]    ✅ Metadata extracted: productId=${productId} eventName="${eventName || "?"}" (${latency}ms)`);

      res.json({ productId, eventName, eventDate, eventLocation });
    } catch (e) {
      proxyStats.failedRequests++;
      if (e.message.includes("Session closed") || e.message.includes("Target closed")) {
        res.status(502).json({ error: "BROWSER_DEAD", message: "Browser session was closed" });
      } else {
        console.error(`[${now}]    ❌ Proxy metadata error: ${e.message}`);
        res.status(500).json({ error: "PROXY_ERROR", message: e.message });
      }
    } finally {
      mutex.release();
    }
  });

  const server = app.listen(PROXY_PORT, () => {
    console.log(`\n${"═".repeat(70)}`);
    console.log(`🔌 FIFA Resale Proxy Server started on http://localhost:${PROXY_PORT}`);
    console.log(`   GET /health              — Harvester health check`);
    console.log(`   GET /api/availability    — Seatmap availability (via browser)`);
    console.log(`   GET /api/metadata        — Event metadata extraction (via browser)`);
    console.log(`${"═".repeat(70)}\n`);
  });

  return server;
}

// ── Main Entry Point ──────────────────────────────────────────────────
async function main() {
  console.log(`\n${"═".repeat(70)}`);
  console.log("🎟️  FIFA RESALE Cookie Harvester v2 (BROWSER PROXY MODE)");
  console.log(`${"═".repeat(70)}`);
  console.log(`Target: ${RESALE_TARGET_URL}`);
  console.log(`Mode:   BROWSER PROXY — all API calls routed through browser context`);
  console.log(`Proxy:  http://localhost:${PROXY_PORT}`);
  console.log(`Cookie file: fifa-cookies.json (health signal only)`);
  console.log(`${"═".repeat(70)}\n`);

  console.log("Readiness gates before cookies are saved:");
  console.log("  1. datadome cookie must exist");
  console.log("  2. STX_SESSION or PKP_ID must exist");
  console.log("  3. CACHE_PKP_TOKEN must exist");
  console.log("  4. stx_advantage_ids must exist and NOT be empty hash");
  console.log("  5. AcpAT-*-Resale auth token must exist");
  console.log("  6. Page URL must be on resale domain (fwc26-resale)");
  console.log(`\nKeep-alive strategy:`);
  console.log(`  Layer 1: Mouse + scroll every ${KEEP_ALIVE_BASE_MS / 60000}–${(KEEP_ALIVE_BASE_MS + KEEP_ALIVE_JITTER_MS) / 60000}min (client-side)`);
  console.log(`  Layer 2: Cookie refresh every ${COOKIE_REFRESH_EVERY_N_TICKS} ticks (server-side)`);
  console.log(`  Recovery: Page reload after ${MAX_CONSECUTIVE_403} consecutive 403s`);
  console.log(`Cookie check: Every ${COOKIE_CHECK_INTERVAL_MS / 1000}s`);
  console.log("─── PLEASE LOG IN MANUALLY / SOLVE CAPTCHA IF NEEDED ───");
  console.log("─── Navigate to a match detail page after login ───\n");

  const resaleSessionDir = path.resolve("resale-session-puppeteer");
  mkdirSync(resaleSessionDir, { recursive: true });

  const { browser, page } = await connect({
    headless: false,
    turnstile: true,
    customConfig: {
      userDataDir: resaleSessionDir,
    },
  });

  const mutex = new SimpleMutex();

  try {
    console.log(`Navigating to resale ticket-list page…\n`);
    await page.goto(RESALE_TARGET_URL, { waitUntil: "domcontentloaded", timeout: 60000 });

    // Start proxy immediately — returns 503 until session ready
    const server = startProxyServer(page, mutex);

    const success = await startHarvesting(page);

    if (success) {
      startKeepAlive(page);

      console.log(`${"═".repeat(70)}`);
      console.log("✅ Initial capture complete. Harvester + Proxy running.");
      console.log(`   Proxy: http://localhost:${PROXY_PORT}`);
      console.log(`   Cookies checked every ${COOKIE_CHECK_INTERVAL_MS / 1000} seconds.`);
      console.log(`   Keep-alive every ${KEEP_ALIVE_BASE_MS / 60000}–${(KEEP_ALIVE_BASE_MS + KEEP_ALIVE_JITTER_MS) / 60000} minutes.`);
      console.log(`   Recovery: page reload after ${MAX_CONSECUTIVE_403} consecutive 403s.`);
      console.log("   Cookie writes are atomic (tmp+rename).");
      console.log("   Keep this browser open. Close it when done.");
      console.log(`${"═".repeat(70)}\n`);
    } else {
      console.error("❌ Cookie harvesting failed (browser was closed before capture).");
      server.close();
      process.exit(1);
    }
  } catch (e) {
    console.error(`❌ Fatal error: ${e.message}`);
    process.exit(1);
  }
}

main().catch(console.error);
