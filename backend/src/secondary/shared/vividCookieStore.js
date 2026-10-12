import { readFileSync, writeFileSync, existsSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const envFilePath = join(__dirname, "../../../SecondaryCookies.env");
const sessionFilePath = join(__dirname, "../../../vivid-session.json");

/* ======================================================================
 * Stateful Vivid Cookie Store — manages, updates & persists Vivid cookies
 * ====================================================================== */
const cookieMap = new Map();
const IGNORED_COOKIE_KEYS = new Set([
  "_ga",
  "_gcl_au",
  "_ga_JBGGNYCJ34",
  "_ga_M6CKC5LF2K",
]);

/** Load cookies initially: session cache first, fallback to SecondaryCookies.env */
function initCookieStore() {
  let rawCookie = "";

  // 1. Try reading live session cache if available
  if (existsSync(sessionFilePath)) {
    try {
      const data = JSON.parse(readFileSync(sessionFilePath, "utf-8"));
      if (data.cookies) {
        rawCookie = data.cookies;
      }
    } catch (e) {
      console.warn("[vivid-store] Failed to parse vivid-session.json, falling back to env");
    }
  }

  // 2. Fallback to SecondaryCookies.env (vividCookies)
  if (!rawCookie && existsSync(envFilePath)) {
    try {
      const raw = readFileSync(envFilePath, "utf-8");
      for (const line of raw.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eqIdx = trimmed.indexOf("=");
        if (eqIdx === -1) continue;
        const key = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
        if (key === "vividCookies") {
          rawCookie = val;
          break;
        }
      }
    } catch (err) {
      console.error("[vivid-store] Failed to load SecondaryCookies.env:", err.message);
    }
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
export function getVividCookieString() {
  const pairs = [];
  for (const [k, v] of cookieMap.entries()) {
    pairs.push(`${k}=${v}`);
  }
  return pairs.join("; ");
}

/** Update cookie store from incoming Set-Cookie headers and persist to disk */
export function updateVividCookiesFromResponse(res) {
  if (!res || !res.headers) return;
  // Akamai engellediği isteklere (sahte 404) yeni bot çerezleri (_abck, bm_sv...) gönderir;
  // bunları kaydetmek geçerli oturumu bozar. Yalnızca başarılı yanıtların çerezleri saklanır.
  if (!res.ok) return;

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
      const serialized = getVividCookieString();
      writeFileSync(
        sessionFilePath,
        JSON.stringify({ cookies: serialized, updatedAt: new Date().toISOString() }, null, 2),
        "utf-8"
      );
    } catch (e) {
      console.warn("[vivid-store] Failed to persist session cookies to disk:", e.message);
    }
  }
}

/* ======================================================================
 * Constants & Headers
 * ====================================================================== */
export const VIVID_BASE = "https://www.vividseats.com";
export const VIVID_TAX_MULTIPLIER = 1.0405;

export const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36",
  Accept: "application/json",
  "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8,tr;q=0.7",
  "Accept-Encoding": "gzip, deflate, br, zstd",
  "Brand-Name": "vs",
  "Cache-Control": "no-cache",
  Pragma: "no-cache",
  Referer: `${VIVID_BASE}/`,
};

/** Get headers object with up-to-date Vivid cookies included */
export function getVividHeaders(extraHeaders = {}) {
  const headers = { ...BROWSER_HEADERS, ...extraHeaders };
  const cookieStr = getVividCookieString();
  if (cookieStr) {
    headers["Cookie"] = cookieStr;
  }
  return headers;
}

// Initialize cookie store on module load
initCookieStore();

/**
 * Re-read cookies from disk (session file + SecondaryCookies.env).
 * Call this when a request fails due to expired / invalid cookies.
 */
export function reloadVividCookiesFromDisk() {
  cookieMap.clear();
  initCookieStore();
  console.log(`[vivid-store] Reloaded cookies from disk (${cookieMap.size} entries)`);
}
