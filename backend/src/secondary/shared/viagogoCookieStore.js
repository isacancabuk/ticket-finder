import { readFileSync, writeFileSync, existsSync, statSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const envFilePath = join(__dirname, "../../../SecondaryCookies.env");
const sessionFilePath = join(__dirname, "../../../viagogo-session.json");

/* ======================================================================
 * Stateful Viagogo Cookie Store — manages, updates & persists cookies
 * ====================================================================== */
const cookieMap = new Map();
const IGNORED_COOKIE_KEYS = new Set([
  "_ga",
  "_gcl_au",
  "_ga_1686WQLB4Q",
  "_ga_JBGGNYCJ34",
]);

function readEnvCookie() {
  if (!existsSync(envFilePath)) return "";
  try {
    const raw = readFileSync(envFilePath, "utf-8");
    let resultCookie = "";
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
      if (key === "searchResultCookie" && val) {
        resultCookie = val;
        break;
      }
      if (!resultCookie && key === "searchCookie" && val) {
        resultCookie = val;
      }
    }
    return resultCookie;
  } catch (err) {
    console.error("[viagogo-store] Failed to load SecondaryCookies.env:", err.message);
    return "";
  }
}

function readSessionCookie() {
  if (!existsSync(sessionFilePath)) return "";
  try {
    const data = JSON.parse(readFileSync(sessionFilePath, "utf-8"));
    return data.cookies || "";
  } catch {
    return "";
  }
}

/** Load cookies: SecondaryCookies.env takes precedence if modified or on reload */
function initCookieStore() {
  let envCookie = readEnvCookie();
  let sessionCookie = readSessionCookie();

  let rawCookie = envCookie;

  // If session file exists and is strictly newer than env file, use session
  if (sessionCookie && existsSync(sessionFilePath) && existsSync(envFilePath)) {
    try {
      const envMtime = statSync(envFilePath).mtimeMs;
      const sessionMtime = statSync(sessionFilePath).mtimeMs;
      if (sessionMtime > envMtime + 1000) {
        rawCookie = sessionCookie;
      }
    } catch {}
  } else if (!rawCookie && sessionCookie) {
    rawCookie = sessionCookie;
  }

  // Parse rawCookie into cookieMap
  if (rawCookie) {
    rawCookie.split(";").forEach((c) => {
      const parts = c.trim().split("=");
      if (parts[0]) {
        const k = parts[0].trim();
        if (!IGNORED_COOKIE_KEYS.has(k)) {
          cookieMap.set(k, parts.slice(1).join("="));
        }
      }
    });
  }
}

/** Get formatted cookie string for outgoing requests */
export function getViagogoCookieString() {
  const pairs = [];
  for (const [k, v] of cookieMap.entries()) {
    pairs.push(`${k}=${v}`);
  }
  return pairs.join("; ");
}

/** Update cookie store from incoming Set-Cookie headers and persist to disk */
export function updateViagogoCookiesFromResponse(res) {
  if (!res || !res.headers) return;
  // NEVER accept cookies from 4xx/5xx responses (especially 403 Forbidden DataDome challenge cookies)
  if (res.status >= 400) return;

  let setCookies = [];
  if (typeof res.headers.getSetCookie === "function") {
    setCookies = res.headers.getSetCookie();
  } else if (res.headers.get) {
    const headerVal = res.headers.get("set-cookie");
    if (headerVal) {
      setCookies = [headerVal];
    }
  }

  if (!setCookies.length) return;

  let updated = false;
  setCookies.forEach((c) => {
    const mainPart = c.split(";")[0].trim();
    const parts = mainPart.split("=");
    if (parts[0]) {
      const k = parts[0].trim();
      const v = parts.slice(1).join("=");
      if (!IGNORED_COOKIE_KEYS.has(k)) {
        cookieMap.set(k, v);
        updated = true;
      }
    }
  });

  if (updated) {
    try {
      const serialized = getViagogoCookieString();
      writeFileSync(
        sessionFilePath,
        JSON.stringify({ cookies: serialized, updatedAt: new Date().toISOString() }, null, 2),
        "utf-8"
      );
    } catch (e) {
      console.warn("[viagogo-store] Failed to persist session cookies to disk:", e.message);
    }
  }
}

/* ======================================================================
 * Base Headers
 * ====================================================================== */
export const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "*/*",
  "Accept-Language": "en-US,en;q=0.9,tr;q=0.8",
  "sec-ch-ua": '"Chromium";v="131", "Not_A Brand";v="24"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"macOS"',
  "Sec-Fetch-Dest": "empty",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Site": "same-origin",
};

/** Get headers object with up-to-date Viagogo cookies included */
export function getViagogoHeaders(extraHeaders = {}) {
  const headers = { ...BROWSER_HEADERS, ...extraHeaders };
  const cookieStr = getViagogoCookieString();
  if (cookieStr) {
    headers["Cookie"] = cookieStr;
  }
  return headers;
}

// Initialize cookie store on module load
initCookieStore();

/**
 * Re-read cookies from disk (SecondaryCookies.env always reloaded).
 * Call this when a request fails due to expired / invalid cookies.
 */
export function reloadViagogoCookiesFromDisk() {
  cookieMap.clear();
  initCookieStore();
  console.log(`[viagogo-store] Reloaded cookies from disk (${cookieMap.size} entries)`);
}
