import { connect } from "puppeteer-real-browser";
import express from "express";
import fs from "fs";
import path from "path";
import { createQueueProxyGuard, evaluateSessionRefreshNeed, planGlobalBlockSessionRefresh } from "../utils/queueProxyGuard.js";
import { decodeTmptInfo } from "../utils/tmCookieStore.js";

// ══════════════════════════════════════════════════════════════════════
// Queue-it korumalı Ticketmaster siteleri için ortak harvester çekirdeği
// (Browser Proxy + Queue-it Token Collector). FR ve IT bunu kullanır:
//   fr-harvester.js   → www.ticketmaster.fr  / queues.ticketmaster.fr
//   tmit-harvester.js → www.ticketmaster.it  / wait.ticketmaster.it
//
// Neden böyle:
//   • Etkinlikler Queue-it "bekleme odalarına" bağlıdır ve token'lar odaya özeldir
//     (cookie: QueueITAccepted-…_<oda>). Token'sız API çağrısı sıra sayfasına (FR) ya da
//     erişim reddi sayfasına (IT) yönlenir. Token, sıra sayfasından geçilince alınır
//     (oda boşsa kendiliğinden, doluysa sıraya girme butonu + bekleme ile).
//   • Çok hızlı istekte blok yanıtı gelir; tarayıcı içinden atılan istekler buna
//     belirgin şekilde daha dayanıklıdır.
//
// Bu yüzden:
//   1. Proxy sekmesi  — site JS'i olmayan sade bir same-origin sayfada durur;
//      tüm API istekleri bu sekmenin içinden fetch() ile atılır.
//   2. Token sekmeleri — bir istek sıraya/erişim reddine yönlenirse o etkinliğin sayfası
//      geçici bir sekmede açılır, token alınınca sekme kapanır.
//   3. Tek hız sınırlayıcı + blok sonrası artan bekleme (cooldown).
// ══════════════════════════════════════════════════════════════════════

/**
 * @param {object} cfg
 * @param {string} cfg.title - Başlık satırı (ör. "TICKETMASTER FR Harvester")
 * @param {string} cfg.tag - Log etiketi (ör. "FR-HARVESTER")
 * @param {number} cfg.port - Proxy portu
 * @param {string} cfg.sessionDir - Chrome profil klasörü adı
 * @param {string} cfg.wwwHost - Ana site (ör. "www.ticketmaster.fr")
 * @param {string} cfg.queueHost - Sıra sitesi (ör. "queues.ticketmaster.fr")
 * @param {string} cfg.apiPath - İzin verilen API yolu öneki (ör. "/api/")
 * @param {number} [cfg.minGapMs] - İstekler arası taban süre
 * @param {RegExp} cfg.joinRegex - Sıraya girme butonunun metni
 * @param {(eventUrl: string) => string|null} cfg.eventKeyFromUrl - Etkinlik anahtarı
 * @param {(location: string) => boolean} [cfg.isAccessRedirect] - Sıra sitesi dışındaki bu
 *        yönlendirme de "token gerekiyor" anlamına mı geliyor (IT: /Account/AccessDenied)
 * @param {(page: object, job: object) => Promise<string|null>} [cfg.findQueueEntry] - Etkinlik
 *        sayfası sıraya kendiliğinden yönlenmiyorsa sıra sayfasının adresini bulur (IT)
 * @param {string|null} [cfg.windowPosEnv] - Pencere konumu için ortam değişkeni adı
 * @param {boolean} [cfg.showWindowOnQueue] - Sıra ekranı açılınca pencere öne gelsin mi
 */
export function startQueueProxyHarvester(cfg) {
const PROXY_PORT = cfg.port;
const ISOLATED_SESSION_DIR = path.resolve(cfg.sessionDir);

const WWW_HOST = cfg.wwwHost;
const QUEUE_HOST = cfg.queueHost;
const ORIGIN = `https://${WWW_HOST}`;
const API_PREFIX = `${ORIGIN}${cfg.apiPath}`;
const PROXY_HOME_URL = `${ORIGIN}/robots.txt`; // site JS'i yok → sekme kendi kendine navigate olmaz
const WARM_URL = `${ORIGIN}${cfg.warmPath || "/"}`;
const WARM_EVENT_URLS = Array.isArray(cfg.warmEventUrls) ? cfg.warmEventUrls : [];
const TMPT_MAX_AGE_MIN = Number(cfg.tmptMaxAgeMin) || 300; // 5 saat (tmpt v2 ömrü ~6 saat)
const SESSION_RESET_MIN_INTERVAL_MS = 15 * 60 * 1000; // yaşlı çerez sıfırlama en fazla 15 dk'da bir
const MISSING_TMPT_RESET_MIN_INTERVAL_MS = 3 * 60 * 1000; // tmpt tamamen yoksa 3 dk'da bir yeniden dene
const WINDOW_POS_ENV = cfg.windowPosEnv === undefined ? "CHROME_WINDOW_POS" : cfg.windowPosEnv;

const MIN_GAP_MS = cfg.minGapMs || 8000; // istekler arası taban süre (AIMD ile dinamik uyarlanır)
const GAP_JITTER_MS = cfg.gapJitterMs ?? 2000;
const MAX_GAP_MS = cfg.maxGapMs || 25000;
const FETCH_TIMEOUT_MS = 30 * 1000;

const BLOCK_COOLDOWN_BASE_MS = cfg.blockCooldownBaseMs || 30 * 1000; // 30s → 60s → 120s → … → max 5 dk
const BLOCK_COOLDOWN_MAX_MS = cfg.blockCooldownMaxMs || 5 * 60 * 1000;
const GLOBAL_COOLDOWN_BASE_MS = cfg.globalCooldownBaseMs || 3 * 60 * 1000; // 3 dk → 6 dk → 12 dk → max 15 dk
const GLOBAL_COOLDOWN_MAX_MS = cfg.globalCooldownMaxMs || 15 * 60 * 1000;
// Varsayılan: blokta aynı isteği art arda tekrar vurmak yerine soğumaya bırak.
// İsteyen harvester cfg.blockRetryDelaysMs ile özel dizi verebilir.
const BLOCK_RETRY_DELAYS_MS = Array.isArray(cfg.blockRetryDelaysMs) ? cfg.blockRetryDelaysMs : [];

const TOKEN_WAIT_IN_REQUEST_MS = 75 * 1000; // bir istek token için en fazla bu kadar bekler
const TOKEN_JOB_MAX_MS = 15 * 60 * 1000; // gerçek sırada arka planda en fazla bekleme
const TOKEN_MAX_PARALLEL_TABS = 3;
const TOKEN_FAIL_BACKOFF_MS = 60 * 1000; // başarısız token denemesinden sonra aynı oda için bekleme

const WARM_INTERVAL_MS = 20 * 60 * 1000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ts = () => new Date().toLocaleTimeString();
const log = (...a) => console.log(`[${ts()}] [${cfg.tag}]`, ...a);
const warn = (...a) => console.warn(`[${ts()}] [${cfg.tag}]`, ...a);

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function clearCrashState(sessionDir) {
  try {
    const prefPath = path.join(sessionDir, "Default", "Preferences");
    if (fs.existsSync(prefPath)) {
      const data = JSON.parse(fs.readFileSync(prefPath, "utf-8"));
      if (data.profile) {
        data.profile.exit_type = "Normal";
        data.profile.exited_cleanly = true;
      }
      fs.writeFileSync(prefPath, JSON.stringify(data));
    }
  } catch {}
}

// ── Paylaşılan durum (tarayıcı yeniden açılsa da Express aynı nesneyi kullanır) ──
const state = {
  browser: null,
  proxyPage: null,
  ready: false,
  startedAt: Date.now(),
  browserStartedAt: null,
  redirects: new Map(), // url → Location (proxy sekmesindeki 3xx yanıtları)
  tokenJobs: new Map(), // key → job
  lastEventUrl: null,
  recentEventUrls: [], // son görülen WWW_HOST etkinlik URL'leri (ısınma için)
  lastWarm: null,
  stats: { total: 0, ok: 0, queue: 0, block: 0, http: 0, network: 0, tokenJobsOk: 0, tokenJobsFailed: 0 },
};

function rememberEventUrl(eventUrl, { prioritize = false } = {}) {
  if (typeof eventUrl !== "string" || hostOf(eventUrl) !== WWW_HOST) return;
  const idx = state.recentEventUrls.indexOf(eventUrl);
  if (idx !== -1) {
    if (!prioritize || idx === 0) return;
    state.recentEventUrls.splice(idx, 1);
    state.recentEventUrls.unshift(eventUrl);
    return;
  }
  if (prioritize) {
    state.recentEventUrls.unshift(eventUrl);
  } else {
    state.recentEventUrls.push(eventUrl);
  }
  if (state.recentEventUrls.length > 10) {
    state.recentEventUrls.length = 10;
  }
}

function warmCandidateUrls() {
  const seen = new Set();
  const out = [];
  for (const u of [...state.recentEventUrls, ...WARM_EVENT_URLS]) {
    if (typeof u === "string" && hostOf(u) === WWW_HOST && !seen.has(u)) {
      seen.add(u);
      out.push(u);
      if (out.length >= 3) break;
    }
  }
  return out.length > 0 ? out : [WARM_URL];
}

// ── Global devre kesici + etkinlik cooldown + AIMD hız uyarlayıcı ────────
const guard = createQueueProxyGuard({
  baseGapMs: MIN_GAP_MS,
  maxGapMs: MAX_GAP_MS,
  eventCooldownBaseMs: BLOCK_COOLDOWN_BASE_MS,
  eventCooldownMaxMs: BLOCK_COOLDOWN_MAX_MS,
  globalCooldownBaseMs: GLOBAL_COOLDOWN_BASE_MS,
  globalCooldownMaxMs: GLOBAL_COOLDOWN_MAX_MS,
});

// ── Hız sınırlayıcı: tüm tarayıcı-içi istekler tek sıradan geçer ─────────
let chain = Promise.resolve();
let lastRequestAt = 0;

function limited(fn) {
  const run = chain.then(async () => {
    const gap = guard.getCurrentGapMs();
    const wait = lastRequestAt + gap + Math.random() * GAP_JITTER_MS - Date.now();
    if (wait > 0) await sleep(wait);
    try {
      return await fn();
    } finally {
      lastRequestAt = Date.now();
    }
  });
  chain = run.catch(() => {});
  return run;
}

function eventKey(req) {
  try {
    const key = req.eventUrl ? cfg.eventKeyFromUrl(req.eventUrl) : null;
    if (key) return key;
  } catch {}
  return "genel";
}

// ── Proxy sekmesi ────────────────────────────────────────────────────
async function ensureProxyPage() {
  const page = state.proxyPage;
  if (!page || page.isClosed()) throw new Error("Proxy sekmesi kapalı");
  let onOrigin = false;
  try {
    onOrigin = new URL(page.url()).origin === ORIGIN;
  } catch {}
  if (!onOrigin) {
    await page.goto(PROXY_HOME_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
    if (hostOf(page.url()) !== WWW_HOST) {
      throw new Error(`Proxy sekmesi ${WWW_HOST} üzerinde değil (${hostOf(page.url()) || "?"})`);
    }
  }
  return page;
}

/**
 * Proxy sekmesinin içinden tek bir API isteği atar (hız sınırı ve cooldown HARİÇ).
 * @returns {Promise<{kind: string, status?: number, data?: any, message?: string, room?: string, retryInSec?: number}>}
 */
async function rawFetch(req, attempt = 1) {
  let page;
  try {
    page = await ensureProxyPage();
  } catch (e) {
    return { kind: "network", message: e.message };
  }

  let r;
  try {
    r = await page.evaluate(
      async ({ url, method, body, contentType, referrer, timeoutMs }) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const headers = { Accept: "application/json, text/plain, */*" };
          if (contentType) headers["Content-Type"] = contentType;
          const res = await fetch(url, {
            method,
            headers,
            body: body ?? undefined,
            credentials: "include",
            redirect: "manual",
            cache: "no-store",
            // Referer olarak etkinlik sayfası (sitenin kendi isteklerindeki gibi), robots.txt değil
            ...(referrer ? { referrer } : {}),
            signal: controller.signal,
          });
          if (res.type === "opaqueredirect") return { redirect: true };
          const text = await res.text();
          return {
            status: res.status,
            text,
            blockHeader: res.headers.has("tm-bl"),
            contentType: res.headers.get("content-type") || "",
          };
        } catch (e) {
          return { error: e.name === "AbortError" ? "timeout" : e.message || String(e) };
        } finally {
          clearTimeout(timer);
        }
      },
      {
        url: req.url,
        method: req.method,
        body: req.body ?? null,
        contentType: req.contentType || null,
        referrer: req.eventUrl || null,
        timeoutMs: FETCH_TIMEOUT_MS,
      },
    );
  } catch (e) {
    // Sekme navigate olduysa / context yok olduysa: ana sayfaya dön, bir kez daha dene
    if (attempt === 1) {
      warn(`Proxy sekmesi isteği tamamlayamadı (${e.message.slice(0, 80)}) — yeniden deneniyor`);
      try {
        await page.goto(PROXY_HOME_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
      } catch {}
      return rawFetch(req, 2);
    }
    return { kind: "network", message: `Proxy sekmesi hatası: ${e.message}` };
  }

  if (r.redirect) {
    const location = state.redirects.get(req.url) || null;
    state.redirects.delete(req.url);
    const locHost = location ? hostOf(location) : null;
    const accessRedirect = Boolean(location && cfg.isAccessRedirect?.(location));
    if (location && locHost !== QUEUE_HOST && !accessRedirect) {
      return { kind: "http", status: 302, message: `Beklenmeyen yönlendirme: ${locHost}` };
    }
    if (accessRedirect) {
      return { kind: "queue", status: 302, room: null, message: "Etkinlik bir bekleme odasının arkasında, token gerekiyor" };
    }
    let room = null;
    try {
      room = location ? new URL(location).searchParams.get("e") : null;
    } catch {}
    return { kind: "queue", status: 302, room, message: `Queue-it bekleme odası${room ? ` (${room})` : ""} token'ı gerekiyor` };
  }

  if (r.error) {
    return r.error === "timeout"
      ? { kind: "timeout", message: `İstek ${FETCH_TIMEOUT_MS / 1000}s içinde yanıtlanmadı` }
      : { kind: "network", message: r.error };
  }

  let data = r.text;
  const trimmed = (r.text || "").trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      data = JSON.parse(trimmed);
    } catch {}
  }

  if (r.status === 403 || r.status === 429) {
    // Bekleme süresi (cooldown) burada değil, tur içi yeniden denemeler bittikten sonra
    // handleFetch tarafından başlatılır (finalizeBlock).
    const what = r.blockHeader || data?.response === "block" ? '{"response":"block"}' : `HTTP ${r.status}`;
    return { kind: "block", fresh: true, status: r.status, what, message: `Geçici blok (${what})` };
  }

  if (r.status >= 200 && r.status < 300) {
    return { kind: "ok", status: r.status, data };
  }
  return { kind: "http", status: r.status, data, message: `Request failed with status code ${r.status}` };
}

// ── Queue-it token toplama ────────────────────────────────────────────
function tokenKey(req, room) {
  if (room) return `room:${room}`;
  try {
    const key = cfg.eventKeyFromUrl(req.eventUrl);
    if (key) return key;
  } catch {}
  return `url:${req.eventUrl}`;
}

async function clickJoinQueue(page) {
  try {
    const handle = await page.evaluateHandle((joinSource, joinFlags) => {
      const joinRegex = new RegExp(joinSource, joinFlags);
      const els = [...document.querySelectorAll("button, a, input[type='submit']")];
      return (
        els.find((el) => {
          const text = (el.textContent || el.value || "").trim();
          // Sadece sıraya girme butonu ("Rejoindre la file d'attente"); sayfadaki diğer linklere dokunma
          return el.offsetParent !== null && text.length <= 60 && joinRegex.test(text);
        }) || null
      );
    }, cfg.joinRegex.source, cfg.joinRegex.flags);
    const el = handle.asElement();
    if (!el) {
      await handle.dispose();
      return null;
    }
    const label = await page.evaluate((e) => (e.textContent || e.value || "").trim().slice(0, 60), el);
    await el.click();
    await el.dispose();
    return label;
  } catch {
    return null;
  }
}

async function showWindow(page) {
  try {
    const session = await page.target().createCDPSession();
    const { windowId } = await session.send("Browser.getWindowForTarget");
    await session.send("Browser.setWindowBounds", { windowId, bounds: { left: 120, top: 120, windowState: "normal" } });
    await session.detach();
  } catch {}
}

async function humanMoves(page) {
  try {
    const vp = page.viewport() || { width: 1280, height: 800 };
    for (let i = 0; i < 3; i++) {
      const x = 100 + Math.floor(Math.random() * Math.max(1, vp.width - 200));
      const y = 100 + Math.floor(Math.random() * Math.max(1, vp.height - 200));
      await page.mouse.move(x, y, { steps: 6 + Math.floor(Math.random() * 8) });
      await sleep(200 + Math.random() * 400);
    }
  } catch {}
}

async function runTokenJob(job) {
  let page;
  try {
    page = await state.browser.newPage();
    log(`🎫 Token alınıyor [${job.key}] → ${job.eventUrl}`);
    await page.goto(job.eventUrl, { waitUntil: "domcontentloaded", timeout: 60000 }).catch((e) => {
      warn(`Token sayfası yüklenemedi [${job.key}]: ${e.message.slice(0, 100)}`);
    });

    const deadline = Date.now() + TOKEN_JOB_MAX_MS;
    let wwwSince = 0;
    let lastClick = 0;
    let lastProbe = 0;
    let lastWaitLog = 0;
    let moved = false;
    let lastEntryTry = 0;

    while (Date.now() < deadline) {
      if (page.isClosed()) throw new Error("token sekmesi kapandı");
      const host = hostOf(page.url());

      if (host === QUEUE_HOST) {
        wwwSince = 0;
        if (job.phase !== "queue") {
          job.phase = "queue";
          log(`🚧 [${job.key}] Sıra ekranı açıldı (${QUEUE_HOST})`);
          if (cfg.showWindowOnQueue) await showWindow(page);
        }
        if (Date.now() - lastClick > 15000) {
          const label = await clickJoinQueue(page);
          if (label) {
            lastClick = Date.now();
            log(`🖱️ [${job.key}] "${label}" butonuna tıklandı`);
          }
        }
        if (Date.now() - lastWaitLog > 60000) {
          lastWaitLog = Date.now();
          log(`⏳ [${job.key}] Sırada bekleniyor… (takılırsa Chrome penceresinden elle müdahale edebilirsiniz)`);
        }
      } else if (host === WWW_HOST) {
        if (!wwwSince) wwwSince = Date.now();
        if (!moved) {
          moved = true;
          await humanMoves(page);
        }
        // Sayfa bir süre www'de kaldıysa asıl isteği tekrar dene: yönlenmiyorsa token var demektir
        if (Date.now() - wwwSince >= 4000 && Date.now() - lastProbe >= 8000 && !guard.isGlobalBlocked()) {
          lastProbe = Date.now();
          const r = await limited(() => rawFetch(job.probeReq));
          if (r.kind === "ok") {
            guard.recordSuccess(eventKey(job.probeReq));
          }
          if (r.kind !== "queue") {
            log(`✅ [${job.key}] Token alındı (${Math.round((Date.now() - job.startedAt) / 1000)}s)`);
            state.stats.tokenJobsOk++;
            return true;
          }
          // Etkinlik sayfası sıraya kendiliğinden yönlenmiyorsa (IT: sanatçı sayfasına düşer)
          // sıra sayfasının adresini sayfadan bul ve oraya git
          if (cfg.findQueueEntry && Date.now() - lastEntryTry > 45000) {
            lastEntryTry = Date.now();
            const entryUrl = await cfg.findQueueEntry(page, job).catch(() => null);
            if (entryUrl && hostOf(entryUrl) === QUEUE_HOST) {
              log(`🚪 [${job.key}] Sıra sayfasına gidiliyor: ${entryUrl}`);
              await page.goto(entryUrl, { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => {});
              wwwSince = 0;
            } else {
              log(`ℹ️ [${job.key}] Bu etkinlik için sıra sayfası bağlantısı bulunamadı (sayfa: ${page.url().slice(0, 90)})`);
            }
          }
        }
      } else {
        wwwSince = 0;
      }
      await sleep(1500);
    }
    warn(`⌛ [${job.key}] Token ${TOKEN_JOB_MAX_MS / 60000} dk içinde alınamadı`);
    state.stats.tokenJobsFailed++;
    return false;
  } catch (e) {
    warn(`❌ [${job.key}] Token işi hata verdi: ${e.message}`);
    state.stats.tokenJobsFailed++;
    return false;
  } finally {
    try {
      if (page && !page.isClosed()) await page.close();
    } catch {}
  }
}

/** Aynı oda/etkinlik için tek bir token işi çalıştırır; çalışan varsa ona bağlanır. */
function ensureToken(req, room) {
  const key = tokenKey(req, room);
  const existing = state.tokenJobs.get(key);
  if (existing) {
    if (!existing.finishedAt) return existing.promise;
    // Yakın zamanda başarısız olduysa aynı odayı hemen tekrar deneme
    if (!existing.ok && Date.now() - existing.finishedAt < TOKEN_FAIL_BACKOFF_MS) return Promise.resolve(false);
  }
  const running = [...state.tokenJobs.values()].filter((j) => !j.finishedAt).length;
  if (running >= TOKEN_MAX_PARALLEL_TABS) return Promise.resolve(false);

  const job = { key, eventUrl: req.eventUrl, probeReq: req, startedAt: Date.now(), finishedAt: null, ok: false, phase: "loading" };
  job.promise = runTokenJob(job).then((ok) => {
    job.ok = ok;
    job.finishedAt = Date.now();
    job.phase = ok ? "done" : "failed";
    return ok;
  });
  state.tokenJobs.set(key, job);
  return job.promise;
}

// ── İstek işleme (global devre kesici + hız sınırı + kuyruk toparlama) ──
async function handleFetch(req) {
  state.stats.total++;
  if (req.eventUrl) {
    state.lastEventUrl = req.eventUrl;
    rememberEventUrl(req.eventUrl);
  }

  const key = eventKey(req);
  const pathOnly = req.url.slice(ORIGIN.length).split("?")[0];

  // Global devre kesici veya etkinlik cooldown aktifse hız sırasına hiç girme
  const acq = guard.acquire(key);
  if (acq.blocked) {
    state.stats.block = (state.stats.block || 0) + 1;
    return acq.result;
  }

  const isProbe = Boolean(acq.isProbe);
  if (isProbe) {
    log(`🩺 Global blok toparlanma testi (probe) gönderiliyor: ${pathOnly} [${key}]`);
  }

  let r;
  let guardFinalized = false;
  try {
    r = await limited(() => rawFetch(req));

    // Taze blok: yalnızca yapılandırılmışsa ve global blok/probe modunda DEĞİLSEK yeniden dene
    if (r.kind === "block" && r.fresh && !isProbe && guard.getGlobalStreak() === 0 && BLOCK_RETRY_DELAYS_MS.length > 0) {
      for (let i = 0; i < BLOCK_RETRY_DELAYS_MS.length && r.kind === "block" && r.fresh; i++) {
        if (guard.isGlobalBlocked()) break;
        const wait = BLOCK_RETRY_DELAYS_MS[i] + Math.random() * 3000;
        log(`⏳ Blok (${r.what}) ${pathOnly} — ${Math.round(wait / 1000)}s sonra yeniden denenecek (${i + 1}/${BLOCK_RETRY_DELAYS_MS.length})`);
        await sleep(wait);
        if (guard.isGlobalBlocked()) break;
        r = await limited(() => rawFetch(req));
        if (r.kind === "ok") {
          state.stats.blockRecovered = (state.stats.blockRecovered || 0) + 1;
          log(`✅ ${pathOnly} yeniden denemede geçti (${i + 1}. deneme)`);
        }
      }
    }

    if (r.kind === "queue" && req.eventUrl && !isProbe) {
      const gotToken = await Promise.race([ensureToken(req, r.room), sleep(TOKEN_WAIT_IN_REQUEST_MS).then(() => null)]);
      if (gotToken) {
        r = await limited(() => rawFetch(req));
      } else if (gotToken === null) {
        r.message = `${r.message} — sırada bekleniyor, token alınınca sorgular kendiliğinden düzelecek`;
      } else {
        r.message = `${r.message} — token alınamadı`;
      }
    }

    if (r.kind === "ok") {
      if (req.eventUrl) rememberEventUrl(req.eventUrl, { prioritize: true });
      const rec = guard.recordSuccess(key, isProbe);
      guardFinalized = true;
      if (rec.recoveredFromGlobal) {
        cancelScheduledGlobalRefresh();
        log(`🟢 Global blok toparlandı (${pathOnly}); istek aralığı ${(rec.gapMs / 1000).toFixed(1)}s`);
      }
    } else if (r.kind === "block" && r.fresh) {
      const b = guard.recordBlock(key, isProbe);
      guardFinalized = true;
      if (b.globalTriggered) {
        warn(
          `🛑 GLOBAL DEVRE KESİCİ AÇILDI (${r.what}) ${pathOnly} [${b.key}] — tüm istekler ${b.globalRetryInSec}s durduruldu (global seri #${b.globalStreak}, yeni aralık ${(b.gapMs / 1000).toFixed(1)}s)`,
        );
        scheduleGlobalBlockRefresh(b).catch(() => {});
      } else if (b.probeNeedsAnotherEvent) {
        warn(
          `⚠️ Probe bloklandı (${r.what}) ${pathOnly} [${b.key}] — bu etkinlik ${b.retryInSec}s soğumaya alındı; global bloğu doğrulamak için farklı bir etkinlik denenecek`,
        );
      } else {
        warn(
          `🚫 Blok (${r.what}) ${pathOnly} [${b.key}] — bu etkinliğe ${b.retryInSec}s istek atılmayacak (etkinlik #${b.eventStreak}, yeni aralık ${(b.gapMs / 1000).toFixed(1)}s)`,
        );
      }
      r = {
        kind: "block",
        status: r.status,
        globalCooldown: b.globalTriggered,
        retryInSec: b.retryInSec,
        message: b.globalTriggered
          ? `Global blok bekleme süresi başlatıldı (${b.globalRetryInSec}s)`
          : r.message,
      };
    } else {
      guard.recordOther(isProbe);
      guardFinalized = true;
    }
  } finally {
    if (!guardFinalized) guard.releaseProbeIfNeeded(isProbe);
  }

  state.stats[r.kind === "timeout" ? "network" : r.kind] = (state.stats[r.kind === "timeout" ? "network" : r.kind] || 0) + 1;
  return r;
}

async function acceptCookieBanner(page) {
  try {
    const clicked = await page.evaluate(() => {
      const otBtn = document.querySelector("#onetrust-accept-btn-handler");
      if (otBtn && otBtn.offsetParent !== null) {
        otBtn.click();
        return "onetrust";
      }
      const re = /^(tout accepter|accept all|accept cookies|accepter et fermer|accept and close|j'accepte)$/i;
      const btns = [...document.querySelectorAll("button, a[role='button'], input[type='button']")];
      const match = btns.find((el) => {
        if (el.offsetParent === null) return false;
        const txt = (el.textContent || el.value || "").trim().replace(/\s+/g, " ");
        return txt.length <= 40 && re.test(txt);
      });
      if (match) {
        const label = (match.textContent || match.value || "").trim().slice(0, 40);
        match.click();
        return label;
      }
      return null;
    });
    if (clicked) {
      log(`🍪 Çerez onayı kabul edildi (${clicked})`);
      await sleep(1500);
    }
    return clicked;
  } catch {
    return null;
  }
}

async function originCookieSummary(page) {
  try {
    const cookies = await page.cookies(`${ORIGIN}/`);
    const cookieStr = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    const tmpt = decodeTmptInfo(cookieStr);
    return {
      count: cookies.length,
      names: cookies.map((c) => c.name),
      tmpt: {
        hasTmpt: tmpt.hasTmpt,
        shortId: tmpt.shortId,
        ageMin: tmpt.ageMin,
        version: tmpt.version,
      },
    };
  } catch {
    return {
      count: 0,
      names: [],
      tmpt: { hasTmpt: false, shortId: null, ageMin: null, version: null },
    };
  }
}

function formatTmptLabel(tmpt) {
  if (!tmpt?.hasTmpt) return "yok";
  return `#${tmpt.shortId || "?"} (${tmpt.ageMin != null ? `${tmpt.ageMin}dk` : "?"})`;
}

// Çerez sıfırlama sıklığını sınırla (döngüye girmeyi önler)
let lastSessionResetAt = 0;
let pendingGlobalRefreshTimer = null;

function cancelScheduledGlobalRefresh() {
  if (pendingGlobalRefreshTimer) {
    clearTimeout(pendingGlobalRefreshTimer);
    pendingGlobalRefreshTimer = null;
  }
}

/**
 * Global devre kesici açıkken kademeli olarak probe öncesi tek seferlik oturum yenilemesi planlar.
 */
async function scheduleGlobalBlockRefresh(blockInfo) {
  const curInfo = state.proxyPage && !state.proxyPage.isClosed()
    ? await originCookieSummary(state.proxyPage)
    : null;
  const plan = planGlobalBlockSessionRefresh({
    globalStreak: blockInfo.globalStreak,
    globalRetryInSec: blockInfo.globalRetryInSec,
    tmpt: curInfo?.tmpt,
    maxAgeMin: TMPT_MAX_AGE_MIN,
    msSinceLastReset: Date.now() - lastSessionResetAt,
  });

  cancelScheduledGlobalRefresh();
  if (!plan.shouldSchedule) return;

  log(`🗓️ Probe öncesi oturum yenilemesi planlandı (${Math.round(plan.delayMs / 1000)}s sonra — ${plan.reason})`);
  pendingGlobalRefreshTimer = setTimeout(async () => {
    pendingGlobalRefreshTimer = null;
    if (!state.ready || guard.getGlobalStreak() === 0) return;
    await limited(async () => {
      if (!state.ready || guard.getGlobalStreak() === 0) return;
      let page;
      try {
        page = await state.browser.newPage();
        await runWarmInPage(page, `global-blok-#${blockInfo.globalStreak}`, { forceClear: plan.forceClear });
      } catch (e) {
        warn(`Global blok oturum yenileme hatası: ${e.message.slice(0, 100)}`);
      } finally {
        try {
          if (page && !page.isClosed()) await page.close();
        } catch {}
      }
    });
  }, plan.delayMs);
  pendingGlobalRefreshTimer.unref?.();
}

/**
 * Bayat veya bozulmuş oturum çerezlerini temizler; geçerli Queue-it oda token'larını
 * ve GDPR onay tercihlerini korur (yalnızca forceAll=true iken hepsini siler).
 */
async function clearStaleSessionCookies(page, reason, { forceAll = false } = {}) {
  try {
    const cookies = await page.cookies(`${ORIGIN}/`);
    const preserveRe = /^(QueueITAccepted|Optanon|eupubconsent)/i;
    const toDelete = cookies.filter((c) => forceAll || !preserveRe.test(c.name));
    if (toDelete.length > 0) {
      await page.deleteCookie(...toDelete);
    }
    lastSessionResetAt = Date.now();
    log(`🧹 Oturum çerezleri temizlendi (${reason}) — ${toDelete.length}/${cookies.length} çerez silindi`);
    return toDelete.length;
  } catch (e) {
    warn(`Çerez temizleme hatası: ${e.message.slice(0, 100)}`);
    return 0;
  }
}

/**
 * Verilen sekmede gerçek etkinlik sayfasını ziyaret eder, gerekirse GDPR onayını kabul eder
 * ve taze tmpt üretilene kadar (en fazla 16 sn) bekler.
 * HTTP 500 veya süresi dolmuş/eksik tmpt durumunda bayat oturum çerezlerini temizleyip
 * bir kez yeniden dener; yeni tmpt alınamazsa çalışan eski oturumu geri yükler.
 */
async function runWarmInPage(page, reason, { forceClear = false } = {}) {
  let cookiesReset = false;
  const preInfo = await originCookieSummary(page);
  const preNeed = evaluateSessionRefreshNeed({ status: null, tmpt: preInfo.tmpt, maxAgeMin: TMPT_MAX_AGE_MIN });
  const canResetNow = Date.now() - lastSessionResetAt >= SESSION_RESET_MIN_INTERVAL_MS;
  const canRestoreOldSession = Boolean(
    preInfo.tmpt.hasTmpt &&
      preInfo.tmpt.ageMin != null &&
      preInfo.tmpt.ageMin < 350 &&
      !guard.isGlobalBlocked(),
  );
  let backupCookies = null;

  // Zorunlu tazeleme istendiyse veya tmpt 5 saati geçtiyse sayfaya gitmeden önce eski oturumu temizle
  if (forceClear && preInfo.count > 0) {
    if (canRestoreOldSession) backupCookies = await page.cookies(`${ORIGIN}/`).catch(() => null);
    await clearStaleSessionCookies(page, `${reason}: zorunlu tazeleme`);
    cookiesReset = true;
  } else if (preNeed.needed && preInfo.count > 0 && preInfo.tmpt.hasTmpt && canResetNow) {
    if (canRestoreOldSession) backupCookies = await page.cookies(`${ORIGIN}/`).catch(() => null);
    await clearStaleSessionCookies(page, `${reason}: ${preNeed.reason}`);
    cookiesReset = true;
  }

  const visitCandidate = async (targetUrl) => {
    const res = await page
      .goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 45000 })
      .catch((e) => {
        warn(`Isınma sayfası yüklenemedi (${reason}): ${e.message.slice(0, 100)}`);
        return null;
      });
    const status = res?.status?.() ?? null;
    const deadline = Date.now() + 16000;
    let accepted = null;
    let moved = false;
    let info = await originCookieSummary(page);

    while (Date.now() < deadline) {
      if (hostOf(page.url()) === QUEUE_HOST) {
        return { status, queued: true, accepted, info, url: page.url() };
      }
      if (!accepted) {
        const clicked = await acceptCookieBanner(page);
        if (clicked) accepted = clicked;
      }
      if (!moved && hostOf(page.url()) === WWW_HOST) {
        moved = true;
        await humanMoves(page);
      }
      info = await originCookieSummary(page);
      if (info.tmpt.hasTmpt && (info.tmpt.ageMin == null || info.tmpt.ageMin < TMPT_MAX_AGE_MIN)) {
        break;
      }
      await sleep(1500);
    }

    return { status, queued: false, accepted, info, url: page.url() };
  };

  const tryCandidates = async () => {
    const candidates = warmCandidateUrls().slice(0, 3);
    let bestRes = null;
    for (const candidateUrl of candidates) {
      const res = await visitCandidate(candidateUrl);
      if (res.queued) {
        log(`⏭️ Isıtma adayı kuyrukta (${candidateUrl.slice(0, 70)}), sıradaki etkinlik deneniyor`);
        continue;
      }
      bestRes = res;
      if (res.info.tmpt.hasTmpt && (res.info.tmpt.ageMin == null || res.info.tmpt.ageMin < TMPT_MAX_AGE_MIN)) {
        break;
      }
    }
    if (!bestRes) {
      bestRes = await visitCandidate(WARM_URL);
    }
    return bestRes;
  };

  let { status, accepted, info, url: usedUrl } = await tryCandidates();
  const postNeed = evaluateSessionRefreshNeed({ status, tmpt: info.tmpt, maxAgeMin: TMPT_MAX_AGE_MIN });
  const postResetMinInterval = !info.tmpt.hasTmpt ? MISSING_TMPT_RESET_MIN_INTERVAL_MS : SESSION_RESET_MIN_INTERVAL_MS;

  // HTTP 500 geldiyse veya tmpt hâlâ eksik/eskiyse bir kez çerez temizleyip yeniden dene
  if (postNeed.needed && !cookiesReset && (reason === "başlangıç" || Date.now() - lastSessionResetAt >= postResetMinInterval)) {
    if (!backupCookies && canRestoreOldSession) {
      backupCookies = await page.cookies(`${ORIGIN}/`).catch(() => null);
    }
    await clearStaleSessionCookies(page, `${reason}: ${postNeed.reason}`);
    cookiesReset = true;
    ({ status, accepted, info, url: usedUrl } = await tryCandidates());
    if (typeof status === "number" && status >= 500) {
      warn(`⚠️ Isınma sayfası (${usedUrl || WARM_URL}) temiz oturumla da HTTP ${status} döndü`);
    }
  }

  // Geri yükleme koruması: yeni tmpt üretilemediyse çalışan önceki oturum çerezlerini geri yükle
  if (!info.tmpt.hasTmpt && Array.isArray(backupCookies) && backupCookies.length > 0) {
    await page.setCookie(...backupCookies).catch(() => {});
    info = await originCookieSummary(page);
    log(`↩️ Yeni tmpt alınamadı — çalışan önceki oturum geri yüklendi (tmpt: ${formatTmptLabel(info.tmpt)})`);
  }

  state.lastWarm = {
    at: new Date().toISOString(),
    reason,
    status,
    url: usedUrl || page.url(),
    cookieBannerAccepted: accepted,
    cookieCount: info.count,
    tmpt: info.tmpt,
    cookiesReset,
  };

  const icon = reason === "başlangıç" ? "🌡️" : "💓";
  log(
    `${icon} Oturum ısıtması (${reason}) — HTTP ${status ?? "?"} | çerez: ${info.count} adet | tmpt: ${formatTmptLabel(info.tmpt)}${cookiesReset ? " | çerez yenilendi" : ""}${accepted ? ` | onay: ${accepted}` : ""}`,
  );
  return { status, accepted, info, cookiesReset };
}

// ── Oturum ısıtma: gerçek bir sayfa ziyareti (tmpt dolmuşsa/yoksa global blokta da yeniler) ──
async function warmSession(reason) {
  if (!state.ready) return;

  if (guard.isGlobalBlocked()) {
    const curInfo = state.proxyPage && !state.proxyPage.isClosed() ? await originCookieSummary(state.proxyPage) : null;
    const need = evaluateSessionRefreshNeed({ status: null, tmpt: curInfo?.tmpt, maxAgeMin: TMPT_MAX_AGE_MIN });
    const resetInterval = !curInfo?.tmpt?.hasTmpt ? MISSING_TMPT_RESET_MIN_INTERVAL_MS : SESSION_RESET_MIN_INTERVAL_MS;
    const canResetNow = Date.now() - lastSessionResetAt >= resetInterval;
    if (!need.needed || !canResetNow) {
      log(
        `💓 Oturum ısıtma atlandı (${reason}) — global blok aktif (tmpt: ${formatTmptLabel(curInfo?.tmpt)})`,
      );
      return;
    }
    log(`🔄 Global blok aktif ama oturum yenileme gerekli (${need.reason}) — çerezler tazeleniyor`);
  }

  await limited(async () => {
    if (!state.ready) return;
    let page;
    try {
      page = await state.browser.newPage();
      await runWarmInPage(page, reason);
    } catch (e) {
      warn(`Oturum ısıtma hatası: ${e.message.slice(0, 100)}`);
    } finally {
      try {
        if (page && !page.isClosed()) await page.close();
      } catch {}
    }
  });
}

async function queueTokenSummary() {
  try {
    const cookies = await state.proxyPage.cookies(`${ORIGIN}/`);
    return cookies
      .filter((c) => /^QueueITAccepted/i.test(c.name))
      .map((c) => ({
        room: c.name.split("_").slice(1).join("_") || c.name,
        expiresInMin: c.expires > 0 ? Math.round((c.expires * 1000 - Date.now()) / 60000) : null,
      }));
  } catch {
    return [];
  }
}

// ── Express proxy sunucusu ───────────────────────────────────────────
function startProxyServer() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  app.get("/health", async (_req, res) => {
    const snap = guard.getSnapshot();
    const liveCookies = state.ready && state.proxyPage && !state.proxyPage.isClosed()
      ? await originCookieSummary(state.proxyPage)
      : null;
    res.json({
      status: !state.ready ? "starting" : snap.globalBlock.active ? "global_cooldown" : "ok",
      browserAlive: state.ready,
      globalBlock: snap.globalBlock,
      pacing: snap.pacing,
      recent: snap.recent,
      blockedEvents: snap.blockedEvents,
      tmpt: liveCookies?.tmpt || state.lastWarm?.tmpt || null,
      lastWarm: state.lastWarm,
      queueTokens: state.ready ? await queueTokenSummary() : [],
      tokenJobs: [...state.tokenJobs.values()].map((j) => ({
        key: j.key,
        phase: j.phase,
        runningForSec: j.finishedAt ? null : Math.round((Date.now() - j.startedAt) / 1000),
      })),
      stats: state.stats,
      uptimeSec: Math.round((Date.now() - state.startedAt) / 1000),
    });
  });

  app.post("/fetch", async (req, res) => {
    const { url, method = "GET", body = null, contentType = null, eventUrl = null } = req.body || {};

    if (typeof url !== "string" || !url.startsWith(API_PREFIX)) {
      return res.status(400).json({ kind: "bad_request", message: `Sadece ${API_PREFIX} altındaki adresler desteklenir` });
    }
    if (!["GET", "POST"].includes(method)) {
      return res.status(400).json({ kind: "bad_request", message: "Sadece GET ve POST desteklenir" });
    }
    if (!state.ready) {
      return res.json({ kind: "network", message: "Harvester tarayıcısı henüz hazır değil" });
    }

    const safeEventUrl = typeof eventUrl === "string" && hostOf(eventUrl) === WWW_HOST ? eventUrl : null;
    try {
      const r = await handleFetch({ url, method, body: typeof body === "string" ? body : null, contentType, eventUrl: safeEventUrl });
      if (r.kind !== "ok") {
        const pathOnly = url.slice(ORIGIN.length).split("?")[0];
        log(`↩︎ ${method} ${pathOnly} → ${r.kind}${r.status ? ` (${r.status})` : ""}: ${r.message || ""}`);
      }
      res.json(r);
    } catch (e) {
      res.json({ kind: "network", message: `Harvester iç hatası: ${e.message}` });
    }
  });

  const server = app.listen(PROXY_PORT, "127.0.0.1", () => {
    log(`🌐 Proxy hazır: http://127.0.0.1:${PROXY_PORT}  (health: /health)`);
  });
  server.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      console.error(`❌ Port ${PROXY_PORT} kullanımda — başka bir ${cfg.tag} çalışıyor olabilir.`);
      process.exit(1);
    }
    throw err;
  });
}

// ── Tarayıcı yaşam döngüsü ───────────────────────────────────────────
async function launchBrowser() {
  clearCrashState(ISOLATED_SESSION_DIR);
  const envPos = WINDOW_POS_ENV ? process.env[WINDOW_POS_ENV] : null;
  const windowPos = envPos || "-2400,-2400";
  const args = [
    "--test-type",
    "--hide-crash-restore-bubble",
    "--disable-session-crashed-bubble",
    `--user-data-dir=${ISOLATED_SESSION_DIR}`,
    `--window-position=${windowPos}`,
  ];
  if (envPos && process.env.CHROME_WINDOW_SIZE) args.push(`--window-size=${process.env.CHROME_WINDOW_SIZE}`);

  const { browser, page } = await connect({ headless: false, turnstile: true, args });

  if (envPos && process.env.CHROME_WINDOW_SIZE) {
    try {
      const [left, top] = envPos.split(",").map(Number);
      const [width, height] = process.env.CHROME_WINDOW_SIZE.split(",").map(Number);
      const session = await page.target().createCDPSession();
      const { windowId } = await session.send("Browser.getWindowForTarget");
      await session.send("Browser.setWindowBounds", { windowId, bounds: { left, top, width, height, windowState: "normal" } });
      await session.detach();
    } catch (e) {
      warn(`Window bounds ayarlanamadı: ${e.message}`);
    }
  }

  // Proxy sekmesindeki 3xx yanıtlarının hedefini yakala (hangi bekleme odası olduğunu görmek için)
  page.on("response", (res) => {
    try {
      const status = res.status();
      if (status >= 300 && status < 400 && res.url().startsWith(API_PREFIX)) {
        if (state.redirects.size > 200) state.redirects.clear();
        state.redirects.set(res.url(), res.headers().location || "");
      }
    } catch {}
  });

  state.browser = browser;
  state.proxyPage = page;
  state.browserStartedAt = Date.now();
  state.tokenJobs.clear();

  // Temel oturum cookie'leri için önce gerçek ana sayfa (tmpt yaş kontrolü + HTTP 500 temizliği + GDPR onayı), sonra sade proxy sayfası
  await runWarmInPage(page, "başlangıç");

  await page.goto(PROXY_HOME_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  if (hostOf(page.url()) !== WWW_HOST) {
    warn(`Proxy sayfası ${hostOf(page.url()) || "?"} adresine yönlendi — ilk istekte yeniden denenecek`);
  }

  state.ready = true;
  log(`✅ Tarayıcı hazır — proxy sekmesi: ${page.url()}`);
  const tokens = await queueTokenSummary();
  if (tokens.length) log(`🎫 Mevcut oda token'ları: ${tokens.map((t) => t.room).join(", ")}`);

  return new Promise((resolve) => browser.once("disconnected", resolve));
}

async function main() {
  console.log(`\n${"═".repeat(70)}`);
  console.log(`🎟️  ${cfg.title} (Browser Proxy + Queue-it Token)`);
  console.log(`${"═".repeat(70)}`);
  console.log(`Session Dir:  ${ISOLATED_SESSION_DIR}`);
  console.log(`Proxy:        http://127.0.0.1:${PROXY_PORT}`);
  console.log(`İstek aralığı: ${MIN_GAP_MS}–${MIN_GAP_MS + GAP_JITTER_MS}ms (adaptif tavan: ${MAX_GAP_MS}ms)`);
  console.log(`Global blok:   ${Math.round(GLOBAL_COOLDOWN_BASE_MS / 1000)}s → max ${Math.round(GLOBAL_COOLDOWN_MAX_MS / 1000)}s | İstek içi retry: ${BLOCK_RETRY_DELAYS_MS.length}`);
  console.log(`${"═".repeat(70)}\n`);

  startProxyServer();

  let shuttingDown = false;
  const cleanup = async () => {
    shuttingDown = true;
    cancelScheduledGlobalRefresh();
    try {
      if (state.browser) await state.browser.close();
    } catch {}
    process.exit(0);
  };
  process.on("SIGINT", cleanup);
  process.on("SIGTERM", cleanup);

  const warmTimer = setInterval(() => warmSession("periyodik").catch(() => {}), WARM_INTERVAL_MS);
  warmTimer.unref();

  // Chrome kapanır/çökerse process ölmez; tarayıcı yeniden açılır
  let failures = 0;
  while (!shuttingDown) {
    const launchedAt = Date.now();
    try {
      await launchBrowser();
      warn("⚠️ Tarayıcı bağlantısı koptu");
    } catch (e) {
      warn(`❌ Tarayıcı başlatılamadı: ${e.message}`);
      try {
        if (state.browser) await state.browser.close();
      } catch {}
    }
    cancelScheduledGlobalRefresh();
    state.ready = false;
    if (shuttingDown) break;
    failures = Date.now() - launchedAt > 2 * 60 * 1000 ? 0 : failures + 1;
    const delay = Math.min(5000 * 2 ** failures, 60000);
    log(`🔁 Tarayıcı ${Math.round(delay / 1000)}s sonra yeniden açılacak`);
    await sleep(delay);
  }
}

return main().catch((e) => {
  console.error(`❌ ${cfg.tag} fatal error: ${e.message}`);
  process.exit(1);
});
}
