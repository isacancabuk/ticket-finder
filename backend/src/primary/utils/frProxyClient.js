import axios from "axios";

/**
 * Ticketmaster FR API istemcisi.
 *
 * Tüm FR API istekleri doğrudan axios ile değil, FR Harvester'ın (fr-harvester.js)
 * tarayıcı proxy'si üzerinden atılır. Harvester; Queue-it oda token'larını toplar,
 * istek hızını sınırlar ve blok durumunda bekleme uygular.
 */

const PROXY_PORT = Number(process.env.FR_PROXY_PORT) || 3852;
const PROXY_BASE_URL = `http://127.0.0.1:${PROXY_PORT}`;

// Harvester bir isteği token beklerken ~75 sn tutabilir; üstüne hız sırası biner
const CLIENT_TIMEOUT_MS = 150 * 1000;

/** Harvester'ın ulaşamadığı / engellendiği durumlar (HTTP hatası DEĞİL). */
const INFRA_KINDS = new Set(["queue", "block", "harvester_down", "network", "timeout"]);

export class FrProxyError extends Error {
  /**
   * @param {string} kind - queue | block | http | network | timeout | harvester_down
   * @param {string} message
   * @param {number|null} status
   * @param {any} data
   */
  constructor(kind, message, status = null, data = null) {
    super(message);
    this.name = "FrProxyError";
    this.kind = kind;
    // axios hata şekliyle uyum: mevcut kod err.response?.status / .data okuyor
    this.response = status != null ? { status, data } : undefined;
  }

  /** true → isteği başka yolla tekrar denemenin anlamı yok (kuyruk, blok, harvester kapalı). */
  get isInfra() {
    return INFRA_KINDS.has(this.kind);
  }
}

const KIND_MESSAGES = {
  queue: (r) => `FR_QUEUE: ${r.message || "Etkinlik Queue-it bekleme odasında, token gerekiyor"}`,
  block: (r) =>
    `FR_BLOCK: ${r.message || "Ticketmaster FR geçici blok"}${r.retryInSec ? ` — ${r.retryInSec}s sonra tekrar denenecek` : ""}`,
  timeout: (r) => `FR_TIMEOUT: ${r.message || "Ticketmaster FR yanıt vermedi"}`,
  network: (r) => `FR_HARVESTER: ${r.message || "Harvester isteği tamamlayamadı"}`,
};

/**
 * @param {object} opts
 * @param {"GET"|"POST"} [opts.method]
 * @param {string} opts.url - https://www.ticketmaster.fr/api/... adresi
 * @param {string|null} [opts.body] - Hazır string gövde
 * @param {string|null} [opts.contentType]
 * @param {string|null} [opts.eventUrl] - Etkinlik sayfası; kuyruk token'ı gerekirse harvester burayı ziyaret eder
 * @returns {Promise<{status: number, data: any}>}
 * @throws {FrProxyError}
 */
export async function frRequest({ method = "GET", url, body = null, contentType = null, eventUrl = null }) {
  let res;
  try {
    res = await axios.post(
      `${PROXY_BASE_URL}/fetch`,
      { method, url, body, contentType, eventUrl },
      { timeout: CLIENT_TIMEOUT_MS, maxContentLength: Infinity, maxBodyLength: Infinity, proxy: false },
    );
  } catch (err) {
    if (err.code === "ECONNREFUSED" || err.code === "ECONNRESET") {
      throw new FrProxyError(
        "harvester_down",
        `FR_HARVESTER_DOWN: FR Harvester'a bağlanılamadı (localhost:${PROXY_PORT}). Harvester çalışmıyor olabilir.`,
      );
    }
    if (err.code === "ECONNABORTED" || err.code === "ETIMEDOUT") {
      throw new FrProxyError("timeout", `FR_TIMEOUT: FR Harvester ${CLIENT_TIMEOUT_MS / 1000}s içinde yanıt vermedi.`);
    }
    throw new FrProxyError(
      "network",
      `FR_HARVESTER: ${err.response?.data?.message || err.message}`,
    );
  }

  const r = res.data || {};
  if (r.kind === "ok") return { status: r.status, data: r.data };
  if (r.kind === "http") {
    throw new FrProxyError("http", r.message || `Request failed with status code ${r.status}`, r.status, r.data);
  }
  const build = KIND_MESSAGES[r.kind] || KIND_MESSAGES.network;
  throw new FrProxyError(r.kind || "network", build(r), r.status ?? null, r.data ?? null);
}

/**
 * axios benzeri ince sarmalayıcı. `opts.eventUrl` verilmelidir.
 */
export const frHttp = {
  get(url, opts = {}) {
    return frRequest({ method: "GET", url, eventUrl: opts.eventUrl || null });
  },
  /**
   * @param {string} url
   * @param {object|string} payload - Nesne → JSON; string → olduğu gibi (contentType ile)
   */
  post(url, payload, opts = {}) {
    const isString = typeof payload === "string";
    return frRequest({
      method: "POST",
      url,
      body: isString ? payload : JSON.stringify(payload ?? {}),
      contentType: opts.contentType || (isString ? "application/x-www-form-urlencoded" : "application/json"),
      eventUrl: opts.eventUrl || null,
    });
  },
};

/** FR etkinlik sayfası adresi yoksa idmanif'ten üretir (token toplama için). */
export function frEventPageUrl(eventUrl, idmanif, isPack = false) {
  if (eventUrl) return eventUrl;
  return `https://www.ticketmaster.fr/fr/manifestation/billet/${isPack ? "idpack" : "idmanif"}/${idmanif}`;
}

/**
 * ISM fiyat/koltuk endpoint'i "L'ISM n'est pas activé pour cette manifestation" (400) mı döndü?
 * Bu etkinliklerde koltuk planı yoktur; site "attribauto" (en iyi yer otomatik atanır) modunda
 * kategori bazlı satış yapar.
 */
export function isFrNonIsmError(err) {
  if (!(err instanceof FrProxyError) || err.response?.status !== 400) return false;
  const body = typeof err.response.data === "string" ? err.response.data : JSON.stringify(err.response.data || "");
  return /ISM n.est pas activ/i.test(body);
}

/** Kategori grid'i (sitenin attribauto sayfasında kullandığı endpoint): kategori başına fiyat ve nbPlaces. */
export function frCategoryGridUrl(idmanif, idseanc, partnerId) {
  return `https://www.ticketmaster.fr/api/grille-tarifaire/manifestation/idmanif/${idmanif}/seance/idseance/${idseanc}/idtier/${partnerId}?codLang=FR&codmodco=WEB`;
}

/** Proxy kaynaklı hata mı (kuyruk / blok / harvester kapalı)? */
export function isFrInfraError(err) {
  return err instanceof FrProxyError && err.isInfra;
}
