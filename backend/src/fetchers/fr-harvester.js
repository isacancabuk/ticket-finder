import { connect } from "puppeteer-real-browser";
import { writeFile, rename } from "fs/promises";
import path from "path";

// ── Configuration ─────────────────────────────────────────────────────
const COOKIE_CHECK_INTERVAL_MS = 10 * 1000;    // Check readiness every 10s
const KEEP_ALIVE_BASE_MS = 150 * 1000;          // Keep-alive base interval: 2.5min
const KEEP_ALIVE_JITTER_MS = 60 * 1000;         // Keep-alive jitter: up to +60s (so 2.5–3.5min)
const ISOLATED_SESSION_DIR = path.resolve("fr-session-puppeteer");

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

  // 4. Queue-it cookies (Optional but highly recommended if queued)
  const queueItCookies = cookies.filter(c => c.name.startsWith("QueueITAccepted"));
  if (queueItCookies.length > 0) {
    results.queueIt = { ok: true, detail: `found ${queueItCookies.length} queue token(s)` };
  } else {
    results.queueIt = { ok: true, detail: "none found (not queued or bypass not solved yet)" };
  }

  // We are "ready" if we have at least the core Akamai and Session tokens
  const ready = map._abck && map.JSESSIONID && map.BID;

  return { ready, issues, results };
}

/**
 * Write harvested cookies atomically to prevent reading a half-written file.
 */
async function atomicWriteCookies(cookieData) {
  const tmpPath = "fr-cookies.json.tmp";
  const finalPath = "fr-cookies.json";
  const json = JSON.stringify(cookieData, null, 2);
  await writeFile(tmpPath, json, "utf-8");
  await rename(tmpPath, finalPath);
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
 * Background Keep-Alive
 */
function startKeepAlive(page) {
  function scheduleNext() {
    const jitter = Math.random() * KEEP_ALIVE_JITTER_MS;
    const intervalMs = KEEP_ALIVE_BASE_MS + jitter;

    return setTimeout(async () => {
      const now = new Date().toLocaleTimeString();
      try {
        console.log(`[${now}] 💓 Keep-alive: performing background reload to refresh Akamai session...`);
        
        await page.reload({
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });

        console.log(`[${now}] ✓ Reload successful — Akamai telemetry processed`);
      } catch (err) {
        if (err.message.includes("Session closed") || err.message.includes("Target closed")) {
          console.log(`[${now}] ⚠️ Browser tab closed — stopping keep-alive`);
          return;
        }
        console.warn(`[${now}] ⚠️ Keep-alive reload encountered warning: ${err.message}`);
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
  console.log("🎟️  TICKETMASTER FR Cookie Harvester & Keep-Alive Daemon");
  console.log(`${"═".repeat(70)}`);
  console.log(`Default Target: ${TARGET_URL}`);
  console.log(`Session Dir:    ${ISOLATED_SESSION_DIR}`);
  console.log(`${"═".repeat(70)}\n`);

  console.log("Scraping Gates:");
  console.log("  1. Connects using dynamic Chrome session (puppeteer-real-browser)");
  console.log("  2. Lets you solve Queue-it or Captchas manually in the opened browser window");
  console.log("  3. Writes complete cookie header and User-Agent to fr-cookies.json");
  console.log("  4. Automatically runs keep-alive loads to prevent Akamai 403s\n");

  console.log("─── LAUNCHING CHROMIUM (PLEASE DO NOT CLOSE THE BROWSER WINDOW) ───\n");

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

    console.log(`Navigating to Celine Dion page…`);
    await page.goto(TARGET_URL, { waitUntil: "domcontentloaded", timeout: 45000 });

    console.log("\n─── SOLVE CAPTCHAS OR LOG IN ON THE CHROMIUM WINDOW NOW ───\n");

    const success = await startHarvesting(page, userAgent);

    if (success) {
      startKeepAlive(page);

      console.log(`${"═".repeat(70)}`);
      console.log("✅ Cookie Harvesting Active");
      console.log(`   Keep-alive reloads running every ${KEEP_ALIVE_BASE_MS / 60000}–${(KEEP_ALIVE_BASE_MS + KEEP_ALIVE_JITTER_MS) / 60000} minutes.`);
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
