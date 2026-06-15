import { writeFile, readFile } from "fs/promises";
import path from "path";

const MAX_COOKIE_AGE_MS = 90 * 60 * 1000; // 1.5 hours (Akamai session lifetime)
const DEFAULT_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36";

const COOKIE_FILE_PATH = path.resolve("fansale-cookies.json");

// In-memory cache
let cachedCredentials = null; // { cookieString, userAgent, _harvestedAt, source }
let lastUsedSource = null;    // Track which source was used when 403 occurred

/**
 * Loads credentials from persisted fansale-cookies.json file.
 */
async function loadPersistedCredentials() {
  try {
    const raw = await readFile(COOKIE_FILE_PATH, "utf-8");
    const data = JSON.parse(raw);

    if (data && data.cookieString && data._harvestedAt) {
      const age = Date.now() - data._harvestedAt;
      if (age < MAX_COOKIE_AGE_MS) {
        console.log(
          `[fansaleCookieProvider] 💾 Loaded persisted Fansale credentials (age: ${Math.round(age / 60000)} mins)`
        );
        return {
          cookieString: data.cookieString,
          userAgent: data.userAgent || DEFAULT_UA,
          _harvestedAt: data._harvestedAt,
          source: "file",
        };
      } else {
        console.log(
          `[fansaleCookieProvider] ⏳ Persisted credentials expired (age: ${Math.round(age / 60000)} mins)`
        );
      }
    }
  } catch {
    // File doesn't exist or is corrupted
  }
  return null;
}

/**
 * Loads credentials from FANSALE_COOKIE environment variable.
 */
function loadFromEnv() {
  const envCookie = process.env.FANSALE_COOKIE;
  if (envCookie) {
    const cleaned = envCookie.replace(/^["']|["']$/g, "");
    if (cleaned.length > 50) {
      console.log(`[fansaleCookieProvider] 📋 Loaded Fansale credentials from FANSALE_COOKIE env var`);
      return {
        cookieString: cleaned,
        userAgent: DEFAULT_UA,
        _harvestedAt: Date.now(),
        source: "env",
      };
    }
  }
  return null;
}

/**
 * Persists credentials to fansale-cookies.json for reuse across restarts.
 */
export async function persistFansaleCredentials(cookieString, userAgent) {
  try {
    const data = {
      cookieString,
      userAgent: userAgent || DEFAULT_UA,
      _harvestedAt: Date.now(),
    };
    await writeFile(COOKIE_FILE_PATH, JSON.stringify(data, null, 2), "utf-8");
    cachedCredentials = { ...data, source: "file" };
    console.log(`[fansaleCookieProvider] 💾 Persisted fresh Fansale credentials to fansale-cookies.json`);
  } catch (err) {
    console.error(`[fansaleCookieProvider] ⚠️ Failed to persist credentials: ${err.message}`);
  }
}

/**
 * Returns valid Fansale credentials (cookieString + userAgent).
 *
 * Normal flow:
 *   1. Memory cache → 2. fansale-cookies.json → 3. FANSALE_COOKIE env var
 *
 * On forceRefresh (after a 403):
 *   - If last source was "file" → skip file, try "env" first
 *   - If last source was "env" → skip env, try "file" first
 *   - This ensures we cycle between sources on repeated failures
 *
 * @param {boolean} forceRefresh - If true, skips current source and tries alternative
 * @returns {Promise<{ cookieString: string, userAgent: string }>}
 */
export async function getFansaleCredentials(forceRefresh = false) {
  // 1. Memory cache (if not force-refreshing and still fresh)
  if (!forceRefresh && cachedCredentials && Date.now() - cachedCredentials._harvestedAt < MAX_COOKIE_AGE_MS) {
    return { cookieString: cachedCredentials.cookieString, userAgent: cachedCredentials.userAgent };
  }

  if (forceRefresh) {
    console.log(`[fansaleCookieProvider] 🔄 Force refresh requested (last source: ${lastUsedSource || "none"})`);
    
    // On force refresh, try the OPPOSITE source from what was last used
    if (lastUsedSource === "file") {
      // File cookies failed → try env first
      const envCreds = loadFromEnv();
      if (envCreds) {
        cachedCredentials = envCreds;
        lastUsedSource = "env";
        return { cookieString: envCreds.cookieString, userAgent: envCreds.userAgent };
      }
    }
    
    if (lastUsedSource === "env") {
      // Env cookies failed → try file
      const fileCreds = await loadPersistedCredentials();
      if (fileCreds) {
        cachedCredentials = fileCreds;
        lastUsedSource = "file";
        return { cookieString: fileCreds.cookieString, userAgent: fileCreds.userAgent };
      }
    }

    // If opposite source also unavailable, try both in order
    const fileCreds = await loadPersistedCredentials();
    if (fileCreds) {
      cachedCredentials = fileCreds;
      lastUsedSource = "file";
      return { cookieString: fileCreds.cookieString, userAgent: fileCreds.userAgent };
    }

    const envCreds = loadFromEnv();
    if (envCreds) {
      cachedCredentials = envCreds;
      lastUsedSource = "env";
      return { cookieString: envCreds.cookieString, userAgent: envCreds.userAgent };
    }
  } else {
    // Normal flow (no force refresh)
    // 2. Try persisted file first
    const fileCreds = await loadPersistedCredentials();
    if (fileCreds) {
      cachedCredentials = fileCreds;
      lastUsedSource = "file";
      return { cookieString: fileCreds.cookieString, userAgent: fileCreds.userAgent };
    }

    // 3. Fallback to env var
    const envCreds = loadFromEnv();
    if (envCreds) {
      cachedCredentials = envCreds;
      lastUsedSource = "env";
      return { cookieString: envCreds.cookieString, userAgent: envCreds.userAgent };
    }
  }

  // 4. No credentials available
  console.error(
    `[fansaleCookieProvider] ❌ No Fansale credentials available!\n` +
    `  → Option 1: Set FANSALE_COOKIE in your .env file (from a real browser session)\n` +
    `  → Option 2: Run the Fansale Cookie Harvester (select "Fansale Cookie Harvester" in start menu)`
  );
  throw new Error("No Fansale credentials available. Set FANSALE_COOKIE in .env or run the Fansale Cookie Harvester.");
}
