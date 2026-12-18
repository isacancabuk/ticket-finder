/**
 * TixStock satıcı paneli API'si (internal-api.tixstock.com) için ortak istek fonksiyonu.
 * Panelin kullandığı uç noktalar, oturum token'ıyla (tokenStore). Telegram bildirimi yok.
 */
import { getTixstockSessionToken } from "./tokenStore.js";

const BASE_URL = "https://internal-api.tixstock.com";
const TIMEOUT_MS = 20_000;

/** Kullanıcıya gösterilebilir hata: status = HTTP kodu, code = makine kodu */
export class TixstockError extends Error {
  constructor(message, { status = 502, code = "TIXSTOCK_ERROR" } = {}) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * @param {"GET"|"POST"} method
 * @param {string} apiPath  örn. "events/details"
 * @param {{ query?: string, body?: object, token?: string }} [opts]  query: hazır query string (event_id[]=… gibi);
 *   token: dosyadaki yerine bu token'la dene (harvester'ın aday token doğrulaması)
 * @returns {Promise<any>} JSON cevap
 */
export async function tixstockRequest(method, apiPath, { query = "", body, token: tokenOverride } = {}) {
  const token = tokenOverride || getTixstockSessionToken();
  if (!token) {
    throw new TixstockError("TixStock token'ı tanımlı değil (backend/ListingTokens.env)", {
      status: 503,
      code: "TIXSTOCK_TOKEN_MISSING",
    });
  }

  const url = `${BASE_URL}/${apiPath}${query ? `?${query}` : ""}`;
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: {
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
        Authorization: `Bearer ${token}`,
        Origin: "https://my.tixstock.com",
        Referer: "https://my.tixstock.com/",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    console.error(`[event-prep] TixStock ${apiPath} ağ hatası:`, err.message);
    throw new TixstockError("TixStock'a ulaşılamadı", { status: 502, code: "TIXSTOCK_UNREACHABLE" });
  }

  if (res.status === 401) {
    console.warn(`[event-prep] TixStock ${apiPath}: oturum token'ı geçersiz (401)`);
    throw new TixstockError(
      "TixStock oturumu geçersiz: backend/ListingTokens.env içindeki token'ı yenileyin",
      { status: 503, code: "TIXSTOCK_TOKEN_INVALID" },
    );
  }

  const json = await res.json().catch(() => null);
  // TixStock bazı hataları HTTP 200 + dolu "errors" ile döndürüyor (ör. per_page > 50 → boş liste)
  if (!res.ok || !json || json.errors?.length) {
    console.error(`[event-prep] TixStock ${apiPath} → ${res.status}`, JSON.stringify(json?.errors ?? "").slice(0, 200));
    throw new TixstockError(`TixStock isteği başarısız (${res.status})`, { status: 502 });
  }
  return json;
}
