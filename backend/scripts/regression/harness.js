import fs from "fs";
import { syncBuiltinESMExports } from "module";
import axios from "axios";

/* ======================================================================
 * Record / replay harness (backend-scheduler.md §17)
 *
 * record: fetcher'lar gerçek sitelere istek atar; her HTTP yanıtı kaydedilir.
 * replay: HTTP istekleri siteye gitmez, kayıtlı yanıtlar sırayla geri verilir.
 *
 * Her iki modda da cookie / session dosyalarına yazma kapalıdır.
 * Kayıt sırasında engel (401 / 403 / 405 / 429, {"response":"block"}) görülürse
 * süreç 3 koduyla durur — harvester'lar tetiklenmeden önce.
 * ====================================================================== */

const BLOCK_STATUSES = new Set([401, 403, 405, 429]);
const MAX_REPLAY_DELAY_MS = 0;

export const EXIT_BLOCKED = 3;

/** Cookie / session dosyalarına yazmayı kapatır (ESM named import'lar dahil) */
function disableFileWrites() {
  const noop = () => {};
  fs.writeFileSync = noop;
  fs.renameSync = noop;
  fs.appendFileSync = noop;
  fs.promises.writeFile = async () => {};
  syncBuiltinESMExports();
}

/** Replay'de saati kayıttaki başlangıç zamanına kaydırır */
function shiftClock(t0) {
  const RealDate = Date;
  const shift = t0 - RealDate.now();
  class ShiftedDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(RealDate.now() + shift);
      else super(...args);
    }
    static now() {
      return RealDate.now() + shift;
    }
  }
  globalThis.Date = ShiftedDate;
}

/** Replay'de bekleme sürelerini (sayfa arası gecikmeler) kısaltır */
function shortenDelays() {
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...args) => realSetTimeout(fn, ms >= 500 ? MAX_REPLAY_DELAY_MS : ms, ...args);
}

function requestKey(method, url, body) {
  return `${(method || "GET").toUpperCase()} ${url} ${body ?? ""}`;
}

function bodyToString(body) {
  if (body == null) return "";
  if (typeof body === "string") return body;
  if (body instanceof URLSearchParams) return body.toString();
  try {
    return JSON.stringify(body);
  } catch {
    return String(body);
  }
}

function looksBlocked(status, text, url = "") {
  if (BLOCK_STATUSES.has(status)) return true;
  // StubHub (stubhub.ie) eskimiş cookie / imzada 500 "Internal Error" döndürüyor (3.2)
  if (status === 500 && url.includes("stubhub.ie/bfx/")) return true;
  return typeof text === "string" && text.length < 200 && /"response"\s*:\s*"block"/.test(text);
}

function stopBlocked(url, status) {
  const host = (() => {
    try {
      return new URL(url).host;
    } catch {
      return url;
    }
  })();
  console.error(`\n⛔ ENGEL: ${host} → HTTP ${status}. Cookie'ler güncel olmayabilir; kayıt durduruldu.`);
  process.exit(EXIT_BLOCKED);
}

/**
 * Harness'i kurar. Hedef modüller bu çağrıdan SONRA (dinamik import ile) yüklenmelidir.
 * @param {"record"|"replay"} mode
 * @param {{t0?: number, requests?: Array}} fixture - replay için kayıt
 * @param {{minGapMs?: number}} options - kayıtta istekler arası en kısa süre
 * @returns {{requests: Array, t0: number}} - record modunda doldurulan kayıt
 */
export function setupHarness(mode, fixture = {}, { minGapMs = 0 } = {}) {
  disableFileWrites();

  // Kayıtta aynı siteye iki istek arasında en az minGapMs beklenir (ör. Ticketmaster UK: 30 sn)
  let lastRequestAt = 0;
  const waitGap = async () => {
    if (mode !== "record" || !minGapMs) return;
    const wait = lastRequestAt + minGapMs - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastRequestAt = Date.now();
  };

  const recorded = { t0: Date.now(), requests: [] };
  const queues = new Map();

  if (mode === "replay") {
    shiftClock(fixture.t0);
    shortenDelays();
    for (const r of fixture.requests || []) {
      const k = requestKey(r.method, r.url, r.body);
      if (!queues.has(k)) queues.set(k, []);
      queues.get(k).push(r);
    }
  }

  const takeRecorded = (method, url, body) => {
    const q = queues.get(requestKey(method, url, body));
    if (!q || q.length === 0) throw new Error(`REPLAY: kayıtsız istek → ${method} ${url}`);
    return q.shift();
  };

  // ── fetch ────────────────────────────────────────────────────────────
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    const method = (init.method || (typeof input === "object" && input.method) || "GET").toUpperCase();
    const body = bodyToString(init.body);

    if (mode === "replay") {
      const r = takeRecorded(method, url, body);
      if (r.networkError) throw new TypeError(r.networkError);
      return new Response(r.status === 204 || r.status === 304 ? null : r.text, {
        status: r.status,
        headers: r.headers,
      });
    }

    let res;
    await waitGap();
    try {
      res = await realFetch(input, init);
    } catch (err) {
      recorded.requests.push({ via: "fetch", method, url, body, networkError: err.message });
      throw err;
    }
    const text = await res.text();
    if (looksBlocked(res.status, text, url)) stopBlocked(url, res.status);
    const headers = {};
    const ct = res.headers.get("content-type");
    if (ct) headers["content-type"] = ct;
    recorded.requests.push({ via: "fetch", method, url, body, status: res.status, headers, text });
    return new Response(res.status === 204 || res.status === 304 ? null : text, { status: res.status, headers });
  };

  // ── axios ────────────────────────────────────────────────────────────
  const realAdapter = axios.getAdapter(axios.defaults.adapter);
  axios.defaults.adapter = async (config) => {
    const url = axios.getUri(config);
    const method = (config.method || "get").toUpperCase();
    const body = bodyToString(config.data);

    let status, headers, text;
    if (mode === "replay") {
      const r = takeRecorded(method, url, body);
      if (r.networkError) throw new axios.AxiosError(r.networkError, r.networkCode || "ECONNABORTED", config);
      ({ status, headers, text } = r);
    } else {
      let res;
      await waitGap();
      try {
        res = await realAdapter({ ...config, responseType: "text", transformResponse: [(d) => d], validateStatus: () => true });
      } catch (err) {
        recorded.requests.push({ via: "axios", method, url, body, networkError: err.message, networkCode: err.code });
        throw err;
      }
      status = res.status;
      text = typeof res.data === "string" ? res.data : bodyToString(res.data);
      if (looksBlocked(status, text, url)) stopBlocked(url, status);
      headers = {};
      const ct = res.headers?.["content-type"];
      if (ct) headers["content-type"] = ct;
      recorded.requests.push({ via: "axios", method, url, body, status, headers, text });
    }

    // axios'un normal dönüşümleri (JSON parse, validateStatus) kayıttan sonra uygulanır
    let data = text;
    const transforms = [].concat(config.transformResponse || []);
    for (const t of transforms) data = t.call(config, data, headers, status);
    const response = { data, status, statusText: String(status), headers, config, request: {} };
    const validate = config.validateStatus || ((s) => s >= 200 && s < 300);
    if (!validate(status)) {
      const code = status >= 500 ? "ERR_BAD_RESPONSE" : "ERR_BAD_REQUEST";
      throw new axios.AxiosError(`Request failed with status code ${status}`, code, config, {}, response);
    }
    return response;
  };

  return recorded;
}

/** Karşılaştırma için süreye bağlı alanları atar, anahtarları sıralar */
export function normalizeOutput(value) {
  const DROP = new Set(["latencyMs", "elapsedMs", "durationMs"]);
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out = {};
      for (const k of Object.keys(v).sort()) if (!DROP.has(k)) out[k] = walk(v[k]);
      return out;
    }
    return v;
  };
  return walk(value);
}
