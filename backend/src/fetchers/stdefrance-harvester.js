import { connect } from "puppeteer-real-browser";
import { writeFile, readFile, rename } from "fs/promises";

// ── Configuration ─────────────────────────────────────────────────────
const COOKIE_CHECK_INTERVAL_MS = 15 * 1000;    // Check readiness every 15s
const KEEP_ALIVE_BASE_MS = 150 * 1000;          // Keep-alive base interval: 2.5min
const KEEP_ALIVE_JITTER_MS = 90 * 1000;         // Keep-alive jitter: up to +90s (so 2.5–4min)

const COOKIE_FILE = "stdefrance-cookies.json";

// Stade de France bilet seçim sayfası
const STDEFRANCE_TARGET_URL =
  "https://billets.stadefrance.com/selection/event/date?productId=10229913747730";

// Cookie refresh every Nth keep-alive tick (HTTP touch to keep server-side session alive)
const COOKIE_REFRESH_EVERY_N_TICKS = 2; // HTTP refresh every 2nd keep-alive (≈5-8 min)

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

    // Accept any page on the stadefrance domain
    if (url.includes("stadefrance.com")) {
      return { valid: true, reason: `On Stade de France domain ✓ (${url.substring(0, 60)}…)` };
    }

    return { valid: false, reason: `Page is NOT on Stade de France domain (current: ${url.substring(0, 80)}…)` };
  } catch (e) {
    return { valid: false, reason: `Validation error: ${e.message}` };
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
          // Session has been lost — DO NOT reload/navigate
          console.log(
            `[${now}] ⚠️ Keep-alive #${keepAliveCount}: Page left SdF domain`,
          );
          console.log(
            `[${now}]    ❌ ${pageState.reason}`,
          );
          console.log(
            `[${now}]    ℹ️  Lütfen tarayıcıda manuel olarak SdF sayfasına geri dönün.`,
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

  const { browser, page } = await connect({
    headless: false,
    turnstile: true,
  });

  try {
    console.log(`Navigating to Stade de France ticket page…\n`);

    await page.goto(STDEFRANCE_TARGET_URL, { waitUntil: "domcontentloaded", timeout: 60000 });

    // Wait for initial cookie capture before starting keep-alive
    const success = await startHarvesting(page);

    if (success) {
      startKeepAlive(page);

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
