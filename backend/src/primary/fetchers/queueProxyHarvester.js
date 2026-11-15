import { connect } from "puppeteer-real-browser";
import express from "express";
import fs from "fs";
import path from "path";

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
const WARM_URL = `${ORIGIN}/`;
const WINDOW_POS_ENV = cfg.windowPosEnv === undefined ? "CHROME_WINDOW_POS" : cfg.windowPosEnv;

const MIN_GAP_MS = cfg.minGapMs || 2500; // istekler arası taban süre
const GAP_JITTER_MS = 1000;
const FETCH_TIMEOUT_MS = 30 * 1000;

const BLOCK_COOLDOWN_BASE_MS = 30 * 1000; // 30s → 60s → 120s → … → max 5 dk
const BLOCK_COOLDOWN_MAX_MS = 5 * 60 * 1000;
// Blok çoğu zaman kısa sürer: bloklu bir istekten 10–30 sn sonra gelen istek sıklıkla geçer.
// Bu yüzden blok bildirilmeden önce aynı istek bu aralıklarla yeniden denenir (hız sırasını tutmadan).
const BLOCK_RETRY_DELAYS_MS = cfg.blockRetryDelaysMs || [15 * 1000, 25 * 1000];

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
  blocks: new Map(), // etkinlik anahtarı → { until, streak } (blok etkinlik bazlı gelir)
  tokenJobs: new Map(), // key → job
  lastEventUrl: null,
  stats: { total: 0, ok: 0, queue: 0, block: 0, http: 0, network: 0, tokenJobsOk: 0, tokenJobsFailed: 0 },
};

// ── Hız sınırlayıcı: tüm tarayıcı-içi istekler tek sıradan geçer ─────────
let chain = Promise.resolve();
let lastRequestAt = 0;

function limited(fn) {
  const run = chain.then(async () => {
    const wait = lastRequestAt + MIN_GAP_MS + Math.random() * GAP_JITTER_MS - Date.now();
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

// ── Blok bekleme süresi (etkinlik bazlı) ─────────────────────────────
// {"response":"block"} yanıtı oturumun tamamına değil tek tek etkinliklere gelir:
// bir etkinlik bloklanırken diğerleri çalışmaya devam eder. Bu yüzden bekleme de
// etkinlik bazlı tutulur.
function eventKey(req) {
  try {
    const key = req.eventUrl ? cfg.eventKeyFromUrl(req.eventUrl) : null;
    if (key) return key;
  } catch {}
  return "genel";
}

function cooldownResult(req) {
  const b = state.blocks.get(eventKey(req));
  if (!b || Date.now() >= b.until) return null;
  const retryInSec = Math.ceil((b.until - Date.now()) / 1000);
  return { kind: "block", status: 403, cooldown: true, retryInSec, message: `Blok bekleme süresi aktif (${retryInSec}s)` };
}

function registerBlock(req) {
  const key = eventKey(req);
  const prev = state.blocks.get(key);
  const streak = prev ? prev.streak + 1 : 1;
  // İlk blokta bekleme yok: istek zaten tur içinde yeniden denendi ve fetcher aynı turdaki diğer
  // parçaları (ör. ayakta / resale planı) denemeye devam edebilmeli. Bekleme yalnızca art arda
  // bloklarda başlar: 30s → 60s → … → 5 dk.
  const cooldown = streak < 2 ? 0 : Math.min(BLOCK_COOLDOWN_BASE_MS * 2 ** (streak - 2), BLOCK_COOLDOWN_MAX_MS);
  state.blocks.set(key, { until: Date.now() + cooldown, streak });
  return { key, streak, retryInSec: Math.ceil(cooldown / 1000) };
}

function activeBlocks() {
  const out = [];
  for (const [key, b] of state.blocks) {
    if (Date.now() < b.until) out.push({ key, streak: b.streak, retryInSec: Math.ceil((b.until - Date.now()) / 1000) });
  }
  return out;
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
  const cooling = cooldownResult(req);
  if (cooling) return cooling;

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
    // Blok çoğu zaman aralıklı gelir (bir istek geçer, sonraki takılır); bekleme süresi
    // sadece ART ARDA bloklarda uzasın diye başarılı istekte seri sıfırlanır.
    state.blocks.delete(eventKey(req));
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
        if (Date.now() - wwwSince >= 4000 && Date.now() - lastProbe >= 8000) {
          lastProbe = Date.now();
          const r = await limited(() => rawFetch(job.probeReq));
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

// ── İstek işleme (hız sınırı + kuyruk toparlama) ─────────────────────
async function handleFetch(req) {
  state.stats.total++;
  if (req.eventUrl) state.lastEventUrl = req.eventUrl;

  // Bekleme süresindeki etkinlik için hız sırasına hiç girme
  let r = cooldownResult(req) || (await limited(() => rawFetch(req)));

  // Taze blok: aynı isteği kısa aralıklarla yeniden dene. Bekleme hız sırasının dışında yapılır,
  // diğer etkinliklerin istekleri bu sırada akmaya devam eder.
  if (r.kind === "block" && r.fresh) {
    const pathOnly = req.url.slice(ORIGIN.length).split("?")[0];
    for (let i = 0; i < BLOCK_RETRY_DELAYS_MS.length && r.kind === "block" && r.fresh; i++) {
      const wait = BLOCK_RETRY_DELAYS_MS[i] + Math.random() * 3000;
      log(`⏳ Blok (${r.what}) ${pathOnly} — ${Math.round(wait / 1000)}s sonra yeniden denenecek (${i + 1}/${BLOCK_RETRY_DELAYS_MS.length})`);
      await sleep(wait);
      r = await limited(() => rawFetch(req));
      if (r.kind === "ok") {
        state.stats.blockRecovered = (state.stats.blockRecovered || 0) + 1;
        log(`✅ ${pathOnly} yeniden denemede geçti (${i + 1}. deneme)`);
      }
    }
    if (r.kind === "block" && r.fresh) {
      const b = registerBlock(req);
      warn(`🚫 Blok (${r.what}) ${pathOnly} [${b.key}] — ${BLOCK_RETRY_DELAYS_MS.length} yeniden denemeden sonra da sürüyor; ${b.retryInSec > 0 ? `bu etkinliğe ${b.retryInSec}s istek atılmayacak` : "bekleme yok (ilk blok)"} (art arda #${b.streak})`);
      r = { kind: "block", status: r.status, retryInSec: b.retryInSec, message: r.message };
    }
  }

  if (r.kind === "queue" && req.eventUrl) {
    const gotToken = await Promise.race([ensureToken(req, r.room), sleep(TOKEN_WAIT_IN_REQUEST_MS).then(() => null)]);
    if (gotToken) {
      r = await limited(() => rawFetch(req));
    } else if (gotToken === null) {
      r.message = `${r.message} — sırada bekleniyor, token alınınca sorgular kendiliğinden düzelecek`;
    } else {
      r.message = `${r.message} — token alınamadı`;
    }
  }

  state.stats[r.kind === "timeout" ? "network" : r.kind] = (state.stats[r.kind === "timeout" ? "network" : r.kind] || 0) + 1;
  return r;
}

// ── Oturum ısıtma: gerçek bir sayfa ziyareti (bot koruması telemetrisi için) ──
async function warmSession(reason) {
  if (!state.ready) return;
  let page;
  try {
    page = await state.browser.newPage();
    await page.goto(WARM_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
    await sleep(3000);
    if (hostOf(page.url()) === WWW_HOST) {
      await humanMoves(page);
      await sleep(2000);
      log(`💓 Oturum ısıtıldı (${reason})`);
    } else {
      log(`💓 Oturum ısıtma atlandı — ana sayfa ${hostOf(page.url()) || "?"} adresine yönlendi`);
    }
  } catch (e) {
    warn(`Oturum ısıtma hatası: ${e.message.slice(0, 100)}`);
  } finally {
    try {
      if (page && !page.isClosed()) await page.close();
    } catch {}
  }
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
    res.json({
      status: !state.ready ? "starting" : "ok",
      browserAlive: state.ready,
      blockedEvents: activeBlocks(),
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

  // Temel oturum cookie'leri için önce gerçek ana sayfa, sonra sade proxy sayfası
  await page.goto(WARM_URL, { waitUntil: "domcontentloaded", timeout: 60000 }).catch((e) => warn(`Ana sayfa yüklenemedi: ${e.message.slice(0, 100)}`));
  await sleep(3000);
  await humanMoves(page);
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
  console.log(`İstek aralığı: ${MIN_GAP_MS}–${MIN_GAP_MS + GAP_JITTER_MS}ms`);
  console.log(`${"═".repeat(70)}\n`);

  startProxyServer();

  let shuttingDown = false;
  const cleanup = async () => {
    shuttingDown = true;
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
