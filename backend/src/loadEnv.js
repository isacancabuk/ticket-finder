/**
 * Ortam değişkenlerini yükler. Her giriş noktasında İLK import olmalı:
 * cookie okuyan modüller (fetch-uk, fetch-mx, manifest'ler) değeri import anında okur.
 *
 * 1. `.env`                → makineye özel ayarlar (DB, Telegram, admin, pricing…)
 * 2. `PrimaryCookies.env`  → Ticketmaster cookie'leri; iki makinede aynı dosya.
 *    Nokta ile başlamadığı için TeamViewer'da görünür; `.env`'deki aynı key'leri ezer.
 */
import { config } from "dotenv";
import { existsSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

const BACKEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const PRIMARY_COOKIES_PATH = path.join(BACKEND_DIR, "PrimaryCookies.env");

config({ quiet: true });

if (existsSync(PRIMARY_COOKIES_PATH)) {
  config({ path: PRIMARY_COOKIES_PATH, override: true, quiet: true });
} else {
  console.warn(
    `⚠ PrimaryCookies.env bulunamadı (${PRIMARY_COOKIES_PATH}) — TM cookie'leri .env'den okunacak.`,
  );
}
