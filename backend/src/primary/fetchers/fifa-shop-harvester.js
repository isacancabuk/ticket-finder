import { connect } from "puppeteer-real-browser";
import { writeFile, readFile, rename } from "fs/promises";
import { mkdirSync } from "fs";
import express from "express";
import path from "path";

// ── Configuration ─────────────────────────────────────────────────────
const COOKIE_CHECK_INTERVAL_MS = 30 * 1000;     // Check readiness every 30s (was 15s — less DOM access)
const KEEP_ALIVE_BASE_MS = 300 * 1000;           // Keep-alive base: 5min (was 2.5min)
const KEEP_ALIVE_JITTER_MS = 180 * 1000;         // Keep-alive jitter: up to +3min (so 5–8min)

// Proxy server port
const PROXY_PORT = 3847;

// Shop target page — user will manually navigate to a match detail page
// This is the initial landing; user is expected to navigate deeper
const SHOP_TARGET_URL =
  "https://fwc26-shop-usd.tickets.fifa.com/secured/content";

const SHOP_BASE_URL = "https://fwc26-shop-usd.tickets.fifa.com";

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

  // 4. AcpAT-* — any variant of the auth token (shop doesn't require *-Resale)
  const authCookie = cookies.find(
    (c) => c.name.startsWith("AcpAT"),
  );
  results.shopAuth = authCookie
    ? { ok: true, detail: authCookie.name }
    : { ok: false, detail: "MISSING (no AcpAT-* cookie found)" };

  const issues = Object.entries(results)
    .filter(([, v]) => !v.ok)
    .map(([k, v]) => `${k}: ${v.detail}`);

  return { ready: issues.length === 0, issues, results, map };
}

// ── Page State Validation (SIMPLIFIED) ────────────────────────────────
// Only checks URL — no DOM reads to minimize fingerprint.
// The cookie readiness gates are the real validation.
async function validatePageState(page) {
  try {
    const url = page.url();

    // Accept any page on the shop domain
    if (url.includes("fwc26-shop")) {
      return { valid: true, reason: `On shop domain ✓ (${url.substring(0, 60)}…)` };
    }

    // Waiting room / queue / access denied detection
    if (url.includes("access.tickets.fifa.com")) {
      return { valid: false, reason: `WAITING ROOM / ACCESS DENIED detected (${url.substring(0, 80)}…)` };
    }

    return { valid: false, reason: `Page is NOT on shop domain (current: ${url.substring(0, 80)}…)` };
  } catch (e) {
    return { valid: false, reason: `Validation error: ${e.message}` };
  }
}

// ── Atomic Cookie File Write ──────────────────────────────────────────
async function atomicWriteCookies(cookieData) {
  const tmpPath = "fifa-shop-cookies.json.tmp";
  const finalPath = "fifa-shop-cookies.json";
  const json = JSON.stringify(cookieData, null, 2);
  await writeFile(tmpPath, json, "utf-8");
  await rename(tmpPath, finalPath);
}

// ── Human-like Mouse Movement ─────────────────────────────────────────
// Simulates natural mouse movements within the viewport.
// DataDome tracks mouse events to verify human presence.
async function simulateHumanActivity(page) {
  try {
    const viewport = page.viewport() || { width: 1280, height: 800 };
    const w = viewport.width;
    const h = viewport.height;

    // Generate 3-6 random mouse movements across the page
    const moveCount = 3 + Math.floor(Math.random() * 4);
    for (let i = 0; i < moveCount; i++) {
      const x = 100 + Math.floor(Math.random() * (w - 200));
      const y = 100 + Math.floor(Math.random() * (h - 200));
      await page.mouse.move(x, y, { steps: 5 + Math.floor(Math.random() * 10) });
      // Small pause between movements (200-800ms)
      await new Promise(r => setTimeout(r, 200 + Math.random() * 600));
    }

    // Random small scroll (up or down, 50-200px)
    const scrollAmount = (Math.random() > 0.5 ? 1 : -1) * (50 + Math.floor(Math.random() * 150));
    await page.evaluate((delta) => {
      window.scrollBy({ top: delta, behavior: "smooth" });
    }, scrollAmount);

    return { success: true, moves: moveCount, scroll: scrollAmount };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

// ── Lightweight Human Activity (for pre-API simulation) ───────────────
// Faster than full simulateHumanActivity — just enough to register activity
async function simulatePreFetchActivity(page) {
  try {
    const viewport = page.viewport() || { width: 1280, height: 800 };
    const w = viewport.width;
    const h = viewport.height;

    // 2-3 quick mouse movements
    const moveCount = 2 + Math.floor(Math.random() * 2);
    for (let i = 0; i < moveCount; i++) {
      const x = 100 + Math.floor(Math.random() * (w - 200));
      const y = 100 + Math.floor(Math.random() * (h - 200));
      await page.mouse.move(x, y, { steps: 3 + Math.floor(Math.random() * 5) });
      await new Promise(r => setTimeout(r, 100 + Math.random() * 300));
    }

    // Small scroll
    const scrollAmount = (Math.random() > 0.5 ? 1 : -1) * (30 + Math.floor(Math.random() * 80));
    await page.evaluate((delta) => {
      window.scrollBy({ top: delta, behavior: "smooth" });
    }, scrollAmount);

    // Wait a bit after activity before making the fetch
    await new Promise(r => setTimeout(r, 500 + Math.random() * 1000));

    return { success: true, moves: moveCount };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

// ── Simple Mutex for Request Serialization ────────────────────────────
// Puppeteer's page is single-threaded — we must serialize all evaluate calls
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

        // ── Not ready yet — log what's missing ──
        if (!ready) {
          console.log(`[${now}] ⏳ SHOP session not ready yet:`);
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

        // ── All cookie checks passed — now validate page state ──
        const pageValidation = await validatePageState(page);
        if (!pageValidation.valid) {
          consecutiveInvalid++;
          console.log(`[${now}] ⏳ Cookies ready but page state invalid:`);
          console.log(`         ❌ ${pageValidation.reason}`);

          // After 10 consecutive failures (~5 min), warn loudly
          if (consecutiveInvalid % 10 === 0) {
            console.log(`\n${"═".repeat(70)}`);
            console.log(`[${now}] ⚠️  ${consecutiveInvalid} consecutive page validation failures!`);
            console.log(`[${now}] ⚠️  Lütfen tarayıcıda shop sayfasına manuel olarak gidin.`);
            console.log(`[${now}] ⚠️  Waiting room'daysa bekleyin, Access Denied ise sayfayı yenileyin.`);
            console.log(`${"═".repeat(70)}\n`);
          }
          return;
        }

        // Reset invalid counter on success
        if (consecutiveInvalid > 0) {
          console.log(`[${now}] ✅ Page validation recovered after ${consecutiveInvalid} failures`);
          consecutiveInvalid = 0;
        }

        // ── Everything passed — write cookies atomically ──
        const cookieMap = {};
        for (const c of cookies) cookieMap[c.name] = c.value;
        cookieMap["_harvestedAt"] = Date.now();

        // Read existing file (preserve structure)
        let allCookies = {};
        try {
          const existing = await readFile("fifa-shop-cookies.json", "utf-8");
          allCookies = JSON.parse(existing);
        } catch {
          // File doesn't exist yet — start fresh
        }

        // Write under "shop" key — shop-only harvester
        allCookies["shop"] = cookieMap;

        // Atomic write: tmp file + rename
        await atomicWriteCookies(allCookies);

        if (!initialCaptured) {
          console.log(`\n[${now}] ${"═".repeat(60)}`);
          console.log(`[${now}] ✅ SHOP COOKIES CAPTURED SUCCESSFULLY`);
          console.log(`[${now}] ${"═".repeat(60)}`);
          console.log(`[${now}]   📋 Cookie count: ${Object.keys(cookieMap).length - 1}`);
          console.log(`[${now}]   🔑 Session: ${results.session.detail}`);
          console.log(`[${now}]   🛡️ CACHE_PKP_TOKEN: present`);
          console.log(`[${now}]   🔐 Shop auth: ${results.shopAuth.detail}`);
          console.log(`[${now}]   📄 Page: ${pageValidation.reason}`);
          console.log(`[${now}] ${"═".repeat(60)}\n`);
          initialCaptured = true;
          resolveInitial(true);
        } else {
          console.log(`[${now}] 🔄 SHOP cookies refreshed (${Object.keys(cookieMap).length - 1} cookies)`);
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

// ── Keep-Alive: Hybrid (Mouse + Cookie Refresh) ──────────────────────
// Two-layered approach:
//
// Layer 1 (every tick): Mouse movements + scroll
//   → Keeps DataDome's CLIENT-SIDE JS happy (inactivity timer reset)
//   → No HTTP requests, no bot signals
//
// Layer 2 (every Nth tick): Lightweight HTTP touch
//   → Keeps DataDome's SERVER-SIDE session alive
//   → Without this, datadome cookie expires after ~30 min even with mouse activity
//   → Uses a soft page resource fetch (not the main page URL)
//   → No redirect:"manual" (that was a bot signal)
//   → Much less frequent than old approach (every ~15-24min vs old 2.5min)
//
// Recovery philosophy:
//   → If session drops, DO NOT auto-reload/navigate (triggers challenge)
//   → Log loudly, user recovers manually
//
const COOKIE_REFRESH_EVERY_N_TICKS = 3; // HTTP refresh every 3rd keep-alive (≈15-24 min)

function startKeepAlive(page) {
  let keepAliveCount = 0;

  function scheduleNext() {
    const jitter = Math.random() * KEEP_ALIVE_JITTER_MS;
    const intervalMs = KEEP_ALIVE_BASE_MS + jitter;
    const nextMinutes = (intervalMs / 60000).toFixed(1);

    return setTimeout(async () => {
      const now = new Date().toLocaleTimeString();
      keepAliveCount++;

      try {
        // Step 1: Check if we're still on the shop domain
        const pageState = await validatePageState(page);

        if (!pageState.valid) {
          // Session has been lost — DO NOT reload/navigate
          console.log(
            `[${now}] ⚠️ Keep-alive #${keepAliveCount}: Page left shop domain`,
          );
          console.log(
            `[${now}]    ❌ ${pageState.reason}`,
          );
          console.log(
            `[${now}]    ℹ️  Lütfen tarayıcıda manuel olarak shop sayfasına geri dönün.`,
          );
          console.log(
            `[${now}]    ℹ️  Otomatik yenileme YAPILMIYOR (DataDome'u tetikler).`,
          );
          scheduleNext();
          return;
        }

        // Step 2: Simulate human activity (mouse + scroll) — EVERY tick
        const activity = await simulateHumanActivity(page);

        // Step 3: Server-side cookie refresh — every Nth tick
        // Fetches a lightweight resource on the shop domain to keep
        // the datadome cookie alive on DataDome's servers.
        let cookieRefreshResult = null;
        if (keepAliveCount % COOKIE_REFRESH_EVERY_N_TICKS === 0) {
          try {
            cookieRefreshResult = await page.evaluate(async () => {
              try {
                // Fetch a lightweight resource on the same domain.
                // This triggers DataDome's JS interceptors, which:
                //   1. Sends a signal to DataDome's API (api-js.datadome.co)
                //   2. Gets a fresh datadome cookie back
                //   3. Resets the server-side session TTL
                //
                // We use the current page URL with a cache-busting param
                // and an AbortController to cancel after headers arrive
                // (we don't need the response body, just the cookie refresh).
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 8000);

                const res = await fetch(window.location.href, {
                  method: "GET",
                  credentials: "include",
                  signal: controller.signal,
                  // NOTE: No redirect:"manual" — follow redirects naturally
                  // redirect:"manual" was a bot signal that triggered Access Denied
                });

                clearTimeout(timeoutId);

                // Read a tiny bit to ensure the connection completes
                // (DataDome needs to see a full request-response cycle)
                if (res.body) {
                  const reader = res.body.getReader();
                  // Read first chunk only, then cancel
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
          return; // Don't schedule next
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

  // Track proxy stats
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
        onShopDomain: pageState.valid,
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
  // Routes the availability API call through page.evaluate(fetch)
  app.get("/api/availability", async (req, res) => {
    const { perfId, productId } = req.query;
    const now = new Date().toLocaleTimeString();
    proxyStats.totalRequests++;

    if (!perfId || !productId) {
      res.status(400).json({ error: "Missing perfId or productId query params" });
      return;
    }

    // Check page state before acquiring mutex
    try {
      const pageState = await validatePageState(page);
      if (!pageState.valid) {
        console.log(`[${now}] 🔌 Proxy /api/availability — browser not on shop domain: ${pageState.reason}`);
        proxyStats.failedRequests++;
        res.status(503).json({
          error: "BROWSER_NOT_READY",
          reason: pageState.reason,
          message: "Browser is not on the shop domain. Please navigate back manually.",
        });
        return;
      }
    } catch (e) {
      proxyStats.failedRequests++;
      res.status(502).json({ error: "BROWSER_DEAD", message: e.message });
      return;
    }

    // Serialize through mutex — only one page.evaluate at a time
    try {
      await mutex.acquire();
      console.log(`[${now}] 🔌 Proxy /api/availability — perfId=${perfId} productId=${productId}`);

      // Step 1: Human activity simulation before the API call
      const activity = await simulatePreFetchActivity(page);
      if (activity.success) {
        console.log(`[${now}]    🖱️ Pre-fetch activity: ${activity.moves} mouse moves`);
      }

      // Step 2: Execute availability fetch inside the browser
      const availUrl =
        `${SHOP_BASE_URL}/tnwr/v1/secure/seatmap/availability` +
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
              "X-Secutix-Host": "fwc26-shop-usd.tickets.fifa.com",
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
        // Return the raw JSON body — let the fetcher parse it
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
      } else if (result.status === 400) {
        proxyStats.failedRequests++;
        console.log(`[${now}]    ❌ Availability API 400 (${latency}ms) — bad request`);
        res.status(400).json({
          error: "BAD_REQUEST",
          httpStatus: 400,
          message: "Bad request — check perfId/productId",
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
  // Fetches the performance detail page HTML inside the browser
  // and extracts productId + event metadata
  app.get("/api/metadata", async (req, res) => {
    const { perfId } = req.query;
    const now = new Date().toLocaleTimeString();
    proxyStats.totalRequests++;

    if (!perfId) {
      res.status(400).json({ error: "Missing perfId query param" });
      return;
    }

    // Check page state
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

      // Step 1: Human activity
      await simulatePreFetchActivity(page);

      // Step 2: Fetch the performance page HTML inside the browser
      const pageUrl = `${SHOP_BASE_URL}/secure/selection/event/seat/performance/${perfId}/lang/en`;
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
              "X-Secutix-Host": "fwc26-shop-usd.tickets.fifa.com",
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

      // Step 3: Parse metadata from the HTML body
      const body = result.body;

      // Extract productId
      const productMatch = body.match(/product_description_header\s+product_(\d+)/);
      if (!productMatch) {
        proxyStats.failedRequests++;
        console.log(`[${now}]    ❌ Metadata parse failed: productId not found in page HTML (${latency}ms)`);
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

  // Start listening
  const server = app.listen(PROXY_PORT, () => {
    console.log(`\n${"═".repeat(70)}`);
    console.log(`🔌 FIFA Shop Proxy Server started on http://localhost:${PROXY_PORT}`);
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
  console.log("🛒  FIFA SHOP Cookie Harvester v4 (BROWSER PROXY MODE)");
  console.log(`${"═".repeat(70)}`);
  console.log(`Initial URL: ${SHOP_TARGET_URL}`);
  console.log(`Mode:   BROWSER PROXY — all API calls routed through browser context`);
  console.log(`Proxy:  http://localhost:${PROXY_PORT}`);
  console.log(`Cookie file: fifa-shop-cookies.json (health signal only)`);
  console.log(`${"═".repeat(70)}\n`);

  console.log("Readiness gates before cookies are saved:");
  console.log("  1. datadome cookie must exist");
  console.log("  2. STX_SESSION or PKP_ID must exist");
  console.log("  3. CACHE_PKP_TOKEN must exist");
  console.log("  4. AcpAT-* auth token must exist (any variant)");
  console.log("  5. Page URL must be on shop domain (fwc26-shop)");
  console.log(`\nKeep-alive strategy:`);
  console.log(`  Layer 1: Mouse + scroll every ${KEEP_ALIVE_BASE_MS / 60000}–${(KEEP_ALIVE_BASE_MS + KEEP_ALIVE_JITTER_MS) / 60000}min (client-side)`);
  console.log(`  Layer 2: Cookie refresh every ${COOKIE_REFRESH_EVERY_N_TICKS} ticks (~${(COOKIE_REFRESH_EVERY_N_TICKS * KEEP_ALIVE_BASE_MS / 60000).toFixed(0)}–${(COOKIE_REFRESH_EVERY_N_TICKS * (KEEP_ALIVE_BASE_MS + KEEP_ALIVE_JITTER_MS) / 60000).toFixed(0)}min, server-side)`);
  console.log(`Cookie check: Every ${COOKIE_CHECK_INTERVAL_MS / 1000}s`);
  console.log("Recovery: MANUAL ONLY — harvester will NOT auto-reload\n");

  console.log("─── LÜTFEN GİRİŞ YAPIN / BOT DOĞRULAMASINI GEÇİN ───");
  console.log("─── Giriş yaptıktan sonra bir MAÇ DETAY sayfasına gidin ───");
  console.log("─── (Resale'deki gibi — ana sayfada kalmayın) ───");
  console.log("─── Harvester oturum hazır olana kadar cookie kaydetmeyecek ───\n");

  const shopSessionDir = path.resolve("shop-session-puppeteer");
  mkdirSync(shopSessionDir, { recursive: true });

  const { browser, page } = await connect({
    headless: false,
    turnstile: true,
    customConfig: {
      userDataDir: shopSessionDir,
    },
    args: [
      "--test-type",
      "--hide-crash-restore-bubble",
      "--disable-session-crashed-bubble",
    ],
  });

  // Create the mutex for request serialization
  const mutex = new SimpleMutex();

  try {
    console.log(`Navigating to shop page…\n`);

    await page.goto(SHOP_TARGET_URL, { waitUntil: "domcontentloaded", timeout: 60000 });

    // Start the proxy server immediately — it will return 503 until session is ready
    const server = startProxyServer(page, mutex);

    // Wait for initial cookie capture before starting keep-alive
    const success = await startHarvesting(page);

    if (success) {
      startKeepAlive(page);

      console.log(`${"═".repeat(70)}`);
      console.log("✅ Initial capture complete. Harvester + Proxy running.");
      console.log(`   Proxy: http://localhost:${PROXY_PORT}`);
      console.log(`   Cookies checked every ${COOKIE_CHECK_INTERVAL_MS / 1000} seconds.`);
      console.log(`   Keep-alive (mouse sim) every ${KEEP_ALIVE_BASE_MS / 60000}–${(KEEP_ALIVE_BASE_MS + KEEP_ALIVE_JITTER_MS) / 60000} minutes.`);
      console.log("   ⚠️  NO auto-reload — if session drops, manually navigate back.");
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
