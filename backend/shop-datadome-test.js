/**
 * FIFA Shop DataDome Hypothesis Test Suite
 * 
 * Tests whether got-scraping API calls are what triggers DataDome blocks
 * on the FIFA Shop domain, vs browser-native fetch calls.
 * 
 * MODES:
 *   1. baseline      — Just harvester, no API calls. Cookie lifetime test.
 *   2. got-scraping   — Harvester + got-scraping API calls (our current approach)
 *   3. browser-fetch  — Harvester + browser page.evaluate(fetch()) calls
 *   4. got-slow       — Harvester + got-scraping but with 60s intervals
 *   5. got-no-datadome — Harvester + got-scraping but WITHOUT datadome cookie
 * 
 * Each mode runs for up to 45 minutes and logs timestamps of:
 *   - Cookie harvest successes
 *   - API call successes/failures  
 *   - First 403 detection
 *   - Access Denied detection
 * 
 * REQUIRES: Manual login at start (the script will pause and wait)
 */

import { connect } from "puppeteer-real-browser";
import { gotScraping } from "got-scraping";
import { readFile, writeFile, rename } from "fs/promises";
import { createInterface } from "readline";

// ═══════════════════════════════════════════════════════════════
// Configuration
// ═══════════════════════════════════════════════════════════════
const SHOP_TARGET_URL = "https://fwc26-shop-usd.tickets.fifa.com/secured/content";
const TEST_DURATION_MS = 45 * 60 * 1000; // 45 minutes max
const COOKIE_CHECK_INTERVAL_MS = 30_000;  // 30s

// A known perfId + productId for testing (Uruguay vs Spain from screenshots)
const TEST_PERF_ID = "10229226700954";
const TEST_PRODUCT_ID = "10229225515651";

const BASE_URL = "https://fwc26-shop-usd.tickets.fifa.com";

// Metadata keys to exclude from Cookie header
const COOKIE_METADATA_KEYS = new Set(["_harvestedAt", "_readinessChecks"]);

// ═══════════════════════════════════════════════════════════════
// Helpers
// ═══════════════════════════════════════════════════════════════

function ts() {
  return new Date().toLocaleTimeString();
}

function elapsed(startTime) {
  const ms = Date.now() - startTime;
  const min = Math.floor(ms / 60000);
  const sec = Math.floor((ms % 60000) / 1000);
  return `${min}m${sec}s`;
}

async function askUser(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function buildCookieString(cookieMap, excludeDatadome = false) {
  return Object.entries(cookieMap)
    .filter(([k]) => !COOKIE_METADATA_KEYS.has(k) && !k.startsWith("_"))
    .filter(([k]) => !(excludeDatadome && k === "datadome"))
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

function buildHeaders(cookieString, perfId) {
  return {
    Cookie: cookieString,
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36",
    Accept: "application/json, text/plain, */*",
    "Accept-Encoding": "gzip, deflate, br",
    "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8,tr;q=0.7",
    Referer: `${BASE_URL}/secure/selection/event/seat/performance/${perfId}/lang/en`,
    Origin: BASE_URL,
    "X-Secutix-Host": "fwc26-shop-usd.tickets.fifa.com",
    "Sec-Ch-Ua": '"Chromium";v="148", "Google Chrome";v="148", "Not/A)Brand";v="99"',
    "Sec-Ch-Ua-Mobile": "?0",
    "Sec-Ch-Ua-Platform": '"macOS"',
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-origin",
  };
}

function getAvailabilityUrl() {
  return `${BASE_URL}/tnwr/v1/secure/seatmap/availability` +
    `?perfId=${TEST_PERF_ID}&productId=${TEST_PRODUCT_ID}` +
    `&isSeasonTicketMode=false&advantageId=&withPriceRange=true` +
    `&ppid=&reservationIdx=&crossSellId=&baseOperationIdsString=`;
}

// ═══════════════════════════════════════════════════════════════
// Cookie Readiness (simplified)
// ═══════════════════════════════════════════════════════════════
function areCookiesReady(cookies) {
  const map = {};
  for (const c of cookies) map[c.name] = c.value;
  
  return !!(
    map.datadome &&
    (map.STX_SESSION || map.PKP_ID) &&
    map.CACHE_PKP_TOKEN &&
    Object.keys(map).some(k => k.startsWith("AcpAT"))
  );
}

// ═══════════════════════════════════════════════════════════════
// Test Results Logger
// ═══════════════════════════════════════════════════════════════
class TestLogger {
  constructor(mode) {
    this.mode = mode;
    this.startTime = Date.now();
    this.events = [];
    this.apiCallCount = 0;
    this.apiSuccessCount = 0;
    this.api403Count = 0;
    this.firstApiSuccess = null;
    this.first403Time = null;
    this.accessDeniedTime = null;
    this.cookieRefreshCount = 0;
  }

  log(type, detail) {
    const entry = {
      time: elapsed(this.startTime),
      timestamp: Date.now(),
      type,
      detail,
    };
    this.events.push(entry);
    console.log(`[${ts()}] [${this.mode}] [${entry.time}] ${type}: ${detail}`);
  }

  logApiCall(status, latencyMs) {
    this.apiCallCount++;
    if (status === 200) {
      this.apiSuccessCount++;
      if (!this.firstApiSuccess) {
        this.firstApiSuccess = elapsed(this.startTime);
        this.log("API_SUCCESS", `First successful API call! (${latencyMs}ms)`);
      } else {
        this.log("API_SUCCESS", `HTTP 200 (${latencyMs}ms) — total: ${this.apiSuccessCount}/${this.apiCallCount}`);
      }
    } else if (status === 403) {
      this.api403Count++;
      if (!this.first403Time) {
        this.first403Time = elapsed(this.startTime);
        this.log("FIRST_403", `⚠️ First 403 detected after ${this.apiSuccessCount} successes! (${latencyMs}ms)`);
      } else {
        this.log("API_403", `403 #${this.api403Count} (${latencyMs}ms) — success rate: ${this.apiSuccessCount}/${this.apiCallCount}`);
      }
    } else {
      this.log("API_OTHER", `HTTP ${status} (${latencyMs}ms)`);
    }
  }

  logCookieRefresh() {
    this.cookieRefreshCount++;
    if (this.cookieRefreshCount % 5 === 0) {
      this.log("COOKIES", `Refreshed ${this.cookieRefreshCount} times`);
    }
  }

  logAccessDenied() {
    if (!this.accessDeniedTime) {
      this.accessDeniedTime = elapsed(this.startTime);
      this.log("ACCESS_DENIED", `🚨 Browser Access Denied detected!`);
    }
  }

  printSummary() {
    console.log(`\n${"═".repeat(70)}`);
    console.log(`TEST SUMMARY: ${this.mode}`);
    console.log(`${"═".repeat(70)}`);
    console.log(`Duration:           ${elapsed(this.startTime)}`);
    console.log(`Cookie refreshes:   ${this.cookieRefreshCount}`);
    console.log(`API calls total:    ${this.apiCallCount}`);
    console.log(`API successes:      ${this.apiSuccessCount}`);
    console.log(`API 403s:           ${this.api403Count}`);
    console.log(`First API success:  ${this.firstApiSuccess || "NEVER"}`);
    console.log(`First 403:          ${this.first403Time || "NEVER"}`);
    console.log(`Access Denied:      ${this.accessDeniedTime || "NEVER"}`);
    console.log(`Success rate:       ${this.apiCallCount > 0 ? ((this.apiSuccessCount / this.apiCallCount) * 100).toFixed(1) : "N/A"}%`);
    console.log(`${"═".repeat(70)}\n`);
  }
}

// ═══════════════════════════════════════════════════════════════
// API Call Strategies
// ═══════════════════════════════════════════════════════════════

/**
 * Strategy: got-scraping (current production approach)
 */
async function apiCallGotScraping(cookieMap, excludeDatadome = false) {
  const cookieString = buildCookieString(cookieMap, excludeDatadome);
  const url = getAvailabilityUrl();
  const start = Date.now();

  try {
    const response = await gotScraping({
      url,
      headers: buildHeaders(cookieString, TEST_PERF_ID),
      headerGeneratorOptions: {
        browsers: [{ name: "chrome", minVersion: 148, maxVersion: 148 }],
        operatingSystems: ["macos"],
      },
      timeout: { request: 15000 },
    });
    return { status: response.statusCode, latencyMs: Date.now() - start };
  } catch (err) {
    return { status: -1, latencyMs: Date.now() - start, error: err.message };
  }
}

/**
 * Strategy: Browser-native fetch via page.evaluate
 */
async function apiCallBrowserFetch(page) {
  const url = getAvailabilityUrl();
  const start = Date.now();

  try {
    const result = await page.evaluate(async (fetchUrl) => {
      try {
        const res = await fetch(fetchUrl, {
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
        // Read first bit of body to ensure full request cycle
        const text = await res.text();
        return { status: res.status, bodyLength: text.length };
      } catch (e) {
        return { status: -1, error: e.message };
      }
    }, url);
    return { status: result.status, latencyMs: Date.now() - start, bodyLength: result.bodyLength };
  } catch (err) {
    return { status: -1, latencyMs: Date.now() - start, error: err.message };
  }
}

// ═══════════════════════════════════════════════════════════════
// Cookie Monitoring (runs on all modes)
// ═══════════════════════════════════════════════════════════════
function startCookieMonitoring(page, logger) {
  let lastCookieMap = {};

  const interval = setInterval(async () => {
    try {
      const url = page.url();
      
      // Check for Access Denied
      if (url.includes("access.tickets.fifa.com")) {
        logger.logAccessDenied();
      }

      const cookies = await page.cookies();
      if (areCookiesReady(cookies)) {
        const cookieMap = {};
        for (const c of cookies) cookieMap[c.name] = c.value;
        lastCookieMap = cookieMap;
        logger.logCookieRefresh();
      }
    } catch (e) {
      if (e.message.includes("Session closed") || e.message.includes("Target closed")) {
        clearInterval(interval);
      }
    }
  }, COOKIE_CHECK_INTERVAL_MS);

  return {
    getCookies: () => lastCookieMap,
    stop: () => clearInterval(interval),
  };
}

// ═══════════════════════════════════════════════════════════════
// Test Modes
// ═══════════════════════════════════════════════════════════════

/**
 * Mode 1: BASELINE — No API calls, just cookie monitoring
 */
async function runBaseline(page, logger) {
  logger.log("START", "Baseline test — no API calls, monitoring cookie lifetime");
  const monitor = startCookieMonitoring(page, logger);

  // Just wait for test duration
  await new Promise(resolve => setTimeout(resolve, TEST_DURATION_MS));

  monitor.stop();
  logger.printSummary();
}

/**
 * Mode 2: GOT-SCRAPING — API calls via got-scraping (current production approach)
 */
async function runGotScraping(page, logger, intervalMs = 30_000) {
  logger.log("START", `got-scraping test — API calls every ${intervalMs / 1000}s`);
  const monitor = startCookieMonitoring(page, logger);

  const endTime = Date.now() + TEST_DURATION_MS;

  // Wait for first cookies
  logger.log("WAIT", "Waiting for initial cookies...");
  while (Object.keys(monitor.getCookies()).length === 0 && Date.now() < endTime) {
    await new Promise(r => setTimeout(r, 5000));
  }

  if (Object.keys(monitor.getCookies()).length === 0) {
    logger.log("ABORT", "No cookies collected within timeout");
    monitor.stop();
    return;
  }

  logger.log("READY", "Cookies available — starting API calls");

  // Initial wait before first call
  await new Promise(r => setTimeout(r, 5000));

  while (Date.now() < endTime) {
    const cookies = monitor.getCookies();
    if (Object.keys(cookies).length === 0) {
      logger.log("SKIP", "No cookies available, skipping API call");
      await new Promise(r => setTimeout(r, intervalMs));
      continue;
    }

    const result = await apiCallGotScraping(cookies);
    logger.logApiCall(result.status, result.latencyMs);

    // If we hit 10 consecutive 403s, stop early
    if (logger.api403Count >= 10 && logger.apiSuccessCount === 0) {
      logger.log("EARLY_STOP", "10 consecutive 403s with no successes — stopping");
      break;
    }

    // Wait for interval with small jitter
    const jitter = Math.random() * 5000;
    await new Promise(r => setTimeout(r, intervalMs + jitter));
  }

  monitor.stop();
  logger.printSummary();
}

/**
 * Mode 3: BROWSER-FETCH — API calls via page.evaluate(fetch())
 */
async function runBrowserFetch(page, logger, intervalMs = 30_000) {
  logger.log("START", `browser-fetch test — API calls every ${intervalMs / 1000}s via page.evaluate`);
  const monitor = startCookieMonitoring(page, logger);

  const endTime = Date.now() + TEST_DURATION_MS;

  // Wait for first cookies
  logger.log("WAIT", "Waiting for initial cookies...");
  while (Object.keys(monitor.getCookies()).length === 0 && Date.now() < endTime) {
    await new Promise(r => setTimeout(r, 5000));
  }

  if (Object.keys(monitor.getCookies()).length === 0) {
    logger.log("ABORT", "No cookies collected within timeout");
    monitor.stop();
    return;
  }

  logger.log("READY", "Cookies available — starting browser-native API calls");
  await new Promise(r => setTimeout(r, 5000));

  while (Date.now() < endTime) {
    // Verify page is still on shop domain
    try {
      const url = page.url();
      if (!url.includes("fwc26-shop")) {
        logger.log("PAGE_LEFT", `Browser left shop domain: ${url.substring(0, 80)}`);
        logger.logAccessDenied();
        break;
      }
    } catch {
      break;
    }

    const result = await apiCallBrowserFetch(page);
    logger.logApiCall(result.status, result.latencyMs);

    if (logger.api403Count >= 10 && logger.apiSuccessCount === 0) {
      logger.log("EARLY_STOP", "10 consecutive 403s with no successes — stopping");
      break;
    }

    const jitter = Math.random() * 5000;
    await new Promise(r => setTimeout(r, intervalMs + jitter));
  }

  monitor.stop();
  logger.printSummary();
}

/**
 * Mode 5: GOT-NO-DATADOME — got-scraping but WITHOUT datadome cookie
 */
async function runGotNoDatadome(page, logger) {
  logger.log("START", "got-scraping WITHOUT datadome cookie test");
  const monitor = startCookieMonitoring(page, logger);

  const endTime = Date.now() + TEST_DURATION_MS;

  logger.log("WAIT", "Waiting for initial cookies...");
  while (Object.keys(monitor.getCookies()).length === 0 && Date.now() < endTime) {
    await new Promise(r => setTimeout(r, 5000));
  }

  if (Object.keys(monitor.getCookies()).length === 0) {
    logger.log("ABORT", "No cookies collected within timeout");
    monitor.stop();
    return;
  }

  logger.log("READY", "Cookies available — starting API calls WITHOUT datadome cookie");
  await new Promise(r => setTimeout(r, 5000));

  while (Date.now() < endTime) {
    const cookies = monitor.getCookies();
    const result = await apiCallGotScraping(cookies, true); // excludeDatadome = true
    logger.logApiCall(result.status, result.latencyMs);

    if (logger.api403Count >= 10 && logger.apiSuccessCount === 0) {
      logger.log("EARLY_STOP", "10 consecutive 403s — stopping");
      break;
    }

    const jitter = Math.random() * 5000;
    await new Promise(r => setTimeout(r, 30000 + jitter));
  }

  monitor.stop();
  logger.printSummary();
}

// ═══════════════════════════════════════════════════════════════
// Main
// ═══════════════════════════════════════════════════════════════
async function main() {
  const mode = process.argv[2] || "baseline";
  const validModes = ["baseline", "got-scraping", "browser-fetch", "got-slow", "got-no-datadome"];

  if (!validModes.includes(mode)) {
    console.error(`Invalid mode: "${mode}". Valid modes: ${validModes.join(", ")}`);
    process.exit(1);
  }

  console.log(`\n${"═".repeat(70)}`);
  console.log(`🧪 FIFA Shop DataDome Hypothesis Test`);
  console.log(`${"═".repeat(70)}`);
  console.log(`Mode:     ${mode}`);
  console.log(`Duration: ${TEST_DURATION_MS / 60000} minutes max`);
  console.log(`PerfId:   ${TEST_PERF_ID}`);
  console.log(`ProductId: ${TEST_PRODUCT_ID}`);
  console.log(`${"═".repeat(70)}\n`);

  const logger = new TestLogger(mode);

  // Launch browser
  logger.log("BROWSER", "Launching Puppeteer browser...");
  const { browser, page } = await connect({
    headless: false,
    turnstile: true,
  });

  // Navigate to shop
  logger.log("NAVIGATE", `Going to ${SHOP_TARGET_URL}`);
  await page.goto(SHOP_TARGET_URL, { waitUntil: "domcontentloaded", timeout: 60000 });

  // ═══ MANUAL STEP: User must log in ═══
  console.log(`\n${"═".repeat(70)}`);
  console.log("🔐 MANUAL ACTION REQUIRED:");
  console.log("   1. Log in to FIFA Shop in the browser");
  console.log("   2. Complete any bot verification / CAPTCHA");
  console.log("   3. Navigate to a MATCH DETAIL page");
  console.log("      (e.g., click on a match to see seat selection)");
  console.log(`${"═".repeat(70)}`);
  await askUser("\nPress ENTER when you are on a match detail page and ready to start the test... ");

  logger.log("MANUAL_DONE", "User confirmed ready — starting test");

  // Verify we have cookies
  const cookies = await page.cookies();
  if (!areCookiesReady(cookies)) {
    logger.log("WARNING", "Cookies are NOT fully ready — test may not work correctly");
  } else {
    logger.log("COOKIES_OK", "All required cookies present");
  }

  // Run the selected test mode
  try {
    switch (mode) {
      case "baseline":
        await runBaseline(page, logger);
        break;
      case "got-scraping":
        await runGotScraping(page, logger, 30_000);
        break;
      case "browser-fetch":
        await runBrowserFetch(page, logger, 30_000);
        break;
      case "got-slow":
        await runGotScraping(page, logger, 60_000);
        break;
      case "got-no-datadome":
        await runGotNoDatadome(page, logger);
        break;
    }
  } catch (err) {
    logger.log("FATAL", `Test crashed: ${err.message}`);
  }

  logger.printSummary();
  
  // Save results
  const resultsPath = `shop-test-results-${mode}-${Date.now()}.json`;
  await writeFile(resultsPath, JSON.stringify({
    mode,
    summary: {
      duration: elapsed(logger.startTime),
      apiCalls: logger.apiCallCount,
      apiSuccesses: logger.apiSuccessCount,
      api403s: logger.api403Count,
      firstSuccess: logger.firstApiSuccess,
      first403: logger.first403Time,
      accessDenied: logger.accessDeniedTime,
      cookieRefreshes: logger.cookieRefreshCount,
    },
    events: logger.events,
  }, null, 2));
  console.log(`Results saved to: ${resultsPath}`);

  // Don't close browser — let user inspect
  console.log("\nTest complete. Browser left open for inspection.");
  console.log("Press Ctrl+C to exit.\n");
}

main().catch(console.error);
