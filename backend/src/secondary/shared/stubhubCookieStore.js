import { readFileSync, writeFileSync, existsSync, statSync } from "fs";
import { createHash, createHmac, randomBytes } from "crypto";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const envFilePath = join(__dirname, "../../../SecondaryCookies.env");
const sessionFilePath = join(__dirname, "../../../stubhub-session.json");

/* ======================================================================
 * Stateful Cookie Store — automatically manages & refreshes tokens
 * ====================================================================== */
const cookieMap = new Map();
const IGNORED_COOKIE_KEYS = new Set([
  "_ga",
  "_gcl_au",
  "_ga_JBGGNYCJ34",
  "_ga_M6CKC5LF2K",
]);

/** Son yüklenen / görülen env StubHub cookie'sinin özeti (session dosyasında `envCookieHash`) */
let lastEnvCookieHash = null;

function hashCookie(value) {
  return value ? createHash("sha256").update(value).digest("hex").slice(0, 16) : null;
}

function readEnvCookie() {
  if (!existsSync(envFilePath)) return "";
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
      if (key === "stubhubSearchCookie") return val;
    }
  } catch (err) {
    console.error("[stubhub-store] Failed to load SecondaryCookies.env:", err.message);
  }
  return "";
}

function readSessionFile() {
  if (!existsSync(sessionFilePath)) return null;
  try {
    return JSON.parse(readFileSync(sessionFilePath, "utf-8"));
  } catch (e) {
    console.warn("[stubhub-store] Failed to parse stubhub-session.json, falling back to env");
    return null;
  }
}

function getMtime(filePath) {
  try {
    return statSync(filePath).mtimeMs;
  } catch {
    return 0;
  }
}

function persistSession() {
  try {
    writeFileSync(
      sessionFilePath,
      JSON.stringify({ cookies: getCookieString(), envCookieHash: lastEnvCookieHash, updatedAt: new Date().toISOString() }, null, 2),
      "utf-8"
    );
  } catch (e) {
    console.warn("[stubhub-store] Failed to persist session cookies to disk:", e.message);
  }
}

/**
 * Load cookies initially. Kaynak seçimi env StubHub cookie DEĞERİNE göre yapılır:
 * env'deki stubhubSearchCookie session'ın son gördüğünden farklıysa (elle yeni cookie yapıştırıldı)
 * env, aynıysa stubhub-session.json kullanılır.
 */
function initCookieStore() {
  let rawCookie = "";

  const envCookie = readEnvCookie();
  const envHash = hashCookie(envCookie);
  const session = readSessionFile();

  let useSession;
  if (!session?.cookies) {
    useSession = false;
  } else if (!envCookie) {
    useSession = true;
  } else if (session.envCookieHash !== undefined) {
    useSession = session.envCookieHash === envHash;
  } else {
    // Eski biçimli session (envCookieHash yok): env dosyası session'dan yeniyse env, bir kereliğine
    const sessionTime = session.updatedAt ? Date.parse(session.updatedAt) || 0 : getMtime(sessionFilePath);
    useSession = sessionTime >= getMtime(envFilePath);
  }

  let fromEnvOverSession = false;
  if (useSession) {
    rawCookie = session.cookies;
  } else if (envCookie) {
    rawCookie = envCookie;
    fromEnvOverSession = Boolean(session?.cookies);
    console.log(
      fromEnvOverSession
        ? "[stubhub-store] 🔄 SecondaryCookies.env'deki StubHub cookie'si değişmiş, env kullanılıyor"
        : "[stubhub-store] Loaded base cookie from SecondaryCookies.env"
    );
  }
  lastEnvCookieHash = envHash;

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

  // Yeni env cookie'si eski session'ın yerini aldı; bir sonraki açılışta da geçerli olsun
  if (fromEnvOverSession) persistSession();
}

/** Get formatted cookie string for outgoing requests */
export function getCookieString() {
  const pairs = [];
  for (const [k, v] of cookieMap.entries()) {
    pairs.push(`${k}=${v}`);
  }
  return pairs.join("; ");
}

/** Update cookie store from incoming Set-Cookie headers and persist to disk */
export function updateCookiesFromResponse(res) {
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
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

  if (updated) persistSession();
}

/* ======================================================================
 * Hawk Authentication — extract credentials from active SH_BAU cookie
 * ====================================================================== */
function getHawkCredentials() {
  const bauVal = cookieMap.get("SH_BAU");
  if (!bauVal) return null;
  try {
    const decoded = decodeURIComponent(bauVal);
    return JSON.parse(decoded);
  } catch {
    return null;
  }
}

/**
 * Generate a Hawk Authorization header for StubHub API requests.
 */
export function generateHawkHeader(url, method = "GET") {
  const creds = getHawkCredentials();
  if (!creds) return "";

  const { id, key, algorithm } = creds;
  const ts = Math.floor(Date.now() / 1000).toString();
  const nonce = randomBytes(4).toString("hex") + "Oe";

  const parsed = new URL(url);
  const host = parsed.hostname;
  const port = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
  const resource = parsed.pathname + parsed.search;

  const normalizedString = [
    "hawk.1.header",
    ts,
    nonce,
    method.toUpperCase(),
    resource,
    host,
    port,
    "",
    "",
    "",
  ].join("\n");

  const mac = createHmac(algorithm, key)
    .update(normalizedString)
    .digest("base64");

  return `Hawk id="${id}", ts="${ts}", nonce="${nonce}", mac="${mac}"`;
}

/* ======================================================================
 * Constants & Helpers
 * ====================================================================== */
export const STUBHUB_BASE = "https://www.stubhub.ie";
export const SHSTORE = "14"; // Ireland store

export const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
  Accept: "application/json",
  "Accept-Language": "en-IE",
  "Cache-Control": "no-cache",
  Pragma: "no-cache",
  Priority: "u=1, i",
  "sec-ch-ua":
    '"Not;A=Brand";v="8", "Chromium";v="150", "Google Chrome";v="150"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"macOS"',
  "sec-fetch-dest": "empty",
  "sec-fetch-mode": "cors",
  "sec-fetch-site": "same-origin",
  Referer: `${STUBHUB_BASE}/`,
};

/** Convert URLSearchParams to a query string with %20 instead of + */
export function toQueryString(params) {
  return params.toString().replace(/\+/g, "%20");
}

/**
 * Safely parse a fetch response as JSON.
 */
export async function safeJsonParse(res, label) {
  const ct = res.headers.get("content-type") || "";

  if (!ct.includes("json")) {
    const preview = (await res.text()).slice(0, 300);
    console.error(
      `[stubhub] ${label} returned non-JSON (${res.status}, content-type: ${ct}):`,
      preview
    );
    throw new Error(
      `${label}: expected JSON but got ${ct || "unknown"} (status ${res.status}). ` +
        "Cookies may be expired — refresh SecondaryCookies.env."
    );
  }

  return res.json();
}

// Initialize cookie store on module load
initCookieStore();

/**
 * Re-read cookies from disk (session file + SecondaryCookies.env).
 * Call this when a request fails due to expired / invalid cookies
 * so the next attempt uses the latest values from disk.
 */
export function reloadStubhubCookiesFromDisk() {
  cookieMap.clear();
  initCookieStore();
  console.log(`[stubhub-store] Reloaded cookies from disk (${cookieMap.size} entries)`);
}
