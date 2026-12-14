/**
 * TixStock oturum token'ı: backend/ListingTokens.env (docs/event-prep/backend.md §Token).
 *
 * Dosya her istekte okunur (mtime değişmediyse önbellekten): token değişince backend'i
 * yeniden başlatmak gerekmez. Dosya yoksa process.env'e düşer. Değer asla loglanmaz.
 */
import { parse } from "dotenv";
import { readFileSync, statSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

const BACKEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const LISTING_TOKENS_PATH = path.join(BACKEND_DIR, "ListingTokens.env");

let cache = { mtimeMs: -1, values: {} };

function readTokensFile() {
  try {
    const { mtimeMs } = statSync(LISTING_TOKENS_PATH);
    if (mtimeMs !== cache.mtimeMs) {
      cache = { mtimeMs, values: parse(readFileSync(LISTING_TOKENS_PATH, "utf8")) };
    }
    return cache.values;
  } catch {
    return {};
  }
}

/** @returns {string} TixStock oturum token'ı; yoksa boş string */
export function getTixstockSessionToken() {
  const fromFile = readTokensFile().TIXSTOCK_SESSION_TOKEN?.trim();
  return fromFile || process.env.TIXSTOCK_SESSION_TOKEN?.trim() || "";
}
