import { connect } from "puppeteer-real-browser";
import { writeFile, rename } from "fs/promises";
import path from "path";

// ── Configuration ─────────────────────────────────────────────────────
const COOKIE_CHECK_INTERVAL_MS = 10 * 1000;    // Check readiness every 10s
const KEEP_ALIVE_BASE_MS = 60 * 1000;           // Keep-alive base interval: 1min
const KEEP_ALIVE_JITTER_MS = 30 * 1000;         // Keep-alive jitter: up to +30s (60-90s)
const COOKIE_REFRESH_EVERY_N_TICKS = 3;         // In-page HTTP touch every 3rd keep-alive tick (~3-4.5 min)
const ISOLATED_SESSION_DIR = path.resolve("fr-session-puppeteer");
const COOKIE_FILE = "fr-cookies.json";

// Canonical Ticketmaster FR Target URL
const TARGET_URL = "https://www.ticketmaster.fr/fr/manifestation/celine-dion-billet/idmanif/655006";

/**
 * Checks if cookies are present and logs their status.
 *
 * @param {object[]} cookies - array of puppeteer cookie objects
 * @returns {{ ready: boolean, issues: string[], results: object }}
 */
function checkCookieReadiness(cookies) {
  const map = {};
  for (const c of cookies) map[c.name] = c.value;

  const results = {};
  const issues = [];

  // 1. _abck (Akamai security)
  results._abck = map._abck
    ? { ok: true, detail: `present (${map._abck.substring(0, 15)}...)` }
    : { ok: false, detail: "MISSING (Critical for Akamai bypass)" };
  if (!map._abck) issues.push("_abck");

  // 2. JSESSIONID (Session identifier)
  results.JSESSIONID = map.JSESSIONID
    ? { ok: true, detail: `present (${map.JSESSIONID.substring(0, 15)}...)` }
    : { ok: false, detail: "MISSING (Critical session token)" };
  if (!map.JSESSIONID) issues.push("JSESSIONID");

  // 3. BID (Browser identification)
  results.BID = map.BID
    ? { ok: true, detail: `present (${map.BID.substring(0, 15)}...)` }
    : { ok: false, detail: "MISSING" };
  if (!map.BID) issues.push("BID");

  // 4. Queue-it cookies (Optional)
  const queueItCookies = cookies.filter(c => c.name.startsWith("QueueITAccepted"));
  if (queueItCookies.length > 0) {
    results.queueIt = { ok: true, detail: `found ${queueItCookies.length} queue token(s)` };
  } else {
    results.queueIt = { ok: true, detail: "none found (not queued or bypass not active)" };
  }

  // We are "ready" if we have at least the core Akamai and Session tokens
  const ready = map._abck && map.JSESSIONID && map.BID;

  return { ready, issues, results };
}

/**
 * Write harvested cookies atomically to prevent reading a half-written file.
 */
async function atomicWriteCookies(cookieData) {
  const tmpPath = `${COOKIE_FILE}.tmp`;
  const json = JSON.stringify(cookieData, null, 2);
  await writeFile(tmpPath, json, "utf-8");
  await rename(tmpPath, COOKIE_FILE);
}

/**
 * Page State Validation
 */
async function validatePageState(page) {
  try {
    const url = page.url();

    // Check if on Queue-it waiting room
    if (url.includes("wait.ticketmaster.fr")) {
      return { valid: false, queueIt: true, reason: "Queue-it waiting room detected" };
    }

    // Must be on ticketmaster.fr domain
    if (!url.includes("ticketmaster.fr")) {
      return { valid: false, queueIt: false, reason: `Page is NOT on ticketmaster.fr domain (current: ${url.substring(0, 80)}…)` };
    }

    // Check for access restriction or captcha challenge
    const isBlocked = await page.evaluate(() => {
      const bodyText = document.body?.innerText || "";
      return bodyText.includes("Access Denied")
          || bodyText.includes("Access is temporarily restricted")
          || !!document.querySelector(".captcha-container, #challenge-running");
    }).catch(() => false);

    if (isBlocked) {
      return { valid: false, queueIt: false, blocked: true, reason: "Akamai / Captcha challenge detected on page" };
    }

    return { valid: true, queueIt: false, reason: `On ticketmaster.fr ✓ (${url.substring(0, 60)}…)` };
  } catch (e) {
    return { valid: false, queueIt: false, reason: `Validation error: ${e.message}` };
  }
}

/**
 * Human-like Activity Simulation
 * Simulates natural mouse movements and small scroll to trigger Akamai telemetry
 * without full page reloads.
 */
async function simulateHumanActivity(page) {
  try {
    const viewport = page.viewport() || { width: 1280, height: 800 };
    const w = viewport.width;
    const h = viewport.height;

    // Generate 3-5 random mouse movements across viewport
    const moveCount = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < moveCount; i++) {
      const x = 100 + Math.floor(Math.random() * (w - 200));
      const y = 100 + Math.floor(Math.random() * (h - 200));
      await page.mouse.move(x, y, { steps: 5 + Math.floor(Math.random() * 8) });
      await new Promise(r => setTimeout(r, 150 + Math.random() * 400));
    }

    // Small smooth scroll (up or down, 40-150px)
    const scrollAmount = (Math.random() > 0.5 ? 1 : -1) * (40 + Math.floor(Math.random() * 110));
    await page.evaluate((delta) => {
      window.scrollBy({ top: delta, behavior: "smooth" });
    }, scrollAmount);

    return { success: true, moves: moveCount, scroll: scrollAmount };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

/**
 * Handles Queue-it waiting room if encountered
 */
async function handleQueueIt(page, timeoutMs = 5 * 60 * 1000) {
  const now = new Date().toLocaleTimeString();
  
  try {
    const currentUrl = page.url();
    if (!currentUrl.includes("wait.ticketmaster.fr")) {
      return true;
    }

    console.log(`[${now}] 🚧 Queue-it bekleme sayfası tespit edildi: ${currentUrl}`);

    try {
      await page.waitForSelector("button, .queue-it-button, a.btn", { timeout: 8000 });
      
      const clicked = await page.evaluate(() => {
        const links = document.querySelectorAll("a, button");
        for (const el of links) {
          const text = el.textContent || "";
          if (text.includes("Accéder") || text.includes("accéder") || text.includes("Enter")) {
            el.click();
            return true;
          }
        }
        const buttons = document.querySelectorAll("button[type='submit'], .queue-it-button, a.btn");
        if (buttons.length > 0) {
          buttons[0].click();
          return true;
        }
        return false;
      });

      if (clicked) {
        console.log(`[${now}] 🖱️ "Accéder salle d'attente" butonuna tıklandı`);
      }
    } catch {
      console.log(`[${now}] ℹ️ Buton bulunamadı — otomatik sıraya alınmış olabilir`);
    }

    console.log(`[${now}] ⏳ Sıranın geçmesi bekleniyor (max ${(timeoutMs / 60000).toFixed(1)} dk)...`);
    
    await page.waitForFunction(
      () => !window.location.href.includes("wait.ticketmaster.fr"),
      { timeout: timeoutMs, polling: 2000 }
    );

    const newUrl = page.url();
    console.log(`[${new Date().toLocaleTimeString()}] ✅ Sıra geçildi! Yeni URL: ${newUrl.substring(0, 80)}...`);
    return true;
  } catch (err) {
    console.warn(`[${now}] ⚠️ Queue-it otomatik geçilemedi (manuel çözebilirsiniz): ${err.message}`);
    return false;
  }
}

/**
 * Main Harvesting Loop
 */
async function startHarvesting(page, userAgent) {
  let initialCaptured = false;

  return new Promise((resolveInitial) => {
    const interval = setInterval(async () => {
      const now = new Date().toLocaleTimeString();

      try {
        const cookies = await page.cookies();
        const { ready, issues, results } = checkCookieReadiness(cookies);

        if (!ready) {
          console.log(`[${now}] ⏳ Session not fully initialized yet:`);
          if (!results._abck.ok) console.log(`         ❌ _abck: ${results._abck.detail}`);
          if (!results.JSESSIONID.ok) console.log(`         ❌ JSESSIONID: ${results.JSESSIONID.detail}`);
          if (!results.BID.ok) console.log(`         ❌ BID: ${results.BID.detail}`);
          return;
        }

        // Everything is ready!
        const cookieString = cookies.map(c => `${c.name}=${c.value}`).join("; ");
        const cookieMap = {};
        for (const c of cookies) cookieMap[c.name] = c.value;

        const dataToWrite = {
          cookieString,
          userAgent,
          cookies: cookieMap,
          _harvestedAt: Date.now()
        };

        await atomicWriteCookies(dataToWrite);

        if (!initialCaptured) {
          console.log(`\n[${now}] ${"═".repeat(60)}`);
          console.log(`[${now}] ✅ TICKETMASTER FR COOKIES CAPTURED`);
          console.log(`[${now}] ${"═".repeat(60)}`);
          console.log(`[${now}]   📋 Total cookies: ${cookies.length}`);
          console.log(`[${now}]   🛡️ _abck: present`);
          console.log(`[${now}]   🔑 JSESSIONID: present`);
          console.log(`[${now}]   🎫 Queue-it status: ${results.queueIt.detail}`);
          console.log(`[${now}]   🌐 User-Agent synchronized with backend`);
          console.log(`[${now}] ${"═".repeat(60)}\n`);
          initialCaptured = true;
          resolveInitial(true);
        } else {
          console.log(`[${now}] 🔄 FR cookies refreshed (${cookies.length} active cookies)`);
        }
      } catch (e) {
        if (e.message.includes("Session closed") || e.message.includes("Target closed")) {
          clearInterval(interval);
          if (!initialCaptured) resolveInitial(false);
        } else {
          console.error(`[${now}] ❌ Cookie capture error: ${e.message}`);
        }
      }
    }, COOKIE_CHECK_INTERVAL_MS);
  });
}

/**
 * Hybrid Background Keep-Alive
 * Layer 1 (Every tick): Human mouse moves + scroll (keeps client-side Akamai sensor active)
 * Layer 2 (Every Nth tick): In-page lightweight fetch (resets server-side session TTL without full page reload)
 */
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
        // Step 1: Validate page state
        const pageState = await validatePageState(page);

        if (!pageState.valid) {
          if (pageState.queueIt) {
            console.log(`[${now}] 🚧 Keep-alive #${keepAliveCount}: Queue-it bekleme odası tespit edildi`);
            await handleQueueIt(page);
          } else {
            console.log(`[${now}] ⚠️ Keep-alive #${keepAliveCount}: ${pageState.reason}`);
          }
          scheduleNext();
          return;
        }

        // Step 2: Simulate human activity (mouse + scroll) — EVERY tick
        const activity = await simulateHumanActivity(page);

        // Step 3: In-page lightweight HTTP touch — EVERY Nth tick
        let touchResult = null;
        if (keepAliveCount % COOKIE_REFRESH_EVERY_N_TICKS === 0) {
          try {
            touchResult = await page.evaluate(async () => {
              try {
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 10000);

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
          } catch (evalErr) {
            touchResult = { ok: false, error: evalErr.message };
          }
        }

        // Log results
        const parts = [];
        if (activity.success) {
          parts.push(`${activity.moves} mouse moves, scroll=${activity.scroll > 0 ? "↓" : "↑"}${Math.abs(activity.scroll)}px`);
        } else {
          parts.push(`mouse-sim failed: ${activity.error}`);
        }

        if (touchResult) {
          if (touchResult.ok) {
            parts.push(`🔑 in-page touch OK (HTTP ${touchResult.status})`);
          } else {
            parts.push(`⚠️ in-page touch failed: ${touchResult.error}`);
          }
        }

        console.log(`[${now}] 💓 Keep-alive #${keepAliveCount}: ${parts.join(" | ")} (next in ${nextMinutes}min)`);
      } catch (err) {
        if (err.message.includes("Session closed") || err.message.includes("Target closed")) {
          console.log(`[${now}] ⚠️ Browser tab closed — stopping keep-alive`);
          return;
        }
        console.warn(`[${now}] ⚠️ Keep-alive encountered warning: ${err.message}`);
      }

      scheduleNext();
    }, intervalMs);
  }

  scheduleNext();
}

/**
 * Executable Entry
 */
async function main() {
  console.log(`\n${"═".repeat(70)}`);
  console.log("🎟️  TICKETMASTER FR Cookie Harvester & Keep-Alive Daemon (v2 Hybrid)");
  console.log(`${"═".repeat(70)}`);
  console.log(`Target:         ${TARGET_URL}`);
  console.log(`Session Dir:    ${ISOLATED_SESSION_DIR}`);
  console.log(`Cookie File:    ${COOKIE_FILE}`);
  console.log(`${"═".repeat(70)}\n`);

  console.log("Keep-alive Strategy:");
  console.log(`  Layer 1: Human mouse moves + smooth scroll every ${KEEP_ALIVE_BASE_MS / 1000}–${(KEEP_ALIVE_BASE_MS + KEEP_ALIVE_JITTER_MS) / 1000}s`);
  console.log(`  Layer 2: In-page lightweight HTTP touch every ${COOKIE_REFRESH_EVERY_N_TICKS} ticks (~${(KEEP_ALIVE_BASE_MS * COOKIE_REFRESH_EVERY_N_TICKS / 60000).toFixed(1)} min)`);
  console.log("  Layer 3: Zero full page reloads to prevent Akamai bans and Queue-it triggers\n");

  console.log("─── LAUNCHING CHROMIUM (LÜTFEN TARAYICI PENCERESİNİ KAPATMAYIN) ───\n");

  const { browser, page } = await connect({
    headless: false,
    turnstile: true,
    customArgs: [
      `--user-data-dir=${ISOLATED_SESSION_DIR}`
    ]
  });

  try {
    const userAgent = await page.evaluate(() => navigator.userAgent);
    console.log(`Browser running with User-Agent: ${userAgent}`);

    console.log(`Navigating to Celine Dion target page…`);
    await page.goto(TARGET_URL, { waitUntil: "domcontentloaded", timeout: 60000 });

    console.log("\n─── SOLVE CAPTCHAS OR LOG IN ON THE CHROMIUM WINDOW NOW ───\n");

    const success = await startHarvesting(page, userAgent);

    if (success) {
      startKeepAlive(page);

      console.log(`${"═".repeat(70)}`);
      console.log("✅ Cookie Harvesting Active + Hybrid Keep-Alive Enabled");
      console.log("   Cookies will refresh dynamically in the background.");
      console.log("   Leave this browser window open in the background to sustain your session.");
      console.log(`${"═".repeat(70)}\n`);
    } else {
      console.error("❌ Session was closed before initial cookies could be captured.");
      process.exit(1);
    }
  } catch (err) {
    console.error(`❌ Harvester fatal error: ${err.message}`);
    process.exit(1);
  }
}

main().catch(console.error);
