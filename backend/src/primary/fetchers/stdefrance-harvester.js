import { connect } from "puppeteer-real-browser";
import { writeFile, readFile, rename } from "fs/promises";
import fs from "fs";
import path from "path";
import express from "express";
import { Mutex } from "async-mutex";

// ── Configuration ─────────────────────────────────────────────────────
const COOKIE_CHECK_INTERVAL_MS = 15 * 1000;    // Check readiness every 15s
const KEEP_ALIVE_BASE_MS = 150 * 1000;          // Keep-alive base interval: 2.5min
const KEEP_ALIVE_JITTER_MS = 90 * 1000;         // Keep-alive jitter: up to +90s (so 2.5–4min)

const ISOLATED_SESSION_DIR = path.resolve("stdefrance-session-puppeteer");
const COOKIE_FILE = "stdefrance-cookies.json";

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

// Proxy server port
const PROXY_PORT = 3851;

// Stade de France bilet seçim sayfası
const STDEFRANCE_TARGET_URL =
  "https://billets.stadefrance.com/selection/event/date?productId=10229932878647&lang=en";

// Cookie refresh every Nth keep-alive tick (HTTP touch to keep server-side session alive)
const COOKIE_REFRESH_EVERY_N_TICKS = 2; // HTTP refresh every 2nd keep-alive (≈5-8 min)

// ── DataDome Block Recovery ───────────────────────────────────────────
const DATADOME_RECOVERY_COOLDOWN_MS = 5 * 60 * 1000; // Wait 5 minutes before auto-recovery
let datadomeBlockDetectedAt = null;  // Timestamp when block was first detected
let datadomeRecoveryAttempts = 0;    // Number of recovery attempts since last success

// ── Readiness Check ───────────────────────────────────────────────────
// All conditions must pass before cookies are written to JSON file.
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

  // 4. AcpAT-* — any variant of the auth token (Stade de France uses AcpAT-v3-q-SESDF)
  const authCookie = cookies.find(
    (c) => c.name.startsWith("AcpAT"),
  );
  results.sdfAuth = authCookie
    ? { ok: true, detail: authCookie.name }
    : { ok: false, detail: "MISSING (no AcpAT-* cookie found)" };

  const issues = Object.entries(results)
    .filter(([, v]) => !v.ok)
    .map(([k, v]) => `${k}: ${v.detail}`);

  return { ready: issues.length === 0, issues, results, map };
}

// ── Page State Validation ─────────────────────────────────────────────
async function validatePageState(page) {
  try {
    const url = page.url();

    // Must be on stadefrance.com domain
    if (!url.includes("stadefrance.com")) {
      return { valid: false, blocked: false, reason: `Page is NOT on Stade de France domain (current: ${url.substring(0, 80)}…)` };
    }

    // Check if DataDome has blocked the page
    const isBlocked = await page.evaluate(() => {
      const bodyText = document.body?.innerText || "";
      // DataDome block indicators
      return bodyText.includes("Access is temporarily restricted")
          || bodyText.includes("unusual activity")
          || bodyText.includes("temporarily restricted")
          || !!document.querySelector(".captcha-container")
          || (document.title && document.title.toLowerCase().includes("blocked"));
    }).catch(() => false);

    if (isBlocked) {
      return { valid: false, blocked: true, reason: "DataDome block page detected — Access is temporarily restricted" };
    }

    return { valid: true, blocked: false, reason: `On Stade de France domain ✓ (${url.substring(0, 60)}…)` };
  } catch (e) {
    return { valid: false, blocked: false, reason: `Validation error: ${e.message}` };
  }
}

// ── Atomic Cookie File Write ──────────────────────────────────────────
async function atomicWriteCookies(cookieData) {
  const tmpPath = `${COOKIE_FILE}.tmp`;
  const json = JSON.stringify(cookieData, null, 2);
  await writeFile(tmpPath, json, "utf-8");
  await rename(tmpPath, COOKIE_FILE);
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

// ── Cookie Harvesting Loop ────────────────────────────────────────────
async function startHarvesting(page) {
  let initialCaptured = false;

  return new Promise((resolveInitial) => {
    const interval = setInterval(async () => {
      const now = new Date().toLocaleTimeString();

      try {
        const cookies = await page.cookies();
        const { ready, issues, results } = checkCookieReadiness(cookies);

        // ── Not ready yet — log what's missing ──
        if (!ready) {
          console.log(`[${now}] ⏳ SdF session not ready yet:`);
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
          console.log(`[${now}] ⏳ Cookies ready but page state invalid:`);
          console.log(`         ❌ ${pageValidation.reason}`);
          return;
        }

        // ── Everything passed — write cookies atomically ──
        const cookieMap = {};
        for (const c of cookies) cookieMap[c.name] = c.value;
        cookieMap["_harvestedAt"] = Date.now();

        // Wrap under "stdefrance" key
        const allCookies = { stdefrance: cookieMap };

        // Atomic write: tmp file + rename
        await atomicWriteCookies(allCookies);

        if (!initialCaptured) {
          console.log(`\n[${now}] ${"═".repeat(60)}`);
          console.log(`[${now}] ✅ STADE DE FRANCE COOKIES CAPTURED SUCCESSFULLY`);
          console.log(`[${now}] ${"═".repeat(60)}`);
          console.log(`[${now}]   📋 Cookie count: ${Object.keys(cookieMap).length - 1}`);
          console.log(`[${now}]   🔑 Session: ${results.session.detail}`);
          console.log(`[${now}]   🛡️ CACHE_PKP_TOKEN: present`);
          console.log(`[${now}]   🔐 SdF auth: ${results.sdfAuth.detail}`);
          console.log(`[${now}]   📄 Page: ${pageValidation.reason}`);
          console.log(`[${now}] ${"═".repeat(60)}\n`);
          initialCaptured = true;
          resolveInitial(true);
        } else {
          console.log(`[${now}] 🔄 SdF cookies refreshed (${Object.keys(cookieMap).length - 1} cookies)`);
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
// Two-layered approach (same as FIFA Shop harvester):
//
// Layer 1 (every tick): Mouse movements + scroll
//   → Keeps DataDome's CLIENT-SIDE JS happy (inactivity timer reset)
//   → No HTTP requests, no bot signals
//
// Layer 2 (every Nth tick): Lightweight HTTP touch
//   → Keeps DataDome's SERVER-SIDE session alive
//   → Without this, datadome cookie expires after ~30 min even with mouse activity
//   → Uses current page URL with credentials: "include"
//   → No redirect:"manual" (that was a bot signal)
//
// Recovery philosophy:
//   → If session drops, DO NOT auto-reload/navigate (triggers challenge)
//   → Log loudly, user recovers manually
//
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
        // Step 1: Check if we're still on the SdF domain
        const pageState = await validatePageState(page);

        if (!pageState.valid) {
          if (pageState.blocked) {
            // ── DataDome block detected — attempt auto-recovery after cooldown ──
            if (!datadomeBlockDetectedAt) {
              datadomeBlockDetectedAt = Date.now();
              console.log(
                `[${now}] 🚫 Keep-alive #${keepAliveCount}: DataDome BLOCK detected!`,
              );
              console.log(
                `[${now}]    🧊 Cooldown başlatıldı: ${DATADOME_RECOVERY_COOLDOWN_MS / 60000} dakika bekleniyor…`,
              );
            }

            const elapsed = Date.now() - datadomeBlockDetectedAt;
            const remaining = DATADOME_RECOVERY_COOLDOWN_MS - elapsed;

            if (remaining > 0) {
              console.log(
                `[${now}] 🧊 Keep-alive #${keepAliveCount}: DataDome cooldown — ${(remaining / 1000).toFixed(0)}s kaldı`,
              );
            } else {
              // Cooldown expired — attempt recovery by navigating back
              datadomeRecoveryAttempts++;
              console.log(
                `[${now}] 🔄 Keep-alive #${keepAliveCount}: DataDome recovery attempt #${datadomeRecoveryAttempts}…`,
              );
              try {
                await page.goto(STDEFRANCE_TARGET_URL, {
                  waitUntil: "domcontentloaded",
                  timeout: 30000,
                });
                // Wait a moment and re-check
                await new Promise(r => setTimeout(r, 3000));
                const recheck = await validatePageState(page);
                if (recheck.valid) {
                  console.log(
                    `[${now}] ✅ DataDome recovery SUCCESSFUL! Resuming normal operation.`,
                  );
                  datadomeBlockDetectedAt = null;
                  datadomeRecoveryAttempts = 0;
                } else {
                  // Still blocked — reset cooldown timer for next attempt
                  console.log(
                    `[${now}] ❌ Recovery failed (still blocked). Waiting another ${DATADOME_RECOVERY_COOLDOWN_MS / 60000} min…`,
                  );
                  datadomeBlockDetectedAt = Date.now();
                }
              } catch (navErr) {
                console.error(
                  `[${now}] ❌ Recovery navigation failed: ${navErr.message}`,
                );
                datadomeBlockDetectedAt = Date.now();
              }
            }
          } else {
            // Not on domain and not DataDome block
            console.log(
              `[${now}] ⚠️ Keep-alive #${keepAliveCount}: Page left SdF domain`,
            );
            console.log(
              `[${now}]    ❌ ${pageState.reason}`,
            );
            console.log(
              `[${now}]    ℹ️  Lütfen tarayıcıda manuel olarak SdF sayfasına geri dönün.`,
            );
          }
          scheduleNext();
          return;
        }

        // If we were previously blocked but now valid, reset tracking
        if (datadomeBlockDetectedAt) {
          console.log(
            `[${now}] ✅ Keep-alive #${keepAliveCount}: DataDome block cleared! Resuming normal operation.`,
          );
          datadomeBlockDetectedAt = null;
          datadomeRecoveryAttempts = 0;
        }

        // Step 2: Simulate human activity (mouse + scroll) — EVERY tick
        const activity = await simulateHumanActivity(page);

        // Step 3: Server-side cookie refresh — every Nth tick
        // Fetches a lightweight resource on the SdF domain to keep
        // the datadome cookie alive on DataDome's servers.
        let cookieRefreshResult = null;
        if (keepAliveCount % COOKIE_REFRESH_EVERY_N_TICKS === 0) {
          try {
            cookieRefreshResult = await page.evaluate(async () => {
              try {
                // Fetch the current page URL with credentials to trigger
                // DataDome's JS interceptors, which:
                //   1. Sends a signal to DataDome's API (api-js.datadome.co)
                //   2. Gets a fresh datadome cookie back
                //   3. Resets the server-side session TTL
                //
                // AbortController cancels after headers arrive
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
        onDomain: pageState.valid,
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
        console.log(`[${now}] 🔌 Proxy /api/availability — browser not on domain: ${pageState.reason}`);
        proxyStats.failedRequests++;
        res.status(503).json({
          error: "BROWSER_NOT_READY",
          reason: pageState.reason,
          message: "Browser is not on the Stade de France domain. Please navigate back manually.",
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

      // Simulate human activity before fetch
      await simulateHumanActivity(page);

      const availUrl =
        `https://billets.stadefrance.com/tnwr/v1/secure/seatmap/availability` +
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
              "X-Secutix-Host": "billets.stadefrance.com",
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
        console.log(`[${now}]    ❌ Availability API error: status=${result.status} (${latency}ms)`);
        res.status(502).json({
          error: "FETCH_FAILED",
          httpStatus: result.status,
          message: result.error || `Unexpected status ${result.status}`,
        });
      }
    } catch (e) {
      proxyStats.failedRequests++;
      console.error(`[${now}]    ❌ Proxy availability error: ${e.message}`);
      res.status(500).json({ error: "PROXY_ERROR", message: e.message });
    } finally {
      mutex.release();
    }
  });

  // ── GET /api/metadata ───────────────────────────────────────────────
  app.get("/api/metadata", async (req, res) => {
    const { productId } = req.query;
    const now = new Date().toLocaleTimeString();
    proxyStats.totalRequests++;

    if (!productId) {
      res.status(400).json({ error: "Missing productId query param" });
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
      console.log(`[${now}] 🔌 Proxy /api/metadata — productId=${productId}`);

      await simulateHumanActivity(page);

      const pageUrl = `https://billets.stadefrance.com/selection/event/date?productId=${productId}`;
      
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
              "X-Secutix-Host": "billets.stadefrance.com",
            },
          });
          const text = await resp.text();
          return { status: resp.status, body: text, redirected: resp.redirected };
        } catch (e) {
          return { status: -1, error: e.message };
        }
      }, pageUrl);

      const latency = Date.now() - fetchStart;

      if (result.status === 200) {
        proxyStats.successfulRequests++;
        console.log(`[${now}]    ✅ Metadata page fetch success (${latency}ms)`);
        
        // Extract performanceId from HTML body
        const body = result.body;
        const perfMatch = body.match(/<input[^>]*id="performanceId"[^>]*value="(\d+)"/);
        const performanceId = perfMatch ? perfMatch[1] : null;

        let eventName = null;
        let eventDate = null;
        let eventLocation = null;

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

        if (performanceId) {
          res.status(200).json({ performanceId, productId, eventName, eventDate, eventLocation });
        } else {
          res.status(422).json({ error: "PARSE_ERROR", message: "performanceId not found in page" });
        }
      } else if (result.status === 403) {
        proxyStats.failedRequests++;
        console.log(`[${now}]    ⚠️ Metadata fetch 403 (${latency}ms) — DataDome block`);
        res.status(403).json({ error: "DATADOME_BLOCKED", httpStatus: 403 });
      } else {
        proxyStats.failedRequests++;
        console.log(`[${now}]    ❌ Metadata fetch error: HTTP ${result.status}`);
        res.status(502).json({ error: "FETCH_FAILED", httpStatus: result.status });
      }
    } catch (e) {
      proxyStats.failedRequests++;
      console.error(`[${now}]    ❌ Proxy metadata error: ${e.message}`);
      res.status(500).json({ error: "PROXY_ERROR", message: e.message });
    } finally {
      mutex.release();
    }
  });

  app.listen(PROXY_PORT, () => {
    console.log(`\n[PROXY] 🌐 Express Server running on port ${PROXY_PORT}`);
    console.log(`[PROXY]    👉 Health: http://localhost:${PROXY_PORT}/health`);
    console.log(`[PROXY]    👉 Metadata: http://localhost:${PROXY_PORT}/api/metadata?productId=...`);
    console.log(`[PROXY]    👉 Avail: http://localhost:${PROXY_PORT}/api/availability?perfId=...&productId=...\n`);
  });
}

// ── Main Entry Point ──────────────────────────────────────────────────
async function main() {
  console.log(`\n${"═".repeat(70)}`);
  console.log("🏟️  Stade de France Cookie Harvester (v2 — Hybrid Keep-Alive)");
  console.log(`${"═".repeat(70)}`);
  console.log(`Target: ${STDEFRANCE_TARGET_URL}`);
  console.log(`Cookie file: ${COOKIE_FILE}`);
  console.log(`${"═".repeat(70)}\n`);

  console.log("Readiness gates before cookies are saved:");
  console.log("  1. datadome cookie must exist");
  console.log("  2. STX_SESSION or PKP_ID must exist");
  console.log("  3. CACHE_PKP_TOKEN must exist");
  console.log("  4. AcpAT-* auth token must exist");
  console.log("  5. Page must be on stadefrance.com domain");
  console.log(`\nKeep-alive strategy (FIFA Shop hybrid model):`);
  console.log(`  Layer 1: Mouse movements + scroll EVERY ${KEEP_ALIVE_BASE_MS / 1000}–${(KEEP_ALIVE_BASE_MS + KEEP_ALIVE_JITTER_MS) / 1000}s`);
  console.log(`  Layer 2: HTTP cookie refresh every ${COOKIE_REFRESH_EVERY_N_TICKS}nd tick (~${(KEEP_ALIVE_BASE_MS * COOKIE_REFRESH_EVERY_N_TICKS / 60000).toFixed(0)}–${((KEEP_ALIVE_BASE_MS + KEEP_ALIVE_JITTER_MS) * COOKIE_REFRESH_EVERY_N_TICKS / 60000).toFixed(0)} min)`);
  console.log(`  Recovery: NO auto-reload (manual recovery to avoid DataDome challenge)\n`);

  console.log("─── DATADOME CAPTCHA ÇIKARSA BROWSER'DA ÇÖZ ───");
  console.log("─── Bilet seçim sayfası yüklenene kadar bekle ───\n");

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

  const { browser, page } = await connect({
    headless: false,
    turnstile: true,
    args,
  });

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
      console.log(`[HARVESTER-STDEFRANCE] 📐 Chrome penceresi konumlandırıldı: ${left},${top} (${width}x${height})`);
    } catch (e) {
      console.warn(`[HARVESTER-STDEFRANCE] ⚠️ Window bounds ayarlanamadı: ${e.message}`);
    }
  }

  const cleanup = async () => {
    try {
      if (browser) await browser.close();
    } catch {}
    process.exit(0);
  };
  process.on("SIGINT", cleanup);
  process.on("SIGTERM", cleanup);

  try {
    console.log(`Navigating to Stade de France ticket page…\n`);

    await page.goto(STDEFRANCE_TARGET_URL, { waitUntil: "domcontentloaded", timeout: 60000 });

    // Wait for initial cookie capture before starting keep-alive
    const success = await startHarvesting(page);

    const mutex = new Mutex();

    if (success) {
      startKeepAlive(page);
      startProxyServer(page, mutex);

      console.log(`${"═".repeat(70)}`);
      console.log("✅ Initial capture complete. Harvester will continue running.");
      console.log("   Cookies are refreshed every 15 seconds (when readiness passes).");
      console.log(`   Keep-alive strategy: Hybrid (Mouse + HTTP)`);
      console.log(`     Layer 1: Mouse movements every ${KEEP_ALIVE_BASE_MS / 60000}–${(KEEP_ALIVE_BASE_MS + KEEP_ALIVE_JITTER_MS) / 60000} min`);
      console.log(`     Layer 2: HTTP cookie refresh every ${COOKIE_REFRESH_EVERY_N_TICKS}nd tick`);
      console.log("   Recovery: Manual only (no auto-reload).");
      console.log("   Cookie writes are atomic (tmp+rename).");
      console.log("   Keep this browser open. Close it when done.");
      console.log(`${"═".repeat(70)}\n`);
    } else {
      console.error("❌ Cookie harvesting failed (browser was closed before capture).");
      process.exit(1);
    }
  } catch (e) {
    console.error(`❌ Fatal error: ${e.message}`);
    process.exit(1);
  }
}

main().catch(console.error);
