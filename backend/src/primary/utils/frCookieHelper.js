import { readFile } from "fs/promises";
import path from "path";

const MAX_COOKIE_AGE_MS = 5 * 60 * 1000; // 5 dakika
const DEFAULT_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36";

/**
 * Reads fr-cookies.json and validates it.
 * @returns {Promise<{ ok: true, headers: object } | { ok: false, reason: string }>}
 */
async function loadFrCookies() {
  let raw;
  try {
    raw = await readFile(path.resolve("fr-cookies.json"), "utf-8");
  } catch {
    return { ok: false, reason: "fr-cookies.json bulunamadı. Harvester çalışmıyor olabilir." };
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "fr-cookies.json parse edilemedi. Dosya bozuk olabilir." };
  }

  if (!parsed?.cookieString) {
    return { ok: false, reason: "fr-cookies.json içinde cookieString yok." };
  }

  const age = Date.now() - (parsed._harvestedAt || 0);
  if (age > MAX_COOKIE_AGE_MS) {
    const ageMin = Math.round(age / 60000);
    const maxMin = MAX_COOKIE_AGE_MS / 60000;
    return {
      ok: false,
      reason: `Cookie'ler ${ageMin} dakikadır refresh edilmedi (max ${maxMin} dk). Harvester çalışmıyor olabilir.`,
    };
  }

  return {
    ok: true,
    headers: {
      cookieString: parsed.cookieString,
      userAgent: parsed.userAgent || DEFAULT_UA,
      source: "harvested",
    },
  };
}

/**
 * Dynamically loads the harvested French Ticketmaster cookies.
 * If fr-cookies.json doesn't exist, is corrupt, or cookies are expired,
 * the process exits immediately (fail-fast for the FR scheduler).
 *
 * @returns {Promise<{ cookieString: string, userAgent: string, source: "harvested" }>}
 */
export async function getFrHeaders() {
  const result = await loadFrCookies();
  if (!result.ok) {
    console.error(`\n${'═'.repeat(70)}`);
    console.error(`[FR] 💀 FATAL: ${result.reason}`);
    console.error(`[FR] 💀 Process sonlandırılıyor...`);
    console.error(`${'═'.repeat(70)}\n`);
    process.exit(1);
  }
  return result.headers;
}

/**
 * Non-fatal variant for HTTP request handlers: an API request must never
 * take the whole server down. Throws an error with `code = "FR_COOKIES_UNAVAILABLE"`.
 *
 * @returns {Promise<{ cookieString: string, userAgent: string, source: "harvested" }>}
 */
export async function getFrHeadersOrThrow() {
  const result = await loadFrCookies();
  if (!result.ok) {
    const err = new Error(`Ticketmaster FR çerezleri kullanılamıyor: ${result.reason}`);
    err.code = "FR_COOKIES_UNAVAILABLE";
    throw err;
  }
  return result.headers;
}
