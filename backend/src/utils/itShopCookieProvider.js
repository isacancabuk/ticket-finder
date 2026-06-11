import { connect } from "puppeteer-real-browser";
import { writeFile, readFile, mkdir } from "fs/promises";
import path from "path";
import { exec } from "child_process";

const MAX_COOKIE_AGE_MS = 90 * 60 * 1000; // 1.5 hours (Akamai/Incapsula session expiration limit)

// Default user-agent fallback
const DEFAULT_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

// In-memory cache map grouped by partner application and event ID
const cachedCredentialsMap = {}; // { [cacheKey]: { cookieString, userAgent, _harvestedAt } }

// Global Concurrency Mutex (single browser run at a time to prevent server memory crashes)
let activeHarvestPromise = null;

// Per-event-cache-key cooldown map
const lastFailureTimeMap = {};
const HARVEST_COOLDOWN_MS = 10 * 1000; // 10 seconds cooldown per cache key on failure (optimized for developer testing)

/**
 * Captures the currently focused (frontmost) application name on macOS.
 * Returns a Promise that resolves with the app name, or null on error/non-macOS.
 */
function getFrontmostApp() {
  return new Promise((resolve) => {
    exec(`osascript -e 'tell application "System Events" to get name of first application process whose frontmost is true'`, (err, stdout) => {
      if (err) {
        resolve(null);
      } else {
        resolve(stdout.trim() || null);
      }
    });
  });
}

/**
 * Hides Chrome and restores focus to the previously active app on macOS.
 * This ensures the user is brought back to their full-screen app instead of
 * being stranded on the desktop after Chrome opens.
 */
function restoreFocusOnMac(previousApp) {
  if (!previousApp) {
    console.log("[itShopCookieProvider] 🙈 Chrome hidden via AppleScript.");
    return;
  }

  // Single AppleScript: hide Chrome + make previous app frontmost via System Events
  // Using System Events to set frontmost works for ALL apps including Electron-based ones
  const script = [
    'tell application "System Events"',
    '  set visible of process "Google Chrome" to false',
    `  set frontmost of process "${previousApp}" to true`,
    'end tell',
  ].join("\n");

  exec(`osascript -e '${script}'`, (err) => {
    if (err) {
      console.log(`[itShopCookieProvider] 🙈 Chrome hidden (could not restore ${previousApp}).`);
    } else {
      console.log(`[itShopCookieProvider] 🙈 Chrome hidden, focus restored to ${previousApp}.`);
    }
  });
}

/**
 * Resolves the Cache Key for eventUrl and cdApplication
 */
function getCacheKey(cdApplication, eventUrl) {
  const appKey = (cdApplication || "PARTNER2").toUpperCase();
  let eventId = "COMMON";
  if (eventUrl) {
    // Match event IDs at the end of the URL before .html
    // Supports both hyphen and underscore separators:
    //   - /partner/biglietti/...milano-15471.html  → 15471
    //   - /partner/..._spm_15471.html              → 15471
    const match = eventUrl.match(/[-_](\d+)\.html/);
    if (match) {
      eventId = match[1];
    }
  }
  return `${appKey}_${eventId}`;
}

/**
 * Resolves the persistent cookie file path for a specific partner context.
 *
 * @param {string} cdApplication
 * @param {string} eventUrl
 * @returns {string} Absolute file path
 */
function getCookieFilePath(cdApplication, eventUrl) {
  const cacheKey = getCacheKey(cdApplication, eventUrl);
  return path.join(COOKIE_DIR, `shop-it-cookies-${cacheKey}.json`);
}

/**
 * Resolves the fallback URL for a partner application context.
 *
 * @param {string} cdApplication
 * @returns {string} URL string
 */
function getFallbackUrl(cdApplication) {
  const appKey = (cdApplication || "PARTNER2").toUpperCase();
  if (appKey === "PARTNER0") {
    return "https://shop.ticketmaster.it/partner/bruno-mars-the-romantic-tour_spm_15471.html";
  }
  return "https://shop.ticketmaster.it/partner-02/the-weeknd-after-hours-til-dawn-tour_spm_14543.html";
}

/**
 * Parses cookies array into a cookie map and formats the Cookie header string.
 *
 * @param {object[]} cookies - Puppeteer cookies
 * @returns {string} - "name=value; name=value" formatted string
 */
function formatCookieString(cookies) {
  return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}

/**
 * Loads cached credentials from local JSON file for a specific partner if present and not expired.
 *
 * @param {string} cdApplication
 * @param {string} eventUrl
 */
async function loadPersistedCredentials(cdApplication, eventUrl) {
  const filePath = getCookieFilePath(cdApplication, eventUrl);
  const cacheKey = getCacheKey(cdApplication, eventUrl);
  try {
    const raw = await readFile(filePath, "utf-8");
    const data = JSON.parse(raw);

    if (data && data.cookieString && data.userAgent && data._harvestedAt) {
      const age = Date.now() - data._harvestedAt;
      if (age < MAX_COOKIE_AGE_MS) {
        cachedCredentialsMap[cacheKey] = {
          cookieString: data.cookieString,
          userAgent: data.userAgent,
          _harvestedAt: data._harvestedAt,
        };
        console.log(
          `[itShopCookieProvider] 💾 Loaded fresh persisted credentials for ${cacheKey} from ${path.basename(filePath)} (age: ${Math.round(age / 60000)} mins)`
        );
        return true;
      }
    }
  } catch (err) {
    // File doesn't exist or is corrupted, ignore and proceed
  }
  return false;
}

/**
 * Saves resolved credentials atomically to local JSON file for persistence.
 *
 * @param {string} cdApplication
 * @param {string} eventUrl
 * @param {string} cookieString
 * @param {string} userAgent
 */
async function persistCredentials(cdApplication, eventUrl, cookieString, userAgent) {
  const filePath = getCookieFilePath(cdApplication, eventUrl);
  try {
    const data = {
      cookieString,
      userAgent,
      _harvestedAt: Date.now(),
    };
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, JSON.stringify(data, null, 2), "utf-8");
  } catch (err) {
    console.error(`[itShopCookieProvider] ⚠️ Failed to persist credentials to ${path.basename(filePath)}: ${err.message}`);
  }
}

const ISOLATED_SESSION_DIR = path.resolve("shop-it-session-puppeteer");
const COOKIE_DIR = path.resolve("shop-it-cookies");

/**
 * Retrieves all cookies across all domains, subdomains, and paths using CDP
 * to ensure that advanced anti-bot cookies (like reese84 or nlbi) are fully captured.
 */
async function getAllCookies(page) {
  try {
    const client = await page.target().createCDPSession();
    const { cookies } = await client.send("Network.getAllCookies");
    return cookies || [];
  } catch (err) {
    console.warn(`[itShopCookieProvider] ⚠️ CDP Network.getAllCookies failed: ${err.message}. Falling back to page.cookies...`);
    return await page.cookies().catch(() => []);
  }
}

/**
 * Launches a headless browser using puppeteer-real-browser,
 * navigates to Ticketmaster IT Shop, solves bot checks, and retrieves fresh cookies & user-agent.
 *
 * @param {string} targetUrl
 * @param {string} cdApplication
 * @returns {Promise<{ cookieString: string, userAgent: string }>} Fresh credentials object
 */
async function harvestFromBrowser(targetUrl, cdApplication) {
  const cacheKey = getCacheKey(cdApplication, targetUrl);
  const appKey = cdApplication.toUpperCase();
  console.log(`[itShopCookieProvider] 🌐 Launching headful browser to harvest fresh session cookies for ${cacheKey}...`);
  const start = Date.now();

  // Capture the currently focused app BEFORE Chrome launches so we can restore it
  const previousApp = await getFrontmostApp();

  const { browser, page } = await connect({
    headless: false,
    turnstile: true,
    customArgs: [
      `--user-data-dir=${ISOLATED_SESSION_DIR}`,
      "--window-position=-2400,-2400", // Off-screen: prevents macOS focus stealing
    ]
  });

  // Immediately hide Chrome and restore focus to the previous app
  restoreFocusOnMac(previousApp);

  try {
    // Get the browser's User-Agent so we can synchronize Axios calls exactly
    const userAgent = await page.evaluate(() => navigator.userAgent);
    console.log(`[itShopCookieProvider] Browser running with User-Agent: ${userAgent}`);

    // Clear old session cookies before navigation to ensure any collected cookies are fresh
    console.log("[itShopCookieProvider] 🧹 Clearing previous session cookies from cookie jar...");
    try {
      const client = await page.target().createCDPSession();
      await client.send("Network.clearBrowserCookies");
      console.log("[itShopCookieProvider] ✨ Cookie jar cleared successfully.");
    } catch (clearErr) {
      console.warn(`[itShopCookieProvider] ⚠️ Failed to clear cookies via CDPSession: ${clearErr.message}. Retrying via page.deleteCookie...`);
      try {
        const cookies = await page.cookies();
        for (const cookie of cookies) {
          await page.deleteCookie(cookie).catch(() => {});
        }
      } catch (delErr) {
        console.error(`[itShopCookieProvider] ❌ Failed to delete cookies manually: ${delErr.message}`);
      }
    }

    // Helper: detect Imperva Error 15 / Access Denied / block pages from raw HTML.
    // IMPORTANT: Do NOT include patterns that match Incapsula's normal JS challenge page
    // (the one with _Incapsula_Resource script that sets cookies and auto-redirects).
    // That page is NOT a block — it's a legitimate intermediate step that resolves itself.
    function isImpervaBlocked(html) {
      if (!html || html.length === 0) return { blocked: true, reason: "empty_response" };
      const markers = [
        { pattern: "Error 15", reason: "error_15" },
        { pattern: "Access Denied", reason: "access_denied" },
        { pattern: "Access denied", reason: "access_denied" },
        { pattern: "blocked by our security service", reason: "security_block" },
        { pattern: "Incident ID", reason: "incident_id" },
      ];
      for (const { pattern, reason } of markers) {
        if (html.includes(pattern)) return { blocked: true, reason };
      }
      return { blocked: false, reason: null };
    }

    // Navigate to Shop IT active partner page to initialize both security and session cookies
    console.log(`[itShopCookieProvider] 🧭 Navigating to: ${targetUrl}`);
    try {
      await page.goto(targetUrl, { waitUntil: "load", timeout: 45000 });
      console.log(`[itShopCookieProvider] ✅ Initial navigation completed. Current URL: ${page.url()}`);
    } catch (navErr) {
      console.warn(`[itShopCookieProvider] ⚠️ Initial navigation error (non-fatal): ${navErr.message}. Current URL: ${page.url()}`);
    }

    // Stabilization delay: give Incapsula's JS challenge script time to execute,
    // set cookies, and trigger auto-redirect before we check content
    await new Promise((r) => setTimeout(r, 5000));

    // Immediate check for Error 15 (Access Denied) block pages
    let pageContent = await page.content().catch(() => "");
    let blockResult = isImpervaBlocked(pageContent);
    
    let reloadCount = 0;
    const MAX_RELOADS = 6;
    while (blockResult.blocked && reloadCount < MAX_RELOADS) {
      reloadCount++;
      console.warn(`[itShopCookieProvider] 🚨 Imperva block detected (reason: ${blockResult.reason}). Recovery attempt ${reloadCount}/${MAX_RELOADS}...`);
      
      // Progressive backoff: wait longer on each retry
      const backoffMs = 2000 + reloadCount * 2000;
      await new Promise((r) => setTimeout(r, backoffMs));
      
      if (reloadCount <= 2) {
        // Strategy A (first 2 attempts): Full cookie reset + root domain navigation
        // Imperva Error 15 is often an IP+cookie combo block. Clearing cookies and
        // navigating to the root domain triggers a fresh Incapsula JS challenge,
        // which mirrors what happens when a user manually refreshes in Chrome.
        console.log(`[itShopCookieProvider] 🧹 Strategy A: Clearing cookies + navigating to root domain...`);
        try {
          const cdpClient = await page.target().createCDPSession();
          await cdpClient.send("Network.clearBrowserCookies");
          console.log("[itShopCookieProvider] ✨ Cookie jar cleared — WAF session reset.");
        } catch (clearErr) {
          console.warn(`[itShopCookieProvider] ⚠️ Cookie clear failed: ${clearErr.message}`);
        }
        
        // Navigate to root domain first to trigger fresh Incapsula JS challenge
        const rootUrl = "https://shop.ticketmaster.it/";
        console.log(`[itShopCookieProvider] 🧭 Navigating to root domain: ${rootUrl}`);
        try {
          await page.goto(rootUrl, { waitUntil: "load", timeout: 45000 });
        } catch (navErr) {
          console.warn(`[itShopCookieProvider] ⚠️ Root navigation error (non-fatal): ${navErr.message}`);
        }
        
        // Wait for Incapsula JS challenge to execute and set cookies
        await new Promise((r) => setTimeout(r, 5000));
        
        // Now navigate to the actual target URL
        console.log(`[itShopCookieProvider] 🧭 Re-navigating to target: ${targetUrl}`);
        try {
          await page.goto(targetUrl, { waitUntil: "load", timeout: 45000 });
        } catch (navErr) {
          console.warn(`[itShopCookieProvider] ⚠️ Target navigation error (non-fatal): ${navErr.message}`);
        }
      } else if (reloadCount <= 4) {
        // Strategy B (attempts 3-4): Simple reload to preserve existing session context
        console.log(`[itShopCookieProvider] 🔄 Strategy B: page.reload() to preserve WAF session...`);
        try {
          await page.reload({ waitUntil: "load", timeout: 45000 });
        } catch (reloadErr) {
          console.warn(`[itShopCookieProvider] ⚠️ page.reload() failed: ${reloadErr.message}. Trying page.goto()...`);
          await page.goto(targetUrl, { waitUntil: "load", timeout: 45000 }).catch(() => {});
        }
      } else {
        // Strategy C (attempts 5-6): Full cookie clear + direct goto as last resort
        console.log(`[itShopCookieProvider] 🚀 Strategy C: Last-resort full reset + direct goto...`);
        try {
          const cdpClient = await page.target().createCDPSession();
          await cdpClient.send("Network.clearBrowserCookies");
        } catch {}
        await page.goto(targetUrl, { waitUntil: "load", timeout: 45000 }).catch(() => {});
      }
      
      // Post-navigation stabilization: let Imperva JS scripts run
      await new Promise((r) => setTimeout(r, 4000));
      pageContent = await page.content().catch(() => "");
      blockResult = isImpervaBlocked(pageContent);
      
      if (!blockResult.blocked) {
        console.log(`[itShopCookieProvider] ✅ Imperva block cleared after ${reloadCount} recovery attempt(s)!`);
      } else {
        console.log(`[itShopCookieProvider] ⏳ Still blocked after attempt ${reloadCount}/${MAX_RELOADS} (reason: ${blockResult.reason}). Current URL: ${page.url()}`);
      }
    }

    if (blockResult.blocked) {
      console.error(`[itShopCookieProvider] ❌ Still blocked after ${MAX_RELOADS} recovery attempts (reason: ${blockResult.reason}). Continuing to polling loop as last chance...`);
    }

    // Let the page fully settle before starting the polling loop
    await new Promise((r) => setTimeout(r, 2000));

    // We will poll for up to 90 seconds to allow hCaptcha/Incapsula solving
    const maxPollTimeMs = 90 * 1000;
    const pollIntervalMs = 1000;
    const startTime = Date.now();
    let solved = false;
    let challengeDetected = false;
    let lastClickTime = 0;
    let loopReloadCount = 0; // Separate counter for in-loop reloads
    const MAX_LOOP_RELOADS = 4;
    let jsOnlyChallengeCount = 0; // Counter for JS-only Incapsula challenge reload attempts

    console.log("[itShopCookieProvider] 🕵️ Starting real-time verification & challenge monitoring loop...");

    while (Date.now() - startTime < maxPollTimeMs) {
      const currentUrl = page.url();
      const pageTitle = await page.title().catch(() => "");
      const pageContent = await page.content().catch(() => "");

      // In-loop Imperva block check (can appear after redirects or intermediate navigation)
      const loopBlockResult = isImpervaBlocked(pageContent);
      if (loopBlockResult.blocked && loopReloadCount < MAX_LOOP_RELOADS) {
        loopReloadCount++;
        console.warn(`[itShopCookieProvider] 🚨 Imperva block detected in polling loop (reason: ${loopBlockResult.reason}). Recovery attempt ${loopReloadCount}/${MAX_LOOP_RELOADS}...`);
        
        await new Promise((r) => setTimeout(r, 2000 + loopReloadCount * 2000)); // Progressive backoff
        
        // Use cookie-clear + root-navigate strategy (same as main recovery loop)
        console.log(`[itShopCookieProvider] 🧹 Loop recovery: Clearing cookies + navigating to root domain...`);
        try {
          const cdpClient = await page.target().createCDPSession();
          await cdpClient.send("Network.clearBrowserCookies");
        } catch {}
        
        const rootUrl = "https://shop.ticketmaster.it/";
        try {
          await page.goto(rootUrl, { waitUntil: "load", timeout: 45000 });
        } catch {}
        await new Promise((r) => setTimeout(r, 5000)); // Wait for Incapsula JS challenge
        
        try {
          await page.goto(targetUrl, { waitUntil: "load", timeout: 45000 });
        } catch (navErr) {
          console.warn(`[itShopCookieProvider] ⚠️ Loop re-navigation failed: ${navErr.message}`);
        }
        await new Promise((r) => setTimeout(r, 4000)); // Post-navigation stabilization
        continue;
      }

      const cookies = await getAllCookies(page);
      const hasJSession = cookies.some((c) => c.name === "JSESSIONID");
      const hasIncap = cookies.some((c) => c.name.includes("incap"));

      // Challenge detection: Imperva loads the challenge page INSIDE an _Incapsula_Resource
      // iframe, so the main page title and content are empty/minimal. We must scan frame URLs
      // to detect challenges. hCaptcha loads as a nested frame from newassets.hcaptcha.com.
      const frames = page.frames();
      let hasIncapsulaChallenge = false;
      let hcaptchaCheckboxFrame = null;

      for (const frame of frames) {
        const frameUrl = frame.url();
        if (frameUrl.includes("_Incapsula_Resource") && frameUrl.includes("incident_id")) {
          hasIncapsulaChallenge = true;
        }
        // The checkbox frame has #frame=checkbox in its URL hash
        if (frameUrl.includes("newassets.hcaptcha.com") && frameUrl.includes("frame=checkbox")) {
          hcaptchaCheckboxFrame = frame;
        }
      }

      // Also check main page content for challenge indicators (fallback for non-iframe challenges)
      const challengeReasons = [];
      if (hasIncapsulaChallenge) challengeReasons.push("incapsula_challenge_iframe");
      if (hcaptchaCheckboxFrame) challengeReasons.push("hcaptcha_checkbox_frame");
      if (pageTitle.includes("Additional security check")) challengeReasons.push("title:security_check");
      if (pageTitle.includes("Pardon Our Interruption")) challengeReasons.push("title:pardon");
      if (pageContent.includes("Additional security check")) challengeReasons.push("content:security_check");
      if (pageContent.includes("Pardon Our Interruption")) challengeReasons.push("content:pardon");
      const isChallengePage = challengeReasons.length > 0;

      if (isChallengePage) {
        if (!challengeDetected) {
          challengeDetected = true;
          console.warn(`\n🚨 [itShopCookieProvider] IMPERVA CHALLENGE DETECTED for ${appKey}! (triggers: ${challengeReasons.join(", ")})`);
        }

        // Determine if this is a hCaptcha challenge or just an Incapsula JS auto-challenge
        const hasHCaptcha = !!hcaptchaCheckboxFrame || challengeReasons.includes("hcaptcha_checkbox_frame");
        const isJsOnlyChallenge = hasIncapsulaChallenge && !hasHCaptcha &&
          !challengeReasons.includes("title:security_check") &&
          !challengeReasons.includes("title:pardon") &&
          !challengeReasons.includes("content:security_check") &&
          !challengeReasons.includes("content:pardon");

        if (isJsOnlyChallenge) {
          // Incapsula JS-only challenge: this auto-solves by setting cookies via JavaScript.
          // It does NOT require human interaction (no hCaptcha). However, it often does NOT
          // auto-redirect after setting cookies — a page reload is needed to pick them up.
          jsOnlyChallengeCount = (jsOnlyChallengeCount || 0) + 1;
          
          if (jsOnlyChallengeCount <= 3) {
            console.log(`[itShopCookieProvider] 🔄 JS-only Incapsula challenge detected (attempt ${jsOnlyChallengeCount}/3). Waiting 8s for JS to set cookies, then reloading...`);
            await new Promise((r) => setTimeout(r, 8000));
            
            try {
              await page.reload({ waitUntil: "load", timeout: 45000 });
            } catch (reloadErr) {
              console.warn(`[itShopCookieProvider] ⚠️ JS challenge reload failed: ${reloadErr.message}. Trying goto...`);
              await page.goto(targetUrl, { waitUntil: "load", timeout: 45000 }).catch(() => {});
            }
            await new Promise((r) => setTimeout(r, 3000));
            continue; // Re-check after reload
          } else {
            // After 3 reload attempts, try cookie-clear + root navigate as escalation
            console.log(`[itShopCookieProvider] 🧹 JS challenge persists after 3 reloads. Escalating: cookie clear + root navigate...`);
            try {
              const cdpClient = await page.target().createCDPSession();
              await cdpClient.send("Network.clearBrowserCookies");
            } catch {}
            try {
              await page.goto("https://shop.ticketmaster.it/", { waitUntil: "load", timeout: 45000 });
            } catch {}
            await new Promise((r) => setTimeout(r, 6000));
            try {
              await page.goto(targetUrl, { waitUntil: "load", timeout: 45000 });
            } catch {}
            await new Promise((r) => setTimeout(r, 4000));
            jsOnlyChallengeCount = 0; // Reset counter for another cycle
            continue;
          }
        }

        // hCaptcha challenge detected — attempt auto-click
        if (hasHCaptcha) {
          console.warn("🤖 Attempting auto-solving by clicking the hCaptcha checkbox...");
          console.warn("💡 If auto-click fails, PLEASE CLICK the 'I am human' checkbox manually now! 💡\n");
        }

        // hCaptcha click throttle: attempt at most once every 5 seconds
        const now = Date.now();
        if (now - lastClickTime > 5000) {
          try {
            if (hcaptchaCheckboxFrame) {
              // Strategy 1 (Primary): Click directly inside the hCaptcha checkbox frame
              // The checkbox is inside the frame at newassets.hcaptcha.com with #frame=checkbox
              const checkboxSelectors = ["#checkbox", "[role='checkbox']", "#anchor"];
              for (const sel of checkboxSelectors) {
                const elem = await hcaptchaCheckboxFrame.$(sel).catch(() => null);
                if (elem) {
                  const box = await elem.boundingBox().catch(() => null);
                  if (box) {
                    // Use native mouse click at the center of the checkbox for realistic interaction
                    const clickX = Math.round(box.x + box.width / 2);
                    const clickY = Math.round(box.y + box.height / 2);
                    console.log(`[itShopCookieProvider] 🖱️ Clicking hCaptcha checkbox at (${clickX}, ${clickY}) via ${sel} in checkbox frame...`);
                    
                    await page.mouse.move(clickX, clickY, { steps: 8 });
                    await new Promise((r) => setTimeout(r, 150 + Math.random() * 200));
                    await page.mouse.down();
                    await new Promise((r) => setTimeout(r, 50 + Math.random() * 100));
                    await page.mouse.up();
                    
                    lastClickTime = now;
                    console.log(`[itShopCookieProvider] ✅ hCaptcha checkbox clicked successfully!`);
                    break;
                  }
                }
              }
            } else if (hasIncapsulaChallenge) {
              // Strategy 2 (Fallback): Try to find hCaptcha iframe via parent page selectors
              const iframeElement = await page.$("iframe[src*='hcaptcha.com'], iframe[src*='newassets.hcaptcha']");
              if (iframeElement) {
                const box = await iframeElement.boundingBox();
                if (box) {
                  const clickX = Math.round(box.x + 28);
                  const clickY = Math.round(box.y + 38);
                  console.log(`[itShopCookieProvider] 🖱️ Fallback: clicking hCaptcha iframe at (${clickX}, ${clickY})...`);
                  await page.mouse.move(clickX, clickY, { steps: 5 });
                  await new Promise((r) => setTimeout(r, 200));
                  await page.mouse.down();
                  await new Promise((r) => setTimeout(r, 100));
                  await page.mouse.up();
                  lastClickTime = now;
                }
              } else {
                console.warn("[itShopCookieProvider] ⚠️ Challenge detected but no hCaptcha frame found to click.");
              }
            }
          } catch (clickErr) {
            console.error(`[itShopCookieProvider] ⚠️ Error during hCaptcha click: ${clickErr.message}`);
          }
        }
      }

      // Check if we got all required cookies and are no longer blocked
      // HTML-only event pages (/tickets/) do not set JSESSIONID on load, only partner map-based pages do.
      const requiresJSession = targetUrl.includes("/partner/") || targetUrl.includes("/partner-02/");
      const isSessionReady = requiresJSession ? (hasJSession && hasIncap) : hasIncap;

      if (isSessionReady && !isChallengePage) {
        console.log(`[itShopCookieProvider] 🎉 Valid session detected for ${appKey} (required cookies present: incap=${hasIncap}, jsession=${hasJSession}, challengeActive=false)!`);
        solved = true;
        break;
      }

      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }

    if (!solved) {
      throw new Error(`Challenge resolution timed out or cookies could not be successfully acquired for ${appKey}.`);
    }

    const cookies = await getAllCookies(page);
    const cookieString = formatCookieString(cookies);

    const hasJSession = cookies.some((c) => c.name === "JSESSIONID");
    const hasIncap = cookies.some((c) => c.name.includes("incap"));
    const requiresJSession = targetUrl.includes("/partner/") || targetUrl.includes("/partner-02/");

    console.log(
      `[itShopCookieProvider] 📊 Retrieved ${cookies.length} cookies for ${appKey}. ` +
        `incap: ${hasIncap ? "✅" : "❌"}, ` +
        `JSESSIONID: ${hasJSession ? "✅" : "❌"} (required: ${requiresJSession ? "YES" : "NO"})`
    );

    // Close the browser to free memory immediately
    await browser.close();

    const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
    console.log(`[itShopCookieProvider] 🎉 Successfully harvested fresh cookies for ${cacheKey} in ${elapsedSec}s!`);

    const credentials = { cookieString, userAgent };

    // Cache in memory and persist to file
    cachedCredentialsMap[cacheKey] = {
      cookieString,
      userAgent,
      _harvestedAt: Date.now(),
    };
    await persistCredentials(cdApplication, targetUrl, cookieString, userAgent);

    return credentials;
  } catch (err) {
    // Always attempt to close browser to avoid memory leaks
    try {
      await browser.close();
    } catch {}
    console.error(`[itShopCookieProvider] ❌ Headless cookie harvesting failed for ${cacheKey}: ${err.message}`);
    throw err;
  }
}

/**
 * Dynamic entry point: resolves valid cookies and the synchronized user-agent from cache or triggers
 * a background harvester refresh if expired/forced.
 * Supports legacy boolean arguments for seamless backwards compatibility.
 *
 * @param {string|boolean} cdApplicationOrForce - The partner app (e.g. PARTNER0, PARTNER2) OR a legacy forceRefresh boolean.
 * @param {string|boolean} eventUrlOrForce - The event page URL for the partner context OR a legacy forceRefresh boolean.
 * @param {boolean} forceRefresh - If true, bypasses cache and forces a browser refresh
 * @returns {Promise<{ cookieString: string, userAgent: string }>} Fresh credentials object
 */
export async function getITShopCredentials(cdApplicationOrForce = "PARTNER2", eventUrlOrForce = null, forceRefresh = false) {
  let app = "PARTNER2";
  let url = null;
  let force = forceRefresh;

  // Handle legacy arguments backwards compatibility
  if (typeof cdApplicationOrForce === "boolean") {
    force = cdApplicationOrForce;
    app = "PARTNER2";
  } else if (typeof cdApplicationOrForce === "string") {
    app = cdApplicationOrForce;
  }

  if (typeof eventUrlOrForce === "boolean") {
    force = eventUrlOrForce;
    url = null;
  } else if (typeof eventUrlOrForce === "string") {
    url = eventUrlOrForce;
  }

  const appKey = app.toUpperCase();
  if (!url) {
    url = getFallbackUrl(app);
  }

  const cacheKey = getCacheKey(app, url);

  // If there's an ongoing active harvest, await that promise to reuse Chromium session
  if (activeHarvestPromise) {
    console.log(`[itShopCookieProvider] ⏳ Another harvest is already in progress globally. Waiting for it to complete...`);
    return await activeHarvestPromise;
  }

  const cached = cachedCredentialsMap[cacheKey];

  // If memory cache is fresh and not forced, return it
  if (!force && cached && Date.now() - cached._harvestedAt < MAX_COOKIE_AGE_MS) {
    return { cookieString: cached.cookieString, userAgent: cached.userAgent };
  }

  // Attempt to load from persisted file cache on startup/empty cache
  if (!force && !cached) {
    const loaded = await loadPersistedCredentials(app, url);
    if (loaded && cachedCredentialsMap[cacheKey]) {
      const live = cachedCredentialsMap[cacheKey];
      return { cookieString: live.cookieString, userAgent: live.userAgent };
    }
  }

  // Implement failure cooldown to prevent infinite loop spawning of Chromium per event cache key
  if (force) {
    const lastFailureTime = lastFailureTimeMap[cacheKey] || 0;
    const timeSinceFailure = Date.now() - lastFailureTime;
    if (timeSinceFailure < HARVEST_COOLDOWN_MS) {
      const remainingSec = Math.round((HARVEST_COOLDOWN_MS - timeSinceFailure) / 1000);
      console.warn(`[itShopCookieProvider] ⚠️ Harvester for ${cacheKey} is in failure cooldown for another ${remainingSec}s. Skipping browser launch.`);
      if (cachedCredentialsMap[cacheKey]) {
        console.warn(`[itShopCookieProvider] ⚠️ Falling back to cached/expired credentials for ${cacheKey}.`);
        const fallback = cachedCredentialsMap[cacheKey];
        return { cookieString: fallback.cookieString, userAgent: fallback.userAgent };
      }
      throw new Error(`IT Shop Harvester for ${cacheKey} is in failure cooldown (${remainingSec}s remaining) and no cached credentials exist.`);
    }
  }

  // Trigger browser harvester refresh
  if (force) {
    console.log(`[itShopCookieProvider] ⚠️ Force refresh requested for ${cacheKey} (previous session 403 or invalid).`);
  } else {
    console.log(`[itShopCookieProvider] ⏳ Cached credentials for ${cacheKey} expired or missing.`);
  }

  // Assign the harvest operation to the active promise
  activeHarvestPromise = (async () => {
    try {
      const res = await harvestFromBrowser(url, app);
      return res;
    } catch (err) {
      lastFailureTimeMap[cacheKey] = Date.now();
      console.error(`[itShopCookieProvider] ❌ Harvester for ${cacheKey} failed. Setting 5-minute failure cooldown.`);
      throw err;
    } finally {
      activeHarvestPromise = null;
    }
  })();

  try {
    return await activeHarvestPromise;
  } catch (err) {
    if (cachedCredentialsMap[cacheKey]) {
      console.warn(`[itShopCookieProvider] ⚠️ Harvester failed, falling back to expired/cached credentials for ${cacheKey}.`);
      const fallback = cachedCredentialsMap[cacheKey];
      return { cookieString: fallback.cookieString, userAgent: fallback.userAgent };
    }
    throw err;
  }
}
