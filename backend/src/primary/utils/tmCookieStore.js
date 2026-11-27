import fs from "fs";
import path from "path";
import { parse } from "dotenv";
import { PRIMARY_COOKIES_PATH } from "../../loadEnv.js";

/**
 * Ticketmaster Primary Cookie Store (DE, ES, NL, PL, BE, SE, CH, AT, DK, CZ, AE, UK, AU, MX, IT)
 *
 * - PrimaryCookies.env dosyasının mtime'ını izler; dosya diskte güncellendiği anda
 *   (harvester ya da manuel yapıştırma ile) process restart'ına gerek kalmadan
 *   process.env ve bellek içi önbelleği sıcak (hot-reload) günceller.
 * - Her domain'in `tmpt` (1:CAIS...) protobuf token'ındaki `f3` (issued_at Unix sn)
 *   zaman damgasını decode ederek kalan ömrünü hesaplar ve hangi cookie'nin aktif
 *   kullanıldığını loglar.
 */

export const TM_COOKIE_DOMAINS = ["DE", "ES", "NL", "PL", "BE", "SE", "CH", "AT", "DK", "CZ", "AE", "UK", "AU", "MX"];
export const TM_SIX_HOUR_DOMAINS = ["DE", "ES", "NL", "PL", "BE", "SE", "CH", "AT", "DK", "CZ", "AE", "UK", "AU"];

const DOMAIN_TO_ENV_KEY = {
  DE: "TM_DE_COOKIE",
  ES: "TM_ES_COOKIE",
  NL: "TM_NL_COOKIE",
  PL: "TM_PL_COOKIE",
  BE: "TM_BE_COOKIE",
  SE: "TM_SE_COOKIE",
  CH: "TM_CH_COOKIE",
  AT: "TM_AT_COOKIE",
  DK: "TM_DK_COOKIE",
  CZ: "TM_CZ_COOKIE",
  AE: "TM_AE_COOKIE",
  FI: "TM_FI_COOKIE", // harvester listelerinde (TM_COOKIE_DOMAINS) değil: yalnızca PrimaryCookies.env'den okunur
  UK: "TM_UK_COOKIE",
  AU: "TM_AU_COOKIE",
  MX: "TM_MX_COOKIE",
  IT: "TM_IT_COOKIE",
};

let lastLoadedMtimeMs = 0;
let initialized = false;
const cookieCache = new Map(); // envKey -> cookieString
const lastLoggedHash = new Map(); // envKey -> short identifier

function getFileMtimeMs(filePath) {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return 0;
  }
}

/**
 * `tmpt=1:<base64>` protobuf token'ını decode eder.
 * f1: versiyon (1 = eski ms, 2 = yeni sn)
 * f3: issued_at timestamp (v2'de Unix saniye, v1'de Unix milisaniye)
 *
 * @param {string} cookieStr
 * @returns {{ hasTmpt: boolean, version: number|null, issuedAtMs: number|null, issuedAtSec: number|null, ageMs: number|null, ageMin: number|null, shortId: string|null }}
 */
export function decodeTmptInfo(cookieStr) {
  if (!cookieStr || typeof cookieStr !== "string") {
    return { hasTmpt: false, version: null, issuedAtMs: null, issuedAtSec: null, ageMs: null, ageMin: null, shortId: null };
  }
  const m = cookieStr.match(/(?:^|;\s*)tmpt=1:([^;\s]+)/);
  if (!m || !m[1]) {
    return { hasTmpt: false, version: null, issuedAtMs: null, issuedAtSec: null, ageMs: null, ageMin: null, shortId: null };
  }

  const rawB64 = m[1];
  const shortId = rawB64.slice(-10);

  try {
    const norm = rawB64.replace(/-/g, "+").replace(/_/g, "/");
    const buf = Buffer.from(norm, "base64");
    let i = 0;
    const readVarint = () => {
      let val = 0n;
      let shift = 0n;
      while (i < buf.length) {
        const b = BigInt(buf[i++]);
        val |= (b & 0x7fn) << shift;
        if ((b & 0x80n) === 0n) break;
        shift += 7n;
      }
      return val;
    };

    const fields = {};
    while (i < buf.length) {
      const tag = Number(readVarint());
      const fn = tag >> 3;
      const wt = tag & 7;
      if (wt === 0) {
        fields[fn] = Number(readVarint());
      } else if (wt === 2) {
        const len = Number(readVarint());
        i += len;
      } else if (wt === 5) {
        i += 4;
      } else if (wt === 1) {
        i += 8;
      } else {
        break;
      }
    }

    const version = fields[1] ?? null;
    const rawTs = fields[3] ?? null;
    let issuedAtMs = null;
    if (typeof rawTs === "number" && rawTs > 0) {
      issuedAtMs = rawTs > 1e11 ? rawTs : rawTs * 1000;
    }
    const issuedAtSec = issuedAtMs ? Math.floor(issuedAtMs / 1000) : null;
    const ageMs = issuedAtMs ? Math.max(0, Date.now() - issuedAtMs) : null;
    const ageMin = ageMs != null ? Math.round(ageMs / 60000) : null;

    return { hasTmpt: true, version, issuedAtMs, issuedAtSec, ageMs, ageMin, shortId };
  } catch {
    return { hasTmpt: true, version: null, issuedAtMs: null, issuedAtSec: null, ageMs: null, ageMin: null, shortId };
  }
}

function formatAgeSummary(domains = TM_COOKIE_DOMAINS) {
  const parts = [];
  for (const d of domains) {
    const key = DOMAIN_TO_ENV_KEY[d];
    const val = cookieCache.get(key) || process.env[key] || "";
    const info = decodeTmptInfo(val);
    if (!val) {
      parts.push(`${d}:YOK`);
    } else if (!info.hasTmpt) {
      parts.push(`${d}:tmpt-yok`);
    } else if (info.ageMin != null) {
      const ageStr =
        info.ageMin >= 60
          ? `${(info.ageMin / 60).toFixed(1)}sa`
          : `${info.ageMin}dk`;
      parts.push(`${d}(#${info.shortId} ${ageStr})`);
    } else {
      parts.push(`${d}(#${info.shortId})`);
    }
  }
  return parts.join(" ");
}

/**
 * PrimaryCookies.env dosyasını diskten okur (mtime değiştiyse veya force=true ise)
 * ve hem cookieCache'i hem process.env'i günceller.
 */
export function syncTmCookiesFromDisk({ force = false, silent = false } = {}) {
  const mtimeMs = getFileMtimeMs(PRIMARY_COOKIES_PATH);
  if (!force && initialized && mtimeMs > 0 && mtimeMs === lastLoadedMtimeMs) {
    return false;
  }

  let changedCount = 0;
  if (mtimeMs > 0) {
    try {
      const raw = fs.readFileSync(PRIMARY_COOKIES_PATH, "utf-8");
      const parsed = parse(raw);
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "string") {
          const prev = cookieCache.get(k);
          cookieCache.set(k, v);
          process.env[k] = v;
          const info = decodeTmptInfo(v);
          const curHash = `${v.length}:${info.shortId || ""}`;
          if (lastLoggedHash.get(k) !== curHash) {
            lastLoggedHash.set(k, curHash);
            if (prev !== undefined && prev !== v) changedCount++;
          }
        }
      }
      lastLoadedMtimeMs = mtimeMs;
    } catch (err) {
      console.warn(`[tmCookieStore] ⚠️ PrimaryCookies.env okunamadı: ${err.message}`);
    }
  } else {
    // Fallback: process.env'de ne varsa onu al
    for (const key of Object.values(DOMAIN_TO_ENV_KEY)) {
      if (process.env[key]) cookieCache.set(key, process.env[key]);
    }
  }

  const wasInitialized = initialized;
  initialized = true;

  // İlk yüklemede log yok (her lane / harvester açılışında gereksiz kalabalık yapıyordu);
  // sadece çalışma sırasındaki güncellemeler / zorunlu yeniden yüklemeler loglanır.
  if (!silent && wasInitialized && (changedCount > 0 || force)) {
    const action = changedCount > 0
      ? `güncellendi (${changedCount} yeni cookie aktif)`
      : "yeniden yüklendi";
    console.log(`[tmCookieStore] 🍪 PrimaryCookies.env ${action} — ${formatAgeSummary()}`);
  }

  return changedCount > 0;
}

/**
 * İlgili domain ("DE", "UK", "TM_DE_COOKIE" vb.) için en güncel cookie string'ini döndürür.
 * Her çağrıda PrimaryCookies.env mtime kontrolü yapar (statSync ~mikrosaniye sürer);
 * dosya değiştiyse anında yeni cookie'yi yükleyip döndürür.
 *
 * @param {string} domainOrEnvKey - "DE", "ES", ..., "UK", "MX" veya "TM_DE_COOKIE"
 * @returns {string}
 */
export function getTmCookie(domainOrEnvKey) {
  syncTmCookiesFromDisk();
  const upper = String(domainOrEnvKey || "").toUpperCase().trim();
  const envKey = DOMAIN_TO_ENV_KEY[upper] || upper;
  return cookieCache.get(envKey) || process.env[envKey] || "";
}

/**
 * Tüm domain'lerin mevcut cookie sağlık/yaş durumunu döndürür.
 * @param {number} maxAgeMs - Maksimum geçerli yaş (varsayılan: 5 saat)
 */
export function getTmCookiesHealthReport(maxAgeMs = 5 * 60 * 60 * 1000) {
  syncTmCookiesFromDisk();
  const report = {};
  const expiredDomains = [];

  for (const domain of TM_COOKIE_DOMAINS) {
    const envKey = DOMAIN_TO_ENV_KEY[domain];
    const cookie = cookieCache.get(envKey) || process.env[envKey] || "";
    const info = decodeTmptInfo(cookie);
    const enforceTtl = TM_SIX_HOUR_DOMAINS.includes(domain);
    const isExpired =
      !cookie ||
      !info.hasTmpt ||
      (enforceTtl && info.ageMs != null && info.ageMs >= maxAgeMs);

    report[domain] = {
      domain,
      envKey,
      cookieLength: cookie.length,
      ...info,
      isExpired,
    };

    if (isExpired && enforceTtl) {
      expiredDomains.push(domain);
    }
  }

  return { report, expiredDomains };
}

/**
 * Yeni yakalanan cookie'leri PrimaryCookies.env dosyasına atomik olarak yazar (.tmp -> rename)
 * ve anında belleğe/process.env'e yükler. Yorum satırlarını, TM_IT_COOKIE ve HUNGARY_COOKIE'yi korur.
 *
 * @param {Record<string, string>} domainCookieMap - { DE: "BID=...", ES: "...", ... } veya { TM_DE_COOKIE: "..." }
 */
export function writeTmCookiesToEnv(domainCookieMap) {
  const normalizedUpdates = {};
  for (const [k, v] of Object.entries(domainCookieMap || {})) {
    if (!v || typeof v !== "string") continue;
    const cleanVal = v.replace(/[\r\n]+/g, " ").replace(/"/g, "");
    const upper = k.toUpperCase().trim();
    const envKey = DOMAIN_TO_ENV_KEY[upper] || upper;
    normalizedUpdates[envKey] = cleanVal;
  }

  const updateKeys = Object.keys(normalizedUpdates);
  if (updateKeys.length === 0) return false;

  let lines = [];
  if (fs.existsSync(PRIMARY_COOKIES_PATH)) {
    lines = fs.readFileSync(PRIMARY_COOKIES_PATH, "utf-8").split("\n");
  } else {
    lines = [
      "# Ticketmaster cookie'leri (Primary). Bu dosya git'e GİTMEZ; iki makinede aynıdır.",
      "# Güncelleme: değeri Chrome DevTools > Network > availability isteği > Request Headers > Cookie'den kopyala.",
      "",
    ];
  }

  const written = new Set();
  const updatedLines = lines.map((line) => {
    const match = line.match(/^([A-Z0-9_]+)=/);
    if (!match) return line;
    const key = match[1];
    if (normalizedUpdates[key] !== undefined) {
      written.add(key);
      return `${key}="${normalizedUpdates[key]}"`;
    }
    return line;
  });

  for (const [key, val] of Object.entries(normalizedUpdates)) {
    if (!written.has(key)) {
      updatedLines.push(`${key}="${val}"`);
    }
  }

  const tmpPath = `${PRIMARY_COOKIES_PATH}.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, updatedLines.join("\n"), "utf-8");
  fs.renameSync(tmpPath, PRIMARY_COOKIES_PATH);

  // Belleği ve process.env'i hemen tazele
  syncTmCookiesFromDisk({ force: true, silent: false });
  return true;
}
