import { readFileSync, writeFileSync, renameSync, existsSync, statSync } from "fs";
import { createHash } from "crypto";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const envFilePath = join(__dirname, "../../../SecondaryCookies.env");
const sessionFilePath = join(__dirname, "../../../viagogo-session.json");

/* ======================================================================
 * Stateful Viagogo Cookie Store — manages, updates & persists cookies
 *
 * Kaynaklar:
 *  - viagogo-session.json: canlı cookie'ler (Set-Cookie ile tazelenir) +
 *    harvester'ın yazdığı tarayıcı kimliği (User-Agent, sec-ch-ua)
 *  - SecondaryCookies.env (searchResultCookie): elle yapıştırılan yedek
 *
 * Kaynak seçimi env dosyasının tarihine göre değil, Viagogo cookie DEĞERİNE göre yapılır:
 * env'deki Viagogo cookie'si session'ın son gördüğünden farklıysa (elle yeni cookie yapıştırıldı)
 * env kullanılır; aynıysa session kullanılır. Böylece env'e başka bir sitenin cookie'si
 * yapıştırılınca harvest edilmiş cookie'ler devreden çıkmaz. Son görülen değerin özeti
 * session dosyasında `envCookieHash` olarak tutulur.
 * ====================================================================== */
const cookieMap = new Map();
const IGNORED_COOKIE_KEYS = new Set([
  "_ga",
  "_gcl_au",
  "_ga_1686WQLB4Q",
  "_ga_JBGGNYCJ34",
]);

/** Harvester'dan gelen tarayıcı kimliği — cookie'yi üreten tarayıcıyla aynı header'ları göndermek için */
let identity = { userAgent: null, secChUa: null, secChUaPlatform: null };
let harvestedAt = 0;

let lastEnvMtime = 0;
let lastSessionMtime = 0;
/** Son yüklenen / görülen env Viagogo cookie'sinin özeti */
let lastEnvCookieHash = null;

function hashCookie(value) {
  return value ? createHash("sha256").update(value).digest("hex").slice(0, 16) : null;
}

function getMtime(filePath) {
  try {
    return statSync(filePath).mtimeMs;
  } catch {
    return 0;
  }
}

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

function readSessionFile() {
  if (!existsSync(sessionFilePath)) return null;
  try {
    return JSON.parse(readFileSync(sessionFilePath, "utf-8"));
  } catch {
    return null;
  }
}

function mergeCookieString(rawCookie) {
  if (!rawCookie) return;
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

function applySessionData(data) {
  cookieMap.clear();
  mergeCookieString(data.cookies || "");
  identity = {
    userAgent: data.userAgent || null,
    secChUa: data.secChUa || null,
    secChUaPlatform: data.secChUaPlatform || null,
  };
  harvestedAt = data.harvestedAt || 0;
  if (data.envCookieHash !== undefined) lastEnvCookieHash = data.envCookieHash;
}

function persistSession() {
  try {
    const payload = {
      cookies: getViagogoCookieString(),
      ...identity,
      harvestedAt: harvestedAt || null,
      envCookieHash: lastEnvCookieHash,
      updatedAt: new Date().toISOString(),
    };
    const tmpPath = `${sessionFilePath}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(payload, null, 2), "utf-8");
    renameSync(tmpPath, sessionFilePath);
    lastSessionMtime = getMtime(sessionFilePath);
  } catch (e) {
    console.warn("[viagogo-store] Failed to persist session cookies to disk:", e.message);
  }
}

/**
 * Açılış: env'deki Viagogo cookie'si session'ın son gördüğü değerden farklıysa env'i,
 * değilse viagogo-session.json'ı yükle.
 */
function initCookieStore() {
  lastEnvMtime = getMtime(envFilePath);
  lastSessionMtime = getMtime(sessionFilePath);

  const envCookie = readEnvCookie();
  const envHash = hashCookie(envCookie);
  const session = readSessionFile();

  let useSession;
  if (!session?.cookies) {
    useSession = false;
  } else if (!envCookie) {
    useSession = true;
  } else if (session.envCookieHash !== undefined) {
    // Viagogo env cookie'si session'dan sonra elle değiştirilmediyse session geçerli
    useSession = session.envCookieHash === envHash;
  } else {
    // Eski biçimli session (envCookieHash yok): eski kural, bir kereliğine
    const sessionTime = session.updatedAt ? Date.parse(session.updatedAt) || lastSessionMtime : lastSessionMtime;
    useSession = sessionTime >= lastEnvMtime;
  }

  if (useSession) {
    applySessionData(session);
    lastEnvCookieHash = envHash;
  } else if (envCookie) {
    mergeCookieString(envCookie);
    lastEnvCookieHash = envHash;
    if (session?.cookies) {
      console.log("[viagogo-store] 🔄 SecondaryCookies.env'deki Viagogo cookie'si değişmiş, env kullanılıyor");
      persistSession();
    }
  }
}

/** Disk üzerindeki değişiklikleri yakala: env elle güncellendiyse veya başka bir process harvest yaptıysa */
function syncFromDiskIfNeeded() {
  const envMtime = getMtime(envFilePath);
  if (envMtime > lastEnvMtime) {
    lastEnvMtime = envMtime;
    const envCookie = readEnvCookie();
    const envHash = hashCookie(envCookie);
    // Dosya başka bir sitenin cookie'si yüzünden değiştiyse Viagogo cookie'leri korunur
    if (envCookie && envHash !== lastEnvCookieHash) {
      lastEnvCookieHash = envHash;
      mergeCookieString(envCookie);
      // Elle yapıştırılan cookie harvester tarayıcısından gelmiyor — varsayılan header'lara dön
      identity = { userAgent: null, secChUa: null, secChUaPlatform: null };
      console.log(`[viagogo-store] 🔄 SecondaryCookies.env güncellendi, cookie'ler yeniden yüklendi (${cookieMap.size} adet)`);
    }
  }

  const sessionMtime = getMtime(sessionFilePath);
  if (sessionMtime > lastSessionMtime) {
    lastSessionMtime = sessionMtime;
    const session = readSessionFile();
    if (session?.cookies && (session.harvestedAt || 0) > harvestedAt) {
      applySessionData(session);
      console.log(`[viagogo-store] 🔄 Yeni harvest algılandı, cookie'ler yeniden yüklendi (${cookieMap.size} adet)`);
    }
  }
}

/** Get formatted cookie string for outgoing requests */
export function getViagogoCookieString() {
  syncFromDiskIfNeeded();
  // Enforce EUR currency so StubHub/Viagogo always return prices natively in EUR without FX spread
  cookieMap.set("currency", "EUR");
  if (!cookieMap.has("wsp") || !cookieMap.get("wsp")?.includes("EUR")) {
    cookieMap.set("wsp", "eyJfX3R5cGUiOiJWaWFnb2dvLklkZW50aXR5U2VydmljZS5Qcm9maWxlLCBWaWFnb2dvLklkZW50aXR5U2VydmljZSIsImMiOiJFVVIifQ2");
  }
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

  if (updated) persistSession();
}

/**
 * Harvester'ın topladığı cookie'leri ve tarayıcı kimliğini store'a uygula.
 * Mevcut cookie'lerin tamamı değiştirilir (bayat datadome / aws-waf-token kalmasın).
 *
 * @param {object} data
 * @param {Array<{name: string, value: string}>} data.cookies
 * @param {string} data.userAgent
 * @param {string|null} data.secChUa
 * @param {string|null} data.secChUaPlatform
 */
export function applyHarvestedViagogoSession({ cookies, userAgent, secChUa, secChUaPlatform }) {
  cookieMap.clear();
  for (const c of cookies) {
    if (!IGNORED_COOKIE_KEYS.has(c.name)) cookieMap.set(c.name, c.value);
  }
  identity = { userAgent: userAgent || null, secChUa: secChUa || null, secChUaPlatform: secChUaPlatform || null };
  harvestedAt = Date.now();
  persistSession();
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
  "sec-fetch-dest": "empty",
  "sec-fetch-mode": "cors",
  "sec-fetch-site": "same-origin",
};

/** Get headers object with up-to-date Viagogo cookies included */
export function getViagogoHeaders(extraHeaders = {}) {
  const cookieStr = getViagogoCookieString();
  const headers = { ...BROWSER_HEADERS };
  // Cookie'yi üreten tarayıcının kimliğini kullan (DataDome UA/cookie tutarsızlığını yakalar)
  if (identity.userAgent) headers["User-Agent"] = identity.userAgent;
  if (identity.secChUa) headers["sec-ch-ua"] = identity.secChUa;
  if (identity.secChUaPlatform) headers["sec-ch-ua-platform"] = identity.secChUaPlatform;
  Object.assign(headers, extraHeaders);
  if (cookieStr) {
    headers["Cookie"] = cookieStr;
  }
  return headers;
}

// Initialize cookie store on module load
initCookieStore();

/**
 * Re-read cookies from disk (env Viagogo cookie'si değiştiyse env, değilse viagogo-session.json).
 */
export function reloadViagogoCookiesFromDisk() {
  cookieMap.clear();
  identity = { userAgent: null, secChUa: null, secChUaPlatform: null };
  harvestedAt = 0;
  lastEnvCookieHash = null;
  initCookieStore();
  console.log(`[viagogo-store] Reloaded cookies from disk (${cookieMap.size} entries)`);
}
