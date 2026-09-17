import { connect } from "puppeteer-real-browser";
import { writeFile, readFile, mkdir } from "fs/promises";
import path from "path";
import { exec } from "child_process";

const MAX_COOKIE_AGE_MS = 60 * 60 * 1000; // 1 hour (Funcode session expiration limit)

// Default fallback URL and session directory
const DEFAULT_URL = "https://ln.funcode.hu/events/115332";
const COOKIE_DIR = path.resolve("hu-cookies");
const COOKIE_FILE_PATH = path.join(COOKIE_DIR, "hu-cookies-global.json");
const ISOLATED_SESSION_DIR = path.resolve("hu-session-puppeteer");

// In-memory cache
let cachedCredentials = null; // { cookieString, userAgent, _harvestedAt }

// Global Concurrency Mutex (single browser run at a time to prevent server memory crashes)
let activeHarvestPromise = null;

// Failure cooldown
let lastFailureTime = 0;
const HARVEST_COOLDOWN_MS = 10 * 1000; // 10 seconds cooldown on failure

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

function restoreFocusOnMac(previousApp) {
  if (!previousApp) {
    console.log("[huCookieProvider] 🙈 Chrome hidden via AppleScript.");
    return;
  }
  const script = [
    'tell application "System Events"',
    '  set visible of process "Google Chrome" to false',
    `  set frontmost of process "${previousApp}" to true`,
    'end tell',
  ].join("\n");

  exec(`osascript -e '${script}'`, (err) => {
    if (err) {
      console.log(`[huCookieProvider] 🙈 Chrome hidden (could not restore ${previousApp}).`);
    } else {
      console.log(`[huCookieProvider] 🙈 Chrome hidden, focus restored to ${previousApp}.`);
    }
  });
}

function formatCookieString(cookies) {
  return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}

async function loadPersistedCredentials() {
  try {
    const raw = await readFile(COOKIE_FILE_PATH, "utf-8");
    const data = JSON.parse(raw);

    if (data && data.cookieString && data.userAgent && data._harvestedAt) {
      const age = Date.now() - data._harvestedAt;
      if (age < MAX_COOKIE_AGE_MS) {
        cachedCredentials = {
          cookieString: data.cookieString,
          userAgent: data.userAgent,
          _harvestedAt: data._harvestedAt,
        };
        console.log(
          `[huCookieProvider] 💾 Loaded fresh persisted HU credentials (age: ${Math.round(age / 60000)} mins)`
        );
        return true;
      }
    }
  } catch (err) {
    // File doesn't exist or is corrupted, ignore
  }
  return false;
}

async function persistCredentials(cookieString, userAgent) {
  try {
    const data = {
      cookieString,
      userAgent,
      _harvestedAt: Date.now(),
    };
    await mkdir(COOKIE_DIR, { recursive: true });
    await writeFile(COOKIE_FILE_PATH, JSON.stringify(data, null, 2), "utf-8");
  } catch (err) {
    console.error(`[huCookieProvider] ⚠️ Failed to persist HU credentials: ${err.message}`);
  }
}

async function harvestFromBrowser(eventId = null) {
  const targetUrl = eventId ? `https://ln.funcode.hu/events/${eventId}` : DEFAULT_URL;
  console.log(`[huCookieProvider] 🌐 Launching headful browser to harvest fresh HU session cookies...`);
  const start = Date.now();

  const previousApp = await getFrontmostApp();

  const { browser, page } = await connect({
    headless: false,
    turnstile: true,
    args: [
      "--test-type",
      "--hide-crash-restore-bubble",
      "--disable-session-crashed-bubble",
      `--user-data-dir=${ISOLATED_SESSION_DIR}`,
      "--window-position=-2400,-2400", // Off-screen: prevents macOS focus stealing
    ]
  });

  restoreFocusOnMac(previousApp);

  try {
    const userAgent = await page.evaluate(() => navigator.userAgent);
    console.log(`[huCookieProvider] Browser running with User-Agent: ${userAgent}`);

    // Clear old session cookies before navigation to ensure fresh session
    console.log("[huCookieProvider] 🧹 Clearing previous session cookies...");
    try {
      const client = await page.target().createCDPSession();
      await client.send("Network.clearBrowserCookies");
    } catch (clearErr) {
      console.warn(`[huCookieProvider] ⚠️ Failed to clear cookies: ${clearErr.message}`);
    }

    console.log(`[huCookieProvider] 🧭 Navigating to: ${targetUrl}`);
    await page.goto(targetUrl, { waitUntil: "load", timeout: 45000 }).catch(() => {});

    // Stabilization delay to let Laravel/Inertia cookies set
    await new Promise((r) => setTimeout(r, 6000));

    // Get cookies using CDP to capture all advanced cookie flags
    let cookies = [];
    try {
      const client = await page.target().createCDPSession();
      const res = await client.send("Network.getAllCookies");
      cookies = res.cookies || [];
    } catch {
      cookies = await page.cookies().catch(() => []);
    }

    const hasXsrf = cookies.some((c) => c.name === "XSRF-TOKEN");
    const hasSession = cookies.some((c) => c.name.includes("session"));

    console.log(`[huCookieProvider] 📊 Retrieved ${cookies.length} cookies. XSRF: ${hasXsrf ? "✅" : "❌"}, Session: ${hasSession ? "✅" : "❌"}`);

    if (cookies.length === 0) {
      throw new Error("No cookies retrieved from funcode.hu");
    }

    const cookieString = formatCookieString(cookies);
    await browser.close();

    const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
    console.log(`[huCookieProvider] 🎉 Successfully harvested fresh cookies in ${elapsedSec}s!`);

    cachedCredentials = {
      cookieString,
      userAgent,
      _harvestedAt: Date.now(),
    };

    await persistCredentials(cookieString, userAgent);
    return cachedCredentials;
  } catch (err) {
    try {
      await browser.close();
    } catch {}
    console.error(`[huCookieProvider] ❌ Headless cookie harvesting failed: ${err.message}`);
    throw err;
  }
}

export async function getHUCredentials(eventId = null, forceRefresh = false) {
  if (activeHarvestPromise) {
    console.log(`[huCookieProvider] ⏳ Another harvest is already in progress. Waiting...`);
    return await activeHarvestPromise;
  }

  // Check memory/persisted cache
  if (!forceRefresh && cachedCredentials && Date.now() - cachedCredentials._harvestedAt < MAX_COOKIE_AGE_MS) {
    return cachedCredentials;
  }

  if (!forceRefresh && !cachedCredentials) {
    const loaded = await loadPersistedCredentials();
    if (loaded && cachedCredentials) {
      return cachedCredentials;
    }
  }

  // Handle failure cooldown
  if (forceRefresh) {
    const timeSinceFailure = Date.now() - lastFailureTime;
    if (timeSinceFailure < HARVEST_COOLDOWN_MS) {
      const remainingSec = Math.round((HARVEST_COOLDOWN_MS - timeSinceFailure) / 1000);
      console.warn(`[huCookieProvider] ⚠️ Harvester in failure cooldown for another ${remainingSec}s. Skipping browser launch.`);
      if (cachedCredentials) {
        console.warn(`[huCookieProvider] ⚠️ Falling back to cached/expired credentials.`);
        return cachedCredentials;
      }
      throw new Error(`HU Harvester is in failure cooldown and no cached credentials exist.`);
    }
  }

  if (forceRefresh) {
    console.log(`[huCookieProvider] ⚠️ Force refresh requested (previous session expired or invalid).`);
  } else {
    console.log(`[huCookieProvider] ⏳ Cached HU credentials expired or missing.`);
  }

  activeHarvestPromise = (async () => {
    try {
      const res = await harvestFromBrowser(eventId);
      return res;
    } catch (err) {
      lastFailureTime = Date.now();
      console.error(`[huCookieProvider] ❌ HU Harvester failed. Setting failure cooldown.`);
      throw err;
    } finally {
      activeHarvestPromise = null;
    }
  })();

  try {
    return await activeHarvestPromise;
  } catch (err) {
    if (cachedCredentials) {
      console.warn(`[huCookieProvider] ⚠️ Harvester failed, falling back to expired/cached credentials.`);
      return cachedCredentials;
    }
    throw err;
  }
}
