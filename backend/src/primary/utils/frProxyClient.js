import axios from "axios";

/**
 * Ticketmaster FR API istemcisi.
 *
 * Tüm FR API istekleri doğrudan axios ile değil, FR Harvester'ın (fr-harvester.js)
 * tarayıcı proxy'si üzerinden atılır. Harvester; Queue-it oda token'larını toplar,
 * istek hızını sınırlar, global devre kesiciyi ve etkinlik cooldown'larını yönetir.
 */

const PROXY_PORT = Number(process.env.FR_PROXY_PORT) || 3852;
const PROXY_BASE_URL = `http://127.0.0.1:${PROXY_PORT}`;

// Harvester bir isteği token beklerken ~75 sn tutabilir; üstüne hız sırası biner
const CLIENT_TIMEOUT_MS = 150 * 1000;
const HEALTH_SYNC_INTERVAL_MS = 10 * 1000;

/** Harvester'ın ulaşamadığı / engellendiği durumlar (HTTP hatası DEĞİL). */
const INFRA_KINDS = new Set(["queue", "block", "harvester_down", "network", "timeout"]);

// ── İstemci tarafı cooldown yansıması (scheduler & getNextFRQueryToRun için) ──
let globalBlockedUntil = 0;
/** @type {Map<string, number>} eventId (sayısal) → untilMs */
const eventBlockedUntil = new Map();
let lastHealthSyncAt = 0;

function extractEventIdFromUrls(eventUrl, url) {
  for (const candidate of [eventUrl, url]) {
    if (typeof candidate !== "string") continue;
    const m = /\/(?:idmanif|idpack)\/(\d+)/i.exec(candidate);
    if (m) return m[1];
  }
  return null;
}

function recordClientCooldown(r, eventUrl, url) {
  const now = Date.now();
  const retryMs = Number(r?.retryInSec) > 0 ? Number(r.retryInSec) * 1000 : 0;

  if (r?.kind === "ok") {
    globalBlockedUntil = 0;
    const evId = extractEventIdFromUrls(eventUrl, url);
    if (evId) eventBlockedUntil.delete(evId);
    return;
  }

  if (r?.kind === "block" && retryMs > 0) {
    const evId = extractEventIdFromUrls(eventUrl, url);
    if (r.globalCooldown) {
      globalBlockedUntil = Math.max(globalBlockedUntil, now + retryMs);
      // Global bloğu tetikleyen etkinliği global süreden +60s sonrasına kadar da soğumada tut
      // ki bir sonraki half-open probe mutlaka başka bir etkinlikle başlasın
      if (evId) {
        const prev = eventBlockedUntil.get(evId) || 0;
        eventBlockedUntil.set(evId, Math.max(prev, now + retryMs + 60 * 1000));
      }
    } else if (evId) {
      const prev = eventBlockedUntil.get(evId) || 0;
      eventBlockedUntil.set(evId, Math.max(prev, now + retryMs));
    }
  }
}

/**
 * Harvester `/health` ucundan global blok ve etkinlik cooldown listesini senkronlar.
 * En fazla 10 saniyede bir ağ çağrısı yapar; harvester kapalıysa sessizce döner.
 */
export async function syncFrHarvesterState({ force = false } = {}) {
  const now = Date.now();
  if (!force && now - lastHealthSyncAt < HEALTH_SYNC_INTERVAL_MS) return;
  lastHealthSyncAt = now;

  try {
    const res = await axios.get(`${PROXY_BASE_URL}/health`, { timeout: 3000, proxy: false });
    const data = res.data || {};

    if (data.globalBlock?.active && Number(data.globalBlock.retryInSec) > 0) {
      globalBlockedUntil = Date.now() + Number(data.globalBlock.retryInSec) * 1000;
    } else if (data.globalBlock && !data.globalBlock.active && !data.globalBlock.probeInFlight) {
      globalBlockedUntil = 0;
    }

    if (Array.isArray(data.blockedEvents)) {
      const activeIds = new Set();
      for (const b of data.blockedEvents) {
        const m = /^(?:idmanif|idpack):(\d+)$/i.exec(String(b?.key || ""));
        if (m && Number(b?.retryInSec) > 0) {
          activeIds.add(m[1]);
          eventBlockedUntil.set(m[1], Date.now() + Number(b.retryInSec) * 1000);
        }
      }
      // Harvester'da artık bloklu görünmeyen etkinlikleri temizle
      for (const [evId, until] of eventBlockedUntil) {
        if (!activeIds.has(evId) || until <= Date.now()) {
          eventBlockedUntil.delete(evId);
        }
      }
    }
  } catch {
    // Harvester kapalı veya ulaşılamıyorsa mevcut durumu koru
  }
}

/** Global devre kesici aktifse kalan saniyeyi, değilse 0 döner. */
export function getFrGlobalCooldownSec() {
  const remaining = globalBlockedUntil - Date.now();
  return remaining > 0 ? Math.ceil(remaining / 1000) : 0;
}

/** Verilen FR eventId şu an etkinlik cooldown'ında mı? */
export function isFrEventCoolingDown(eventId) {
  if (!eventId) return false;
  const key = String(eventId);
  const until = eventBlockedUntil.get(key);
  if (!until) return false;
  if (Date.now() >= until) {
    eventBlockedUntil.delete(key);
    return false;
  }
  return true;
}

/** Testler için istemci cooldown durumunu sıfırlar. */
export function resetFrClientCooldownState() {
  globalBlockedUntil = 0;
  eventBlockedUntil.clear();
  lastHealthSyncAt = 0;
}

export class FrProxyError extends Error {
  /**
   * @param {string} kind - queue | block | http | network | timeout | harvester_down
   * @param {string} message
   * @param {number|null} status
   * @param {any} data
   * @param {{ globalCooldown?: boolean, retryInSec?: number|null }} [meta]
   */
  constructor(kind, message, status = null, data = null, meta = {}) {
    super(message);
    this.name = "FrProxyError";
    this.kind = kind;
    this.globalCooldown = Boolean(meta.globalCooldown);
    this.retryInSec = meta.retryInSec ?? null;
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
  recordClientCooldown(r, eventUrl, url);

  if (r.kind === "ok") return { status: r.status, data: r.data };
  if (r.kind === "http") {
    throw new FrProxyError("http", r.message || `Request failed with status code ${r.status}`, r.status, r.data);
  }
  const build = KIND_MESSAGES[r.kind] || KIND_MESSAGES.network;
  throw new FrProxyError(r.kind || "network", build(r), r.status ?? null, r.data ?? null, {
    globalCooldown: Boolean(r.globalCooldown),
    retryInSec: r.retryInSec ?? null,
  });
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
