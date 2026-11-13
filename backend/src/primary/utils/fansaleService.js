import axios from "axios";
import express from "express";
import {
  getFansaleBrowserPage,
  setFansaleWindowVisible,
  showFansaleWindow,
} from "./fansaleBrowserProvider.js";

/**
 * Fansale erişim katmanı.
 *
 * Fansale tarayıcısının TEK sahibi vardır: Fansale scheduler'ını çalıştıran process
 * (`startFansaleOwner`). Aynı process doğrudan tarayıcıyı kullanır; diğer process'ler
 * (ör. API: manifest, etkinlik bilgisi) aynı işlemleri sahibin HTTP proxy'sinden ister.
 * Böylece iki process aynı Chrome profilini açıp birbirinin tarayıcısını kapatmaz.
 *
 * Blok davranışı: 403 / "Access Denied" görülünce siteye istek atmak bırakılır ve artan
 * bir bekleme süresi uygulanır (2 dk → 4 dk → … → 30 dk). Art arda bloklarda oturum bir kez
 * sıfırlanır (cookie'ler temizlenir, ana sayfadan temiz başlanır) ve pencere öne getirilir.
 */

const PROXY_PORT = Number(process.env.FANSALE_PROXY_PORT) || 3853;
const PROXY_BASE_URL = `http://127.0.0.1:${PROXY_PORT}`;
const HOME_URL = "https://www.fansale.it/";

const BLOCK_COOLDOWN_BASE_MS = 2 * 60 * 1000;
const BLOCK_COOLDOWN_MAX_MS = 30 * 60 * 1000;
const RESET_AFTER_STREAK = 3; // art arda bu kadar bloktan sonra oturumu sıfırla
const RESET_MIN_INTERVAL_MS = 30 * 60 * 1000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[${new Date().toLocaleTimeString()}] [FANSALE]`, ...a);
const warn = (...a) => console.warn(`[${new Date().toLocaleTimeString()}] [FANSALE]`, ...a);

let isOwner = false;

const block = { until: 0, streak: 0, lastResetAt: 0, since: 0 };
const stats = { offersOk: 0, blocks: 0, resets: 0, startedAt: Date.now() };

// Tek sekme: tüm tarayıcı işlemleri sırayla yapılır
let chain = Promise.resolve();
function exclusive(fn) {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}

// ── Blok durumu ───────────────────────────────────────────────────────

function cooldownResult() {
  if (Date.now() >= block.until) return null;
  const retryInSec = Math.ceil((block.until - Date.now()) / 1000);
  return { kind: "block", cooldown: true, retryInSec, message: `Blok bekleme süresi aktif (${retryInSec}s)` };
}

async function resetSession(page) {
  block.lastResetAt = Date.now();
  stats.resets++;
  warn("🧹 Oturum sıfırlanıyor: cookie'ler temizleniyor ve ana sayfadan temiz başlanıyor...");
  try {
    const cdp = await page.createCDPSession();
    await cdp.send("Network.clearBrowserCookies");
    await cdp.detach();
  } catch (err) {
    warn(`Cookie temizleme hatası: ${err.message}`);
  }
  try {
    await page.goto(HOME_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
    await sleep(6000);
  } catch (err) {
    warn(`Ana sayfa yüklenemedi: ${err.message}`);
  }
}

async function registerBlock(page, reason) {
  if (block.streak === 0) block.since = Date.now();
  block.streak++;
  stats.blocks++;
  const cooldown = Math.min(BLOCK_COOLDOWN_BASE_MS * 2 ** (block.streak - 1), BLOCK_COOLDOWN_MAX_MS);
  block.until = Date.now() + cooldown;
  const retryInSec = Math.ceil(cooldown / 1000);
  warn(`🚫 Blok (${reason}) — ${Math.round(retryInSec / 60)} dk istek atılmayacak (art arda #${block.streak})`);

  // Pencereyi görünür yap: challenge varsa elle çözülebilsin
  await showFansaleWindow();

  if (block.streak >= RESET_AFTER_STREAK && Date.now() - block.lastResetAt > RESET_MIN_INTERVAL_MS) {
    await resetSession(page);
  } else if (block.streak > RESET_AFTER_STREAK) {
    warn("⚠️ Oturum sıfırlandıktan sonra da blok sürüyor — IP kaynaklı olabilir, Chrome penceresini kontrol edin.");
  }

  return { kind: "block", retryInSec, message: `Fansale erişimi engelledi (${reason})` };
}

function clearBlock() {
  if (block.streak > 0) {
    log(`✅ Blok kalktı (${Math.round((Date.now() - block.since) / 60000)} dk sürdü, ${block.streak} deneme)`);
  }
  block.streak = 0;
  block.until = 0;
}

// ── Tarayıcı işlemleri (yalnızca sahip process) ───────────────────────

async function pageShowsAccessDenied(page) {
  return page
    .evaluate(() => {
      const text = (document.body?.innerText || "").slice(0, 2000);
      return /Access Denied/i.test(text) || /Access Denied/i.test(document.title || "");
    })
    .catch(() => false);
}

/** Etkinlik sayfasında değilsek oraya gider. true → sayfa "Access Denied" gösteriyor. */
async function ensureOnEventPage(page, eventId, eventUrl, force = false) {
  if (force || !page.url().includes(`/${eventId}`)) {
    log(`🧭 Etkinlik sayfası: ${eventUrl}`);
    await page.goto(eventUrl, { waitUntil: "networkidle2", timeout: 30000 });
    await sleep(3000);
  }
  return pageShowsAccessDenied(page);
}

async function fetchOffersInPage(page, eventId) {
  return page.evaluate(async (url) => {
    try {
      const res = await fetch(url);
      if (!res.ok) return { status: res.status };
      return { status: res.status, data: await res.json() };
    } catch (e) {
      return { status: -1, error: e.message };
    }
  }, `/json/offers/${eventId}`);
}

async function ownerOffers(eventId, eventUrl) {
  return exclusive(async () => {
    const cooling = cooldownResult();
    if (cooling) return cooling;

    const page = await getFansaleBrowserPage();

    // API ana sayfadan 403, etkinlik sayfasından 200 döner
    if (await ensureOnEventPage(page, eventId, eventUrl)) return registerBlock(page, "sayfa Access Denied");

    let r = await fetchOffersInPage(page, eventId);

    if (r.status === 403) {
      // Tek bir yenileme denemesi: etkinlik sayfasını baştan yükle, bir kez daha sor
      log("🔄 403 — etkinlik sayfası bir kez yenileniyor...");
      if (await ensureOnEventPage(page, eventId, eventUrl, true)) return registerBlock(page, "sayfa Access Denied");
      await sleep(2000);
      r = await fetchOffersInPage(page, eventId);
      if (r.status === 403) return registerBlock(page, "API 403");
    }

    if (r.status === 200 && r.data) {
      clearBlock();
      stats.offersOk++;
      return { kind: "ok", data: r.data };
    }
    return { kind: "error", message: r.error ? `Fansale isteği başarısız: ${r.error}` : `Fansale API HTTP ${r.status}` };
  });
}

async function ownerSnapshot(eventId, eventUrl) {
  return exclusive(async () => {
    const cooling = cooldownResult();
    if (cooling) return { blocked: true, message: cooling.message };

    const page = await getFansaleBrowserPage();
    if (await ensureOnEventPage(page, eventId, eventUrl, true)) {
      const b = await registerBlock(page, "sayfa Access Denied");
      return { blocked: true, message: b.message };
    }

    const metadata = await page
      .evaluate(() => {
        const dl = window.dataLayer || [];
        const meta = dl.find((item) => item.event === "pageMeta" || item.event_venue_name);
        if (!meta) return null;
        const venue = meta.event_venue_name || null;
        const city = meta.event_city_name || null;
        const location = venue && city ? `${venue} - ${city}` : venue || city || null;
        return { eventName: meta.event_name || null, eventLocation: location, eventDate: meta.event_date || null };
      })
      .catch(() => null);

    const seatmapConfig = await page
      .evaluate(() => window.FS?.svgSeatmap?.additionalSvgSeatmapConfig || null)
      .catch(() => null);

    const r = await fetchOffersInPage(page, eventId);
    const offers = r.status === 200 && Array.isArray(r.data?.offers) ? r.data.offers : null;

    return { blocked: false, metadata, seatmapConfig, offers };
  });
}

// ── Sahip process: başlatma + HTTP proxy ──────────────────────────────

function isFansaleUrl(url) {
  try {
    return /(^|\.)fansale\.it$/.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

function startProxyServer() {
  const app = express();
  app.use(express.json({ limit: "200kb" }));

  const validate = (req, res) => {
    const { eventId, eventUrl } = req.body || {};
    if (!/^\d+$/.test(String(eventId || "")) || !isFansaleUrl(eventUrl)) {
      res.status(400).json({ kind: "error", message: "Geçersiz eventId / eventUrl" });
      return null;
    }
    return { eventId: String(eventId), eventUrl };
  };

  app.get("/health", (_req, res) => {
    const blockedForSec = Math.max(0, Math.ceil((block.until - Date.now()) / 1000));
    res.json({
      status: blockedForSec > 0 ? "blocked" : "ok",
      blockedForSec,
      blockStreak: block.streak,
      lastResetAt: block.lastResetAt ? new Date(block.lastResetAt).toISOString() : null,
      stats,
      uptimeSec: Math.round((Date.now() - stats.startedAt) / 1000),
    });
  });

  app.post("/offers", async (req, res) => {
    const p = validate(req, res);
    if (!p) return;
    try {
      res.json(await ownerOffers(p.eventId, p.eventUrl));
    } catch (err) {
      res.json({ kind: "error", message: err.message });
    }
  });

  app.post("/snapshot", async (req, res) => {
    const p = validate(req, res);
    if (!p) return;
    try {
      res.json(await ownerSnapshot(p.eventId, p.eventUrl));
    } catch (err) {
      res.json({ blocked: false, error: err.message });
    }
  });

  const server = app.listen(PROXY_PORT, "127.0.0.1", () => {
    log(`🌐 Proxy hazır: ${PROXY_BASE_URL} (health: /health)`);
  });
  server.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      warn(`Port ${PROXY_PORT} kullanımda — başka bir Fansale process'i çalışıyor olabilir. Proxy başlatılmadı.`);
      return;
    }
    warn(`Proxy hatası: ${err.message}`);
  });
}

/**
 * Bu process'i Fansale tarayıcısının sahibi yapar ve diğer process'ler için proxy'yi açar.
 * Onay beklemez (ENTER yok): scheduler hemen başlar, challenge çıkarsa pencere öne gelir.
 *
 * @param {object} [opts]
 * @param {boolean} [opts.visible] - Pencere ekranda açılsın mı (Fansale lane'i tek başına çalışırken true)
 * @param {boolean} [opts.prelaunch] - Tarayıcı hemen açılsın mı (false → ilk sorguda açılır)
 */
export function startFansaleOwner({ visible = false, prelaunch = false } = {}) {
  if (isOwner) return;
  isOwner = true;
  setFansaleWindowVisible(visible);
  startProxyServer();

  if (prelaunch) {
    exclusive(async () => {
      const page = await getFansaleBrowserPage();
      await page.goto(HOME_URL, { waitUntil: "domcontentloaded", timeout: 45000 }).catch((err) => {
        warn(`Ana sayfa yüklenemedi: ${err.message}`);
      });
      log("✅ Tarayıcı hazır. Challenge görürseniz Chrome penceresinden çözebilirsiniz; scheduler beklemeden çalışır.");
    }).catch((err) => warn(`Tarayıcı başlatılamadı: ${err.message}`));
  }
}

// ── Tüketici API'si (sahip → doğrudan, diğerleri → proxy) ─────────────

async function viaProxy(path, payload, timeoutMs) {
  try {
    const res = await axios.post(`${PROXY_BASE_URL}${path}`, payload, { timeout: timeoutMs, proxy: false });
    return res.data;
  } catch (err) {
    if (err.code === "ECONNREFUSED" || err.code === "ECONNRESET") {
      throw new Error(
        `FANSALE_HARVESTER_DOWN: Fansale scheduler'ına bağlanılamadı (localhost:${PROXY_PORT}). Fansale lane'i çalışmıyor olabilir.`
      );
    }
    throw new Error(`Fansale proxy hatası: ${err.response?.data?.message || err.message}`);
  }
}

/**
 * Etkinliğin teklif listesi.
 * @returns {Promise<{kind: "ok", data: object} | {kind: "block", retryInSec: number, message: string} | {kind: "error", message: string}>}
 */
export function fansaleOffers(eventId, eventUrl) {
  return isOwner ? ownerOffers(eventId, eventUrl) : viaProxy("/offers", { eventId, eventUrl }, 120000);
}

/**
 * Etkinlik sayfasından bilgi + koltuk haritası ayarı + teklifler (manifest ve etkinlik bilgisi için).
 * @returns {Promise<{blocked: boolean, metadata?: object|null, seatmapConfig?: object|null, offers?: Array|null, message?: string}>}
 */
export function fansaleSnapshot(eventId, eventUrl) {
  return isOwner ? ownerSnapshot(eventId, eventUrl) : viaProxy("/snapshot", { eventId, eventUrl }, 120000);
}
