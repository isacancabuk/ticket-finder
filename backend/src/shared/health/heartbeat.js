/**
 * Süreç heartbeat'i — her nodemon süreci (RUN_MODE) kendi durumunu
 * `backend/.health/<mode>.json` dosyasına yazar. Watchdog (API süreci) bu dosyaları okuyup
 * Telegram durum mesajını günceller. Tüm süreçler aynı makinede çalıştığı için DB yerine dosya:
 * Postgres/docker çökse de heartbeat yazılmaya devam eder, watchdog bunu ayrıca raporlar.
 *
 * startHeartbeat() çağrılmamış süreçte (ör. RUN_MODE=all, tek seferlik modlar) recordTick()
 * vb. sessizce hiçbir şey yapmaz.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { humanizeRelativeTimes } from "./healthRules.js";

const BACKEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const HEALTH_DIR = path.join(BACKEND_DIR, ".health");

const WRITE_INTERVAL_MS = 20 * 1000;
const MAX_ERROR_LEN = 300;

let state = null;
let timer = null;

export function heartbeatFile(mode) {
  return path.join(HEALTH_DIR, `${mode}.json`);
}

function writeNow() {
  if (!state) return;
  state.lastBeatAt = Date.now();
  try {
    fs.mkdirSync(HEALTH_DIR, { recursive: true });
    const file = heartbeatFile(state.mode);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, file);
  } catch (err) {
    console.warn(`[heartbeat] ${state.mode} yazılamadı: ${err.message}`);
  }
}

/**
 * @param {string} mode RUN_MODE (ör. "uk", "fr_cookie")
 * @param {{ kind?: "scheduler" | "harvester" }} [opts]
 */
export function startHeartbeat(mode, { kind = "scheduler" } = {}) {
  if (state) return;
  const now = Date.now();
  state = {
    mode,
    kind,
    pid: process.pid,
    startedAt: now,
    lastBeatAt: now,
    tickRunningSince: null,
    lastTickAt: null,
    lastOkAt: null,
    lastErrorAt: null,
    lastError: null,
    consecutiveErrors: 0,
    blockedSince: null,
    blockedReason: null,
    exitedAt: null,
    exitCode: null,
    // Aynı süreçte birden çok site çalışır (ör. NON-UK: PL, SG, Fever…). Bir sitenin bozulması
    // diğerleri başarılıyken süreç seviyesinde görünmez; bu yüzden site bazında da tutulur.
    sites: {},
  };
  writeNow();
  timer = setInterval(writeNow, WRITE_INTERVAL_MS);
  timer.unref();

  process.on("exit", (code) => {
    if (!state) return;
    state.exitedAt = Date.now();
    state.exitCode = code;
    writeNow();
  });
}

export function markTickStart() {
  if (!state) return;
  state.tickRunningSince = Date.now();
}

export function markTickEnd() {
  if (!state) return;
  state.tickRunningSince = null;
}

/**
 * Bir tick'in sonucunu kaydeder.
 *  - "ok": en az bir kontrol başarılı ya da yapılacak iş yok (idle) → sistem sağlıklı
 *  - "error": kontrol(ler) hata verdi
 *  - "blocked": geçici blok / cooldown / cookie bekleme → ne başarı ne hata
 *
 * @param {"ok" | "error" | "blocked"} outcome
 * @param {string} [detail] hata ya da blok açıklaması
 */
export function recordTick(outcome, detail = null) {
  if (!state) return;
  const now = Date.now();
  state.lastTickAt = now;
  if (outcome === "ok") {
    state.lastOkAt = now;
    state.consecutiveErrors = 0;
    state.blockedSince = null;
    state.blockedReason = null;
  } else if (outcome === "error") {
    state.lastErrorAt = now;
    state.lastError = humanizeRelativeTimes(String(detail || "bilinmeyen hata"), now).slice(0, MAX_ERROR_LEN);
    state.consecutiveErrors += 1;
  } else if (outcome === "blocked") {
    if (!state.blockedSince) state.blockedSince = now;
    state.blockedReason = humanizeRelativeTimes(String(detail || "geçici blok"), now).slice(0, MAX_ERROR_LEN);
  }
}

const SITE_LABELS = {
  TICKETONE: "TicketOne",
  FANSALE: "Fansale",
  FEVER: "Fever",
  ANDRE: "Andre Rieu",
  FUNCODE: "Funcode",
  FIFA: "FIFA",
  STDEFRANCE: "Stade de France",
};

/** Sorgunun hangi siteye ait olduğu: { key, label } — ör. TM_SG / "TM SG", FEVER / "Fever", EVENTIM_DE / "Eventim DE" */
export function siteOfQuery(query) {
  const site = query?.site || "TICKETMASTER";
  const domain = query?.domain || "?";
  if (site === "TICKETMASTER") return { key: `TM_${domain}`, label: `TM ${domain}` };
  if (site === "EVENTIM") return { key: `EVENTIM_${domain}`, label: `Eventim ${domain}` };
  return { key: site, label: SITE_LABELS[site] || site };
}

/**
 * Bir sitenin tick sonucunu kaydeder ("blocked" sayaçlara dokunmaz).
 * @param {{ key: string, label: string }} site
 */
export function recordSiteResult(site, outcome, detail = null) {
  if (!state || !site || outcome === "blocked") return;
  const now = Date.now();
  const s = (state.sites[site.key] ||= {
    label: site.label,
    lastOkAt: null,
    lastErrorAt: null,
    lastError: null,
    consecutiveErrors: 0,
    firstErrorAt: null,
  });
  s.label = site.label;
  if (outcome === "ok") {
    s.lastOkAt = now;
    s.consecutiveErrors = 0;
    s.firstErrorAt = null;
  } else {
    s.lastErrorAt = now;
    s.lastError = humanizeRelativeTimes(String(detail || "bilinmeyen hata"), now).slice(0, MAX_ERROR_LEN);
    s.consecutiveErrors += 1;
    s.firstErrorAt ??= now;
  }
}

const NEUTRAL_ERROR_CATEGORIES = new Set(["CONFIG_ERROR"]);
const BLOCK_CATEGORY_RE = /COOLDOWN_SKIP|TEMP_403/;

/**
 * Primary scheduler'ın bir tick'te ürettiği runQuery sonuçlarını tek bir sonuca indirger.
 * @returns {{ outcome: "ok" | "error" | "blocked", detail: string | null }}
 */
export function summarizePrimaryResults(results) {
  const list = (results || []).filter(Boolean);
  if (list.length === 0) return { outcome: "error", detail: "Sorgu sonucu alınamadı (runQuery hata fırlattı)" };

  let firstError = null;
  let firstBlock = null;
  for (const r of list) {
    const cat = r.errorCategory || "";
    if (BLOCK_CATEGORY_RE.test(cat) || r._frGlobalBlock) {
      firstBlock ??= r.errorMessage || cat;
      continue;
    }
    if (r.currentStatus === "ERROR" && !NEUTRAL_ERROR_CATEGORIES.has(cat)) {
      firstError ??= `${cat ? `${cat}: ` : ""}${r.errorMessage || "hata"}`;
      continue;
    }
    return { outcome: "ok", detail: null };
  }
  if (firstError) return { outcome: "error", detail: firstError };
  if (firstBlock) return { outcome: "blocked", detail: firstBlock };
  return { outcome: "ok", detail: null };
}

const NEUTRAL_SECONDARY_RE = /auto-stopped|No URL configured|Unknown site|No config for site/i;

/** Secondary fetcher sonucunu (runSecondaryQuery dönüşü) tek sonuca indirger. */
export function summarizeSecondaryResult(result) {
  if (!result) return { outcome: "error", detail: "Sonuç alınamadı" };
  if (result.success) return { outcome: "ok", detail: null };
  if (NEUTRAL_SECONDARY_RE.test(result.errorMessage || "")) return { outcome: "ok", detail: null };
  return { outcome: "error", detail: result.errorMessage || "hata" };
}
