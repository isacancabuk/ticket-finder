import { readFile } from "fs/promises";
import path from "path";

const MAX_COOKIE_AGE_MS = 5 * 60 * 1000; // 5 dakika

/**
 * Dynamically loads the harvested French Ticketmaster cookies.
 * If fr-cookies.json doesn't exist, is corrupt, or cookies are expired,
 * the process exits immediately.
 *
 * @returns {Promise<{ cookieString: string, userAgent: string, source: "harvested" }>}
 */
export async function getFrHeaders() {
  const defaultUA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36";

  let raw;
  try {
    const filePath = path.resolve("fr-cookies.json");
    raw = await readFile(filePath, "utf-8");
  } catch {
    console.error(`\n${'═'.repeat(70)}`);
    console.error(`[FR] 💀 FATAL: fr-cookies.json bulunamadı. Harvester çalışmıyor olabilir.`);
    console.error(`[FR] 💀 Process sonlandırılıyor...`);
    console.error(`${'═'.repeat(70)}\n`);
    process.exit(1);
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    console.error(`\n${'═'.repeat(70)}`);
    console.error(`[FR] 💀 FATAL: fr-cookies.json parse edilemedi. Dosya bozuk olabilir.`);
    console.error(`[FR] 💀 Process sonlandırılıyor...`);
    console.error(`${'═'.repeat(70)}\n`);
    process.exit(1);
  }

  if (!parsed?.cookieString) {
    console.error(`\n${'═'.repeat(70)}`);
    console.error(`[FR] 💀 FATAL: fr-cookies.json içinde cookieString yok.`);
    console.error(`[FR] 💀 Process sonlandırılıyor...`);
    console.error(`${'═'.repeat(70)}\n`);
    process.exit(1);
  }

  const age = Date.now() - (parsed._harvestedAt || 0);
  if (age > MAX_COOKIE_AGE_MS) {
    const ageMin = Math.round(age / 60000);
    const maxMin = MAX_COOKIE_AGE_MS / 60000;
    console.error(`\n${'═'.repeat(70)}`);
    console.error(`[FR] 💀 FATAL: Cookie'ler ${ageMin} dakikadır refresh edilmedi (max ${maxMin} dk).`);
    console.error(`[FR] 💀 Harvester çalışmıyor olabilir. Process sonlandırılıyor...`);
    console.error(`${'═'.repeat(70)}\n`);
    process.exit(1);
  }

  return {
    cookieString: parsed.cookieString,
    userAgent: parsed.userAgent || defaultUA,
    source: "harvested"
  };
}
