import { connect } from "puppeteer-real-browser";
import { writeFile, readFile, rename } from "fs/promises";
import path from "path";

// ── Configuration ─────────────────────────────────────────────────────
const COOKIE_CHECK_INTERVAL_MS = 10 * 1000;    // Check readiness every 10s
const KEEP_ALIVE_BASE_MS = 150 * 1000;          // Keep-alive base interval: 2.5min
const KEEP_ALIVE_JITTER_MS = 60 * 1000;         // Keep-alive jitter: up to +60s (so 2.5–3.5min)
const ISOLATED_SESSION_DIR = path.resolve("fr-session-puppeteer");

// ── Rotation Configuration ────────────────────────────────────────────
const TARGETS_FILE_PATH = path.resolve("fr-queueit-targets.json");
const TARGETS_CHECK_INTERVAL_MS = 15 * 1000;    // Check targets file every 15s
const TOTAL_CYCLE_MS = 30 * 60 * 1000;          // Total rotation cycle: 30 minutes
const MIN_SLOT_MS = 3 * 60 * 1000;              // Minimum slot per event: 3 minutes
const TARGET_MAX_AGE_MS = 60 * 60 * 1000;       // Auto-remove targets older than 1 hour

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
  let paused = false;

  function scheduleNext() {
    const jitter = Math.random() * KEEP_ALIVE_JITTER_MS;
    const intervalMs = KEEP_ALIVE_BASE_MS + jitter;

    return setTimeout(async () => {
      if (paused) {
        scheduleNext();
        return;
      }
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

  // Return control object to pause/resume keep-alive during navigation
  return {
    pause: () => { paused = true; },
    resume: () => { paused = false; },
  };
}

// ── Queue-it Rotation System ──────────────────────────────────────────

/**
 * Reads and cleans the Queue-it targets file.
 * Removes entries older than TARGET_MAX_AGE_MS (1 hour).
 * 
 * @returns {Promise<Object>} - { url: { lastSeen, eventId } }
 */
async function readAndCleanTargets() {
  let targets = {};
  try {
    const raw = await readFile(TARGETS_FILE_PATH, "utf-8");
    targets = JSON.parse(raw);
  } catch {
    return {};
  }

  const now = Date.now();
  let cleaned = false;

  for (const url of Object.keys(targets)) {
    if (now - (targets[url].lastSeen || 0) > TARGET_MAX_AGE_MS) {
      console.log(`[rotation] 🗑️ Removing stale target: ${url} (${((now - targets[url].lastSeen) / 60000).toFixed(0)} min old)`);
      delete targets[url];
      cleaned = true;
    }
  }

  if (cleaned) {
    try {
      const tmpPath = TARGETS_FILE_PATH + ".tmp";
      await writeFile(tmpPath, JSON.stringify(targets, null, 2), "utf-8");
      await rename(tmpPath, TARGETS_FILE_PATH);
    } catch (e) {
      console.warn(`[rotation] ⚠️ Failed to write cleaned targets: ${e.message}`);
    }
  }

  return targets;
}

/**
 * Calculates slot duration based on the number of extra targets.
 * Total cycle: 30 min divided equally among all events.
 * 
 * @param {number} extraTargetCount - Number of non-Celine targets
 * @returns {number} - Slot duration in ms (Infinity if no extras)
 */
function calculateSlotDuration(extraTargetCount) {
  if (extraTargetCount === 0) return Infinity;
  const totalEvents = 1 + extraTargetCount;
  return Math.max(MIN_SLOT_MS, Math.floor(TOTAL_CYCLE_MS / totalEvents));
}

/**
 * Handles Queue-it waiting room: clicks the entry button and waits for the queue to complete.
 * 
 * @param {object} page - Puppeteer page
 * @param {number} timeoutMs - Max time to wait for queue completion
 * @returns {Promise<boolean>} - true if queue was passed successfully
 */
async function handleQueueIt(page, timeoutMs = 5 * 60 * 1000) {
  const now = new Date().toLocaleTimeString();
  
  try {
    // Check if we're on a Queue-it waiting page
    const currentUrl = page.url();
    if (!currentUrl.includes("wait.ticketmaster.fr")) {
      return true; // No queue — already on the target page
    }

    console.log(`[${now}] 🚧 Queue-it bekleme sayfası tespit edildi: ${currentUrl}`);

    // Try to find and click the "Accéder salle d'attente" button
    try {
      await page.waitForSelector("#hlinkalialialialialialialialia, button, .queue-it-button", { timeout: 10000 });
      
      // Try to click the main queue entry button by evaluating the page
      const clicked = await page.evaluate(() => {
        // Strategy 1: Look for the specific Queue-it link/button
        const links = document.querySelectorAll("a, button");
        for (const el of links) {
          const text = el.textContent || "";
          if (text.includes("Accéder") || text.includes("accéder") || text.includes("Enter")) {
            el.click();
            return true;
          }
        }
        // Strategy 2: Look for any prominent button
        const buttons = document.querySelectorAll("button[type='submit'], .queue-it-button, a.btn");
        if (buttons.length > 0) {
          buttons[0].click();
          return true;
        }
        return false;
      });

      if (clicked) {
        console.log(`[${now}] 🖱️ "Accéder salle d'attente" butonuna tıklandı`);
      } else {
        console.log(`[${now}] ℹ️ Buton bulunamadı — otomatik sıraya alınmış olabilir`);
      }
    } catch {
      console.log(`[${now}] ℹ️ Buton bekleme timeout — sayfa direkt sıraya almış olabilir`);
    }

    // Wait for the queue to complete — URL should change from wait.ticketmaster.fr to www.ticketmaster.fr
    console.log(`[${now}] ⏳ Sıranın geçmesi bekleniyor (max ${(timeoutMs / 60000).toFixed(1)} dk)...`);
    
    await page.waitForFunction(
      () => !window.location.href.includes("wait.ticketmaster.fr"),
      { timeout: timeoutMs, polling: 2000 }
    );

    const newUrl = page.url();
    console.log(`[${new Date().toLocaleTimeString()}] ✅ Sıra geçildi! Yeni URL: ${newUrl.substring(0, 80)}...`);
    return true;
  } catch (err) {
    console.warn(`[${now}] ⚠️ Queue-it geçilemedi: ${err.message}`);
    return false;
  }
}

/**
 * Navigates to a target URL and handles Queue-it if necessary.
 * 
 * @param {object} page - Puppeteer page
 * @param {string} targetUrl - URL to navigate to
 * @returns {Promise<boolean>} - true if navigation was successful
 */
async function navigateToTarget(page, targetUrl) {
  const now = new Date().toLocaleTimeString();
  console.log(`\n[${now}] 🔄 Navigating to: ${targetUrl.substring(0, 80)}...`);

  try {
    await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
    
    // Check if Queue-it appeared
    const currentUrl = page.url();
    if (currentUrl.includes("wait.ticketmaster.fr")) {
      return await handleQueueIt(page);
    }

    console.log(`[${now}] ✅ Sayfa direkt açıldı (Queue-it yok)`);
    return true;
  } catch (err) {
    console.error(`[${now}] ❌ Navigation failed: ${err.message}`);
    return false;
  }
}

/**
 * Main rotation loop: alternates between Celine and Queue-it protected events.
 * Checks the targets file periodically and rotates the browser to each event.
 * 
 * @param {object} page - Puppeteer page
 * @param {string} userAgent - Browser user agent
 * @param {object} keepAliveControl - { pause(), resume() } to control keep-alive during navigation
 */
function startRotation(page, userAgent, keepAliveControl) {
  // Rotation state
  let currentTargetUrl = TARGET_URL; // Start on Celine
  let rotationQueue = [];            // [celineUrl, target1Url, target2Url, ...]
  let currentIndex = 0;              // Current position in the queue
  let slotStartTime = Date.now();    // When the current slot started
  let currentSlotDuration = Infinity; // Current slot duration (Infinity = stay forever)

  // Periodically check targets and manage rotation
  const checkInterval = setInterval(async () => {
    const now = new Date().toLocaleTimeString();

    try {
      // Read and clean targets
      const targets = await readAndCleanTargets();
      const targetUrls = Object.keys(targets);
      const extraCount = targetUrls.length;

      // Build the rotation queue: [Celine, ...extraTargets]
      const newQueue = [TARGET_URL, ...targetUrls];
      const newSlotDuration = calculateSlotDuration(extraCount);

      // Detect changes in targets
      const queueChanged = JSON.stringify(newQueue) !== JSON.stringify(rotationQueue);
      if (queueChanged) {
        rotationQueue = newQueue;
        currentSlotDuration = newSlotDuration;

        if (extraCount > 0) {
          const slotMin = (newSlotDuration / 60000).toFixed(1);
          console.log(`[${now}] 📋 Rotation queue updated: ${rotationQueue.length} events (${slotMin} dk/slot)`);
          rotationQueue.forEach((url, i) => {
            const label = url === TARGET_URL ? "Celine (base)" : targets[url]?.eventId || "unknown";
            const marker = i === currentIndex ? " ← CURRENT" : "";
            console.log(`         ${i + 1}. [${label}] ${url.substring(0, 60)}...${marker}`);
          });
        }
      }

      // Check if it's time to rotate
      if (currentSlotDuration === Infinity) return; // No extras, stay on Celine

      const elapsed = Date.now() - slotStartTime;
      if (elapsed < currentSlotDuration) return; // Slot not expired yet

      // Time to rotate to the next target
      currentIndex = (currentIndex + 1) % rotationQueue.length;
      const nextUrl = rotationQueue[currentIndex];

      if (nextUrl === currentTargetUrl) {
        // Same URL, just reset the timer
        slotStartTime = Date.now();
        return;
      }

      const nextLabel = nextUrl === TARGET_URL ? "Celine" : (targets[nextUrl]?.eventId || "unknown");
      console.log(`\n[${now}] ${"═".repeat(60)}`);
      console.log(`[${now}] 🔀 SLOT ROTATION: → ${nextLabel}`);
      console.log(`[${now}] ${"═".repeat(60)}`);

      // Pause keep-alive during navigation
      keepAliveControl.pause();

      const success = await navigateToTarget(page, nextUrl);
      
      if (success) {
        currentTargetUrl = nextUrl;
        console.log(`[${new Date().toLocaleTimeString()}] ✅ Now harvesting cookies from: ${nextLabel}`);
      } else {
        console.warn(`[${new Date().toLocaleTimeString()}] ⚠️ Navigation to ${nextLabel} failed, staying on current page`);
      }

      // Resume keep-alive and reset slot timer
      keepAliveControl.resume();
      slotStartTime = Date.now();

    } catch (err) {
      if (!err.message.includes("Session closed") && !err.message.includes("Target closed")) {
        console.error(`[${now}] ❌ Rotation error: ${err.message}`);
      }
    }
  }, TARGETS_CHECK_INTERVAL_MS);

  return checkInterval;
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
      const keepAliveControl = startKeepAlive(page);
      startRotation(page, userAgent, keepAliveControl);

      console.log(`${"═".repeat(70)}`);
      console.log("✅ Cookie Harvesting Active + Rotation System Enabled");
      console.log(`   Keep-alive reloads running every ${KEEP_ALIVE_BASE_MS / 60000}–${(KEEP_ALIVE_BASE_MS + KEEP_ALIVE_JITTER_MS) / 60000} minutes.`);
      console.log("   Rotation checks fr-queueit-targets.json every 15s for new Queue-it events.");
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
