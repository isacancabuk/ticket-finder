import { connect } from "puppeteer-real-browser";
import axios from "axios";
import fs from "fs";
import path from "path";
import { exec } from "child_process";
import { fileURLToPath } from "url";
import prisma from "../../prisma.js";
import { clearCrashState, killStaleProfileChrome } from "../../shared/puppeteerProfile.js";
import {
  TM_COOKIE_DOMAINS,
  TM_SIX_HOUR_DOMAINS,
  decodeTmptInfo,
  getTmCookie,
  getTmCookiesHealthReport,
  syncTmCookiesFromDisk,
  writeTmCookiesToEnv,
} from "./tmCookieStore.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = path.resolve(__dirname, "../../..");
const ISOLATED_SESSION_DIR = path.join(BACKEND_DIR, "tm-primary-session-puppeteer");
const LOCK_FILE_PATH = path.join(BACKEND_DIR, ".tm-primary-harvest.lock");
const STATE_FILE_PATH = path.join(BACKEND_DIR, ".tm-cookie-state.json");

// ── Zamanlama ve Eşik Sabitleri ──────────────────────────────────────
// tmpt v2 ömrü ~6 saat (360 dk). 5 saati (300 dk) dolduran cookie proaktif yenilenir.
export const TM_COOKIE_PROACTIVE_MAX_AGE_MS =
  (Number(process.env.TM_COOKIE_MAX_AGE_MIN) || 300) * 60 * 1000;
// Kesin ölüm sınırı (~6 saat = 355 dk): bu yaşı geçmiş cookie ile scheduler hiç istek atmaz, önce yenilemeyi bekler
export const TM_COOKIE_HARD_EXPIRED_AGE_MS = 355 * 60 * 1000;
// Bir yenileme başladığında yaşı 4.5 saati (270 dk) geçmiş diğer EU/UK cookie'leri de aynı turda tazelenir
// (Henüz taze olan <4.5sa cookie'lere DOKUNULMAZ; gereksiz site açılımı önlenir)
const BATCH_SYNC_AGE_MS = 270 * 60 * 1000;
// Tek bir Chrome oturumunda art arda açılacak maksimum domain sayısı (anti-bot hız sınırını aşmamak için)
const MAX_DOMAINS_PER_BROWSER_RUN = 4;
// Domain geçişleri arasında insan benzeri bekleme süresi (ms)
const DOMAIN_NAV_DELAY_MIN_MS = 6000;
const DOMAIN_NAV_DELAY_MAX_MS = 9000;
// Ardışık kaç 403 (dynamic_block / block) alındığında otomatik harvest tetiklensin
const CONSECUTIVE_403_THRESHOLD = Number(process.env.TM_403_HARVEST_THRESHOLD) || 3;
// Tüm domain'ler güncelse minimum tekrar kontrol aralığı
const MIN_HARVEST_INTERVAL_MS = 2 * 60 * 1000;
// Başarısız / Paused harvest sonrası bekleme (IP'yi dinlendirme süresi)
const FAILURE_COOLDOWN_MS = 3 * 60 * 1000;
// Lock dosyası maksimum geçerlilik süresi (öksüz kilit koruması)
const MAX_LOCK_AGE_MS = 10 * 60 * 1000;
// Scheduler içinde periyodik sağlık kontrolü aralığı
const MONITOR_INTERVAL_MS = 2 * 60 * 1000;

const DOMAIN_CONFIG = {
  DE: {
    type: "eu",
    tld: "de",
    region: "DE",
    fallbackEvents: [
      { eventId: "1907186306", url: "https://www.ticketmaster.de/event/fall-out-boy-twilight-of-the-punks-tickets/1907186306?language=en-us" },
      { eventId: "488042471", url: "https://www.ticketmaster.de/event/noah-kahan-the-great-divide-tour-tickets/488042471?language=en-us" },
    ],
  },
  ES: {
    type: "eu",
    tld: "es",
    region: "ES",
    ticketSelectionFallback: true,
    fallbackEvents: [
      { eventId: "1441158375", url: "https://www.ticketmaster.es/event/muse-the-wow-signal-europa-tour-entradas/1441158375?language=en-us" },
    ],
  },
  NL: {
    type: "eu",
    tld: "nl",
    region: "NL",
    fallbackEvents: [
      { eventId: "932555362", url: "https://www.ticketmaster.nl/event/rush-fifty-something-tickets/932555362?language=en-us" },
      { eventId: "1280221009", url: "https://www.ticketmaster.nl/event/olivia-rodrigo-the-unraveled-tour-tickets/1280221009" },
      { eventId: "100580615", url: "https://www.ticketmaster.nl/event/u2-the-greatest-show-on-earth-world-tour-tickets/100580615?language=en-us" },
    ],
  },
  PL: {
    type: "eu",
    tld: "pl",
    region: "PL",
    fallbackEvents: [
      { eventId: "1755857939", url: "https://www.ticketmaster.pl/event/eric-clapton-bilety/1755857939?language=en-us" },
      { eventId: "712885958", url: "https://www.ticketmaster.pl/event/nicole-scherzinger-bilety/712885958?language=en-us" },
      { eventId: "325258569", url: "https://www.ticketmaster.pl/event/meshuggah-the-forty-year-anomaly-w-periphery--vildhjarta-bilety/325258569?language=en-us" },
    ],
  },
  BE: {
    type: "eu",
    tld: "be",
    region: "BE",
    ticketSelectionFallback: true,
    fallbackEvents: [
      { eventId: "1526392094", url: "https://www.ticketmaster.be/event/fall-out-boy-twilight-of-the-punks-tickets/1526392094" },
    ],
  },
  SE: {
    type: "eu",
    tld: "se",
    region: "SE",
    fallbackEvents: [
      { eventId: "1852040169", url: "https://www.ticketmaster.se/event/u2-the-greatest-show-on-earth-world-tour-biljetter/1852040169" },
      { eventId: "2084373550", url: "https://www.ticketmaster.se/event/olivia-rodrigo-the-unraveled-tour-platinumbiljetter-biljetter/2084373550" },
    ],
  },
  CH: {
    type: "eu",
    tld: "ch",
    region: "CH",
    ticketSelectionFallback: true,
    fallbackEvents: [
      { eventId: "1727051108", url: "https://www.ticketmaster.ch/event/ricky-gervais-legend-tickets/1727051108?language=en-us" },
    ],
  },
  AT: {
    type: "eu",
    tld: "at",
    region: "AT",
    fallbackEvents: [
      { eventId: "1808951782", url: "https://www.ticketmaster.at/event/stray-kids-world-tour-run-it-vienna-tickets/1808951782?language=en-us" },
      { eventId: "163678068", url: "https://www.ticketmaster.at/event/levin-liam-pech-tour-2027-tickets/163678068?language=en-us" },
    ],
  },
  DK: {
    type: "eu",
    tld: "dk",
    region: "DK",
    fallbackEvents: [
      { eventId: "1439148528", url: "https://www.ticketmaster.dk/event/bryan-adams-roll-with-the-punches-billetter/1439148528" },
    ],
  },
  CZ: {
    type: "eu",
    tld: "cz",
    region: "CZ",
    fallbackEvents: [
      { eventId: "1569048042", url: "https://www.ticketmaster.cz/event/scorpions-vstupenky/1569048042?language=en-us" },
    ],
  },
  AE: {
    type: "eu",
    tld: "ae",
    region: "AE",
    fallbackEvents: [
      { eventId: "1752811338", url: "https://www.ticketmaster.ae/event/ludovico-einaudi--uae-national-orchestra-tickets/1752811338" },
    ],
  },
  FI: {
    type: "eu",
    tld: "fi",
    region: "FI",
    fallbackEvents: [
      { eventId: "1285662456", url: "https://www.ticketmaster.fi/event/pitbull-im-back-lippuja/1285662456" },
    ],
  },
  UK: {
    type: "qp",
    tld: "co.uk",
    host: "www.ticketmaster.co.uk",
    pub: "pubapi.ticketmaster.co.uk",
    fallbackEvents: [
      { eventId: "360065667A811BF7", url: "https://www.ticketmaster.co.uk/fall-out-boy-twilight-of-the-glasgow-30-05-2027/event/360065667A811BF7" },
    ],
  },
  AU: {
    type: "qp",
    tld: "com.au",
    host: "www.ticketmaster.com.au",
    pub: "pubapi.ticketmaster.com",
    fallbackEvents: [
      { eventId: "250065036F1C0E53", url: "https://www.ticketmaster.com.au/guns-n-roses-world-tour-2026-townsville-02-12-2026/event/250065036F1C0E53" },
    ],
  },
  MX: {
    type: "qp",
    tld: "com.mx",
    host: "www.ticketmaster.com.mx",
    pub: "pubapi.ticketmaster.com.mx",
    fallbackEvents: [
      { eventId: "14006549B9C6C87F", url: "https://www.ticketmaster.com.mx/u2-the-greatest-show-on-earth-ciudad-de-mexico-23-02-2027/event/14006549B9C6C87F" },
    ],
  },
};

let activeLocalHarvestPromise = null;
let monitorStarted = false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Cross-Process State & Lock Helpers ───────────────────────────────

function isPidAlive(pid) {
  if (!pid || typeof pid !== "number") return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readSharedState() {
  try {
    if (fs.existsSync(STATE_FILE_PATH)) {
      return JSON.parse(fs.readFileSync(STATE_FILE_PATH, "utf-8"));
    }
  } catch {}
  return {
    lastSuccessAt: 0,
    lastFailureAt: 0,
    globalConsecutive403s: 0,
    domainConsecutive403s: {},
    updatedAt: null,
  };
}

function writeSharedState(patch) {
  try {
    const current = readSharedState();
    const next = {
      ...current,
      ...patch,
      domainConsecutive403s: {
        ...(current.domainConsecutive403s || {}),
        ...(patch.domainConsecutive403s || {}),
      },
      updatedAt: new Date().toISOString(),
    };
    const tmp = `${STATE_FILE_PATH}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), "utf-8");
    fs.renameSync(tmp, STATE_FILE_PATH);
    return next;
  } catch {
    return readSharedState();
  }
}

function readLockFile() {
  try {
    if (!fs.existsSync(LOCK_FILE_PATH)) return null;
    const data = JSON.parse(fs.readFileSync(LOCK_FILE_PATH, "utf-8"));
    const age = Date.now() - (data.startedAt || 0);
    if (age > MAX_LOCK_AGE_MS || !isPidAlive(data.pid)) {
      try {
        fs.unlinkSync(LOCK_FILE_PATH);
      } catch {}
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

function acquireCrossProcessLock(lane, reason) {
  // Önce bayat kilit varsa temizle
  const existing = readLockFile();
  if (existing) return { acquired: false, holder: existing };

  try {
    const fd = fs.openSync(LOCK_FILE_PATH, "wx");
    const payload = {
      pid: process.pid,
      lane: lane || process.env.RUN_MODE || "unknown",
      startedAt: Date.now(),
      reason: reason || "",
    };
    fs.writeFileSync(fd, JSON.stringify(payload, null, 2), "utf-8");
    fs.closeSync(fd);
    return { acquired: true, holder: payload };
  } catch {
    return { acquired: false, holder: readLockFile() };
  }
}

function releaseCrossProcessLock() {
  try {
    if (!fs.existsSync(LOCK_FILE_PATH)) return;
    const data = JSON.parse(fs.readFileSync(LOCK_FILE_PATH, "utf-8"));
    if (data.pid === process.pid) {
      fs.unlinkSync(LOCK_FILE_PATH);
    }
  } catch {
    try {
      fs.unlinkSync(LOCK_FILE_PATH);
    } catch {}
  }
}

async function waitForOtherProcessLock() {
  const start = Date.now();
  while (Date.now() - start < MAX_LOCK_AGE_MS) {
    const holder = readLockFile();
    if (!holder) break;
    await sleep(2000);
  }
  syncTmCookiesFromDisk({ force: true, silent: false });
}

// ── macOS Pencere Odak Koruyucu ──────────────────────────────────────

function getFrontmostApp() {
  return new Promise((resolve) => {
    exec(
      `osascript -e 'tell application "System Events" to get name of first application process whose frontmost is true'`,
      (err, stdout) => resolve(err ? null : stdout.trim() || null)
    );
  });
}

function restoreFocusOnMac(previousApp) {
  if (!previousApp) return;
  exec(
    `osascript -e 'tell application "System Events" to set frontmost of process "${previousApp}" to true'`,
    () => {}
  );
}

/**
 * Şu anda herhangi bir process'in cookie harvest kilidini tutup tutmadığını döndürür.
 */
export function isTmHarvestInProgress() {
  return Boolean(readLockFile());
}

/**
 * Aktif bir harvest kilidi varsa bitmesini bekler ve güncel PrimaryCookies.env'yi yükler.
 */
export async function waitForActiveTmHarvest() {
  if (readLockFile()) {
    await waitForOtherProcessLock();
    return true;
  }
  syncTmCookiesFromDisk();
  return false;
}

// ── Canlı HTTP Doğrulama (axios ile gerçekten çalıştığını kanıtla) ───

/**
 * Verilen cookie string'in ilgili domain API'sinde gerçekten 200 döndüğünü doğrular.
 */
export async function verifyDomainCookieLive(domain, cookieStr, customEventId = null) {
  const cfg = DOMAIN_CONFIG[domain];
  if (!cfg) return { ok: false, status: null, error: "Unsupported domain" };

  const cookie = cookieStr ?? getTmCookie(domain);
  const info = decodeTmptInfo(cookie);
  if (!cookie || !info.hasTmpt) {
    return { ok: false, status: null, info, error: "Cookie veya tmpt eksik" };
  }

  const eventId = customEventId || cfg.fallbackEvents[0]?.eventId;
  if (!eventId) return { ok: false, status: null, info, error: "Test eventId yok" };

  try {
    if (cfg.type === "eu") {
      const headers = {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
        Accept: "application/json, text/plain, */*",
        Referer: `https://www.ticketmaster.${cfg.tld}/`,
        Origin: `https://www.ticketmaster.${cfg.tld}`,
        Cookie: cookie,
      };
      const av = await axios.get(
        `https://availability.ticketmaster.${cfg.tld}/api/v2/TM_${cfg.region}/availability/${eventId}?subChannelId=1`,
        { headers, timeout: 10000, validateStatus: () => true }
      );

      let availOk =
        av.status === 200 &&
        Array.isArray(av.data?.groups) &&
        av.data?.response !== "block" &&
        av.data?.response !== "dynamic_block";

      if (!availOk && cfg.ticketSelectionFallback && av.status !== 403) {
        const ts = await axios.get(
          `https://availability.ticketmaster.${cfg.tld}/api/ticketselection/${eventId}?subChannelId=1`,
          { headers, timeout: 10000, validateStatus: () => true }
        );
        if (ts.status === 200 && Array.isArray(ts.data?.ticketTypes)) {
          availOk = true;
        }
      }

      return { ok: availOk, status: av.status, info };
    } else {
      const headers = {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
        Accept: "application/json, text/plain, */*",
        Referer: `https://${cfg.host}/`,
        Origin: `https://${cfg.host}`,
        Cookie: cookie,
      };
      const qp = await axios.get(
        `https://${cfg.host}/api/quickpicks/${eventId}/list?sort=best&offset=0&qty=1&defaultToOne=true&promoted=primary&primary=true&resale=true`,
        { headers, timeout: 10000, validateStatus: () => true }
      );
      const ok = qp.status === 200 && typeof qp.data?.total === "number";
      return { ok, status: qp.status, info };
    }
  } catch (err) {
    return { ok: false, status: null, info, error: err.message };
  }
}

/**
 * Yenilenmesi gereken domain'leri belirler.
 * ÖNEMLİ:
 * - Yaşı zaten >= 5 saat (veya tmpt eksik) olan ölü cookie'lerle gereksiz yere canlı API'ye
 *   istek atıp IP'ye 403 damgası vurdurmaz; doğrudan yenileme listesine alır.
 * - Yaşı < 4.5 saat olan ve 403 hatası bildirmemiş taze cookie'lere (örn. az önce yenilenmiş
 *   DE, ES, NL, PL, BE) DOKUNMAZ; Chrome'da tekrar açmaz.
 */
async function determineDomainsToHarvest({ force = false } = {}) {
  syncTmCookiesFromDisk();
  const state = readSharedState();
  const forceAll = process.env.FORCE_ALL_TM_COOKIES === "true";

  const domainsToHarvest = [];

  for (const domain of TM_COOKIE_DOMAINS) {
    const cookie = getTmCookie(domain);
    const info = decodeTmptInfo(cookie);
    const isSixHourDomain = TM_SIX_HOUR_DOMAINS.includes(domain);
    const ageMs = info.ageMs ?? Infinity;
    const recent403s = state.domainConsecutive403s?.[domain] || 0;

    // 1. Cookie veya tmpt hiç yoksa doğrudan yenile
    if (!cookie || !info.hasTmpt) {
      domainsToHarvest.push(domain);
      continue;
    }

    // 2. FORCE_ALL_TM_COOKIES=true ise hepsini yenile
    if (forceAll) {
      domainsToHarvest.push(domain);
      continue;
    }

    // 3. EU/UK 6 saatlik domain'lerde yaş >= 4.5 saat (BATCH_SYNC_AGE_MS) ise canlı 403 isteği
    //    atmadan doğrudan yenileme listesine ekle (IP'yi 403 ile yorma)
    if (isSixHourDomain && ageMs >= BATCH_SYNC_AGE_MS) {
      domainsToHarvest.push(domain);
      continue;
    }

    // 4. EU/UK domain henüz tazeyse (< 4.5 saat) ve ardışık 403 hatası yoksa (ve force değilse) DOKUNMA
    if (isSixHourDomain && ageMs < BATCH_SYNC_AGE_MS && recent403s === 0 && !force) {
      continue;
    }

    // 5. Şüpheli (403 almış taze cookie), MX veya manuel RUN_MODE=tm_cookie kontrolü:
    //    Paralel burst yerine sırayla nazikçe kontrol et; 200 dönüyorsa Chrome'da açma!
    if (!isSixHourDomain && recent403s === 0 && !force) {
      continue;
    }

    const live = await verifyDomainCookieLive(domain, cookie);
    if (!live.ok) {
      domainsToHarvest.push(domain);
    }
    await sleep(300);
  }

  return { domainsToHarvest };
}

// ── Aday Etkinlik Seçimi (DB + Fallback + Ana Sayfa Keşfi) ──────────

async function getCandidateEventsForDomain(domain) {
  const cfg = DOMAIN_CONFIG[domain];
  const candidates = [];
  const seenIds = new Set();

  // 1. Veritabanındaki aktif sorgulardan en son kontrol edilen etkinlikler
  try {
    const dbQueries = await prisma.query.findMany({
      where: {
        domain,
        site: "TICKETMASTER",
        status: { notIn: ["STOPPED", "PURCHASED"] },
      },
      orderBy: [{ isAvailable: "desc" }, { lastCheckedAt: "desc" }],
      take: 8,
      select: { eventId: true, eventUrl: true },
    });
    for (const q of dbQueries) {
      if (q.eventId && q.eventUrl && !seenIds.has(q.eventId)) {
        seenIds.add(q.eventId);
        candidates.push({ eventId: q.eventId, url: q.eventUrl, source: "db" });
      }
    }
  } catch {
    // DB erişilemezse fallback listesi kullanılır
  }

  // 2. Doğrulanmış sabit fallback etkinlikleri
  for (const fb of cfg.fallbackEvents || []) {
    if (!seenIds.has(fb.eventId)) {
      seenIds.add(fb.eventId);
      candidates.push({ ...fb, source: "fallback" });
    }
  }

  return candidates;
}

/**
 * Sayfada Ticketmaster'ın "Your Browsing Activity Has Been Paused" / "Pardon Our Interruption"
 * hız sınırı ekranının çıkıp çıkmadığını kontrol eder.
 */
async function isBrowsingPausedInPage(page) {
  return page
    .evaluate(() => {
      const title = (document.title || "").toLowerCase();
      const bodyText = (document.body?.innerText || "").slice(0, 1500).toLowerCase();
      return (
        bodyText.includes("your browsing activity has been paused") ||
        bodyText.includes("detected unusual behaviour") ||
        bodyText.includes("detected unusual behavior") ||
        bodyText.includes("pardon our interruption") ||
        title.includes("pardon our interruption")
      );
    })
    .catch(() => false);
}

/**
 * Tek bir domain için açık Chrome sekmesinde yeni cookie yakalar ve canlı doğrular.
 * @returns {Promise<{ cookie: string|null, paused: boolean }>}
 */
async function harvestDomainInPage(page, cdp, domain) {
  const cfg = DOMAIN_CONFIG[domain];
  const candidates = await getCandidateEventsForDomain(domain);

  // Önceki domain'den kalan TÜM çerezleri (.ticketmaster.com, BID, eps_sid, OneTrust vb.)
  // tarayıcıdan tamamen temizle ki Ticketmaster ülke geçişlerini tek bir bot oturumu olarak ilişkilendirmesin.
  await cdp.send("Network.clearBrowserCookies").catch(() => {});

  let capturedWireCookie = null;
  let targetApi200Seen = false;
  const reqIdToUrl = new Map();
  const reqIdToExtraCookie = new Map();

  const isTargetApiUrl = (url) => {
    if (!url) return false;
    if (cfg.type === "eu") {
      return (
        url.includes(`availability.ticketmaster.${cfg.tld}/api/v2/TM_${cfg.region}/availability/`) ||
        url.includes(`availability.ticketmaster.${cfg.tld}/api/ticketselection/`)
      );
    }
    return url.includes(`${cfg.host}/api/quickpicks/`);
  };

  const onRequestWillBeSent = (params) => {
    if (isTargetApiUrl(params.request?.url)) {
      reqIdToUrl.set(params.requestId, params.request.url);
    }
  };

  const onRequestExtraInfo = (params) => {
    const cookieHeader = params.headers?.cookie || params.headers?.Cookie;
    if (cookieHeader && cookieHeader.includes("tmpt=")) {
      reqIdToExtraCookie.set(params.requestId, cookieHeader);
      if (reqIdToUrl.has(params.requestId)) {
        capturedWireCookie = cookieHeader;
      }
    }
  };

  const onResponseReceived = (params) => {
    const url = params.response?.url || reqIdToUrl.get(params.requestId) || "";
    if (isTargetApiUrl(url) && params.response?.status === 200) {
      targetApi200Seen = true;
      const wireCookie = reqIdToExtraCookie.get(params.requestId);
      if (wireCookie) capturedWireCookie = wireCookie;
    }
  };

  cdp.on("Network.requestWillBeSent", onRequestWillBeSent);
  cdp.on("Network.requestWillBeSentExtraInfo", onRequestExtraInfo);
  cdp.on("Network.responseReceived", onResponseReceived);

  try {
    for (const candidate of candidates.slice(0, 2)) {
      capturedWireCookie = null;
      targetApi200Seen = false;

      console.log(`[tm-harvester]   🌐 [${domain}] Açılıyor (${candidate.source}): ${candidate.url}`);
      await page.goto(candidate.url, { waitUntil: "domcontentloaded", timeout: 35000 }).catch(() => {});

      const deadline = Date.now() + 16000;
      let consentClicked = false;

      while (Date.now() < deadline) {
        await sleep(1200);

        // "Your Browsing Activity Has Been Paused" ekranı çıktıysa daha fazla sayfa açıp IP'yi yorma!
        if (await isBrowsingPausedInPage(page)) {
          console.warn(
            `[tm-harvester]   🛑 [${domain}] Ticketmaster "Your Browsing Activity Has Been Paused" ekranı algılandı! Tarayıcı zorlanmadan kapatılıyor (cooldown sonrası kalan domain'ler devam edecek).`
          );
          return { cookie: null, paused: true };
        }

        const currentUrl = page.url();
        // Queue-it bekleme odasına düştüyse bu etkinliği atla, sıradaki adaya geç
        if (/queues\.ticketmaster\.|smartqueue|queue-it/i.test(currentUrl)) {
          console.warn(`[tm-harvester]   ⏭️ [${domain}] Etkinlik (${candidate.eventId}) kuyrukta, sonraki adaya geçiliyor...`);
          break;
        }

        if (!consentClicked) {
          consentClicked = await page
            .evaluate(() => {
              const btn = document.querySelector("#onetrust-accept-btn-handler");
              if (btn && btn.offsetParent !== null) {
                btn.click();
                return true;
              }
              return false;
            })
            .catch(() => false);
        }

        // CDP üzerinden bu domain'e ait tüm cookie'leri kontrol et
        const { cookies } = await cdp.send("Network.getAllCookies").catch(() => ({ cookies: [] }));
        const domainCookies = cookies.filter((c) =>
          (c.domain || "").replace(/^\./, "").endsWith(`ticketmaster.${cfg.tld}`)
        );
        const cdpCookieStr = domainCookies.map((c) => `${c.name}=${c.value}`).join("; ");

        const bestCookie =
          capturedWireCookie && capturedWireCookie.includes("tmpt=")
            ? capturedWireCookie
            : cdpCookieStr;

        const info = decodeTmptInfo(bestCookie);
        if (info.hasTmpt && (targetApi200Seen || (info.ageMin != null && info.ageMin <= 5))) {
          // Canlı axios doğrulaması yap
          const check = await verifyDomainCookieLive(domain, bestCookie, candidate.eventId);
          if (check.ok) {
            console.log(
              `[tm-harvester]   ✅ [${domain}] Yeni cookie doğrulandı — tmpt=#${info.shortId} (yaş: ${info.ageMin ?? 0}dk, HTTP ${check.status})`
            );
            return { cookie: bestCookie, paused: false };
          }
        }
      }
    }

    console.warn(`[tm-harvester]   ❌ [${domain}] Geçerli yeni cookie alınamadı`);
    return { cookie: null, paused: false };
  } finally {
    cdp.off("Network.requestWillBeSent", onRequestWillBeSent);
    cdp.off("Network.requestWillBeSentExtraInfo", onRequestExtraInfo);
    cdp.off("Network.responseReceived", onResponseReceived);
  }
}

/**
 * Tek bir Chrome dalgasında (maksimum 4 domain) aralarında 6-9sn bekleyerek ve
 * her domain öncesi tarayıcı çerezlerini sıfırlayarak yeni cookie toplar.
 */
async function runSingleWaveBrowserHarvest(waveDomains) {
  await killStaleProfileChrome(ISOLATED_SESSION_DIR, "[tm-harvester]");
  clearCrashState(ISOLATED_SESSION_DIR);
  const previousApp = await getFrontmostApp();

  const { browser, page } = await connect({
    headless: false,
    turnstile: false,
    args: [
      "--test-type",
      "--hide-crash-restore-bubble",
      "--disable-session-crashed-bubble",
      `--user-data-dir=${ISOLATED_SESSION_DIR}`,
      "--window-position=1350,650",
      "--window-size=520,400",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
    ],
  });

  setTimeout(() => restoreFocusOnMac(previousApp), 750);
  setTimeout(() => restoreFocusOnMac(previousApp), 2200);

  const harvested = {};
  let hitPauseScreen = false;

  try {
    const cdp = await page.target().createCDPSession();
    await cdp.send("Network.enable");

    for (let i = 0; i < waveDomains.length; i++) {
      const domain = waveDomains[i];

      // Ardışık site açılımlarının anti-bot ("Browsing Activity Paused") tetiklememesi için
      // domain'ler arasında about:blank üzerinde 6-9 saniye insan benzeri bekleme yap.
      if (i > 0) {
        const waitMs =
          DOMAIN_NAV_DELAY_MIN_MS +
          Math.floor(Math.random() * (DOMAIN_NAV_DELAY_MAX_MS - DOMAIN_NAV_DELAY_MIN_MS));
        console.log(
          `[tm-harvester]   ⏳ Art arda açılım engeline takılmamak için ${ (waitMs / 1000).toFixed(1) }sn bekleniyor (sonraki: ${domain})...`
        );
        await page.goto("about:blank").catch(() => {});
        await sleep(waitMs);
      }

      try {
        const { cookie: freshCookie, paused } = await harvestDomainInPage(page, cdp, domain);
        if (freshCookie) {
          harvested[domain] = freshCookie;
          // Her başarılı domain sonrası hemen PrimaryCookies.env'ye yaz (kısmi başarı kaybolmasın)
          writeTmCookiesToEnv({ [domain]: freshCookie });
          writeSharedState({
            domainConsecutive403s: { [domain]: 0 },
          });
        }
        if (paused) {
          hitPauseScreen = true;
          break;
        }
      } catch (err) {
        console.warn(`[tm-harvester]   ⚠️ [${domain}] Harvest hatası: ${err.message}`);
      }
    }
  } finally {
    await browser.close().catch(() => {});
  }

  return { harvested, hitPauseScreen };
}

/**
 * Hedef domain'leri güvenli dalgalar (maksimum 4'erli gruplar + aralarında 12sn mola)
 * halinde toplar; herhangi bir adımda "Browsing Activity Paused" görülürse hemen durup
 * cooldown'a geçer.
 */
async function runBatchBrowserHarvest(domainsToHarvest) {
  const start = Date.now();
  console.log(
    `[tm-harvester] 🚀 Güvenli aralıklı toplu cookie yenileme başlıyor (${domainsToHarvest.length} domain): [${domainsToHarvest.join(", ")}]`
  );

  const allHarvested = {};
  let paused = false;

  for (let offset = 0; offset < domainsToHarvest.length; offset += MAX_DOMAINS_PER_BROWSER_RUN) {
    const wave = domainsToHarvest.slice(offset, offset + MAX_DOMAINS_PER_BROWSER_RUN);
    if (offset > 0) {
      console.log(
        `[tm-harvester] ⏸️ İlk ${offset} domain tamamlandı — sonraki grup ([${wave.join(", ")}]) öncesi tarayıcı oturumu 12sn dinlendiriliyor...`
      );
      await sleep(12000);
    }

    const { harvested, hitPauseScreen } = await runSingleWaveBrowserHarvest(wave);
    Object.assign(allHarvested, harvested);

    if (hitPauseScreen) {
      paused = true;
      break;
    }
  }

  const count = Object.keys(allHarvested).length;
  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  console.log(
    `[tm-harvester] 🎉 Toplu cookie yenileme turu bitti (${count}/${domainsToHarvest.length} domain yenilendi, ${elapsed}s${paused ? ", PAUSE_SCREEN_ALGILANDI" : ""})`
  );

  return {
    allSucceeded: !paused && count === domainsToHarvest.length,
    anySucceeded: count > 0,
    paused,
    harvestedCount: count,
    totalCount: domainsToHarvest.length,
  };
}

// ── Dışa Açık Koordinasyon Fonksiyonları ──────────────────────────────

/**
 * Tüm sistemler için merkezi cookie yenileme giriş noktası.
 * - Cross-process kilit (.tm-primary-harvest.lock) sayesinde 6 lane aynı anda tetiklese bile
 *   yalnızca TEK BİR Chrome açılır; diğer lane'ler kilidin bitmesini bekleyip yeni
 *   PrimaryCookies.env dosyasını diskten yükler.
 */
export async function refreshPrimaryTmCookies({
  reason = "otomatik kontrol",
  lane = process.env.RUN_MODE || "all",
  force = false,
} = {}) {
  if (activeLocalHarvestPromise) {
    return activeLocalHarvestPromise;
  }

  // Önce diskte yeni bir güncelleme var mı kontrol et
  syncTmCookiesFromDisk();

  if (!force) {
    const state = readSharedState();
    const sinceFailure = Date.now() - (state.lastFailureAt || 0);
    if (sinceFailure < FAILURE_COOLDOWN_MS) {
      const remainSec = Math.ceil((FAILURE_COOLDOWN_MS - sinceFailure) / 1000);
      console.log(
        `[tm-harvester] ⏳ Son deneme sonrası IP dinlendirme (cooldown) aktif (${remainSec}sn kaldı) — yeni Chrome açılmıyor.`
      );
      return false;
    }
    const { expiredDomains } = getTmCookiesHealthReport(TM_COOKIE_PROACTIVE_MAX_AGE_MS);
    const sinceSuccess = Date.now() - (state.lastSuccessAt || 0);
    if (expiredDomains.length === 0 && sinceSuccess < MIN_HARVEST_INTERVAL_MS) {
      return true;
    }
  }

  const lock = acquireCrossProcessLock(lane, reason);
  if (!lock.acquired) {
    console.log(
      `[tm-harvester] 🔒 Cookie yenileme zaten '${lock.holder?.lane || "başka"}' lane'inde (pid ${lock.holder?.pid}) çalışıyor — yeni Chrome açılmıyor, tamamlanması bekleniyor...`
    );
    await waitForOtherProcessLock();
    return true;
  }

  activeLocalHarvestPromise = (async () => {
    try {
      const { domainsToHarvest } = await determineDomainsToHarvest({ force });
      if (domainsToHarvest.length === 0) {
        console.log(`[tm-harvester] ✅ Tüm Primary TM cookie'leri güncel (${reason})`);
        writeSharedState({
          lastSuccessAt: Date.now(),
          globalConsecutive403s: 0,
          domainConsecutive403s: Object.fromEntries(TM_COOKIE_DOMAINS.map((d) => [d, 0])),
        });
        return true;
      }

      console.log(
        `[tm-harvester] 🔁 Cookie yenileme tetiklendi (${reason}) — sadece şu domain'ler yenilenecek: [${domainsToHarvest.join(", ")}]`
      );

      const result = await runBatchBrowserHarvest(domainsToHarvest);
      if (result.allSucceeded) {
        writeSharedState({
          lastSuccessAt: Date.now(),
          lastFailureAt: 0,
          globalConsecutive403s: 0,
          domainConsecutive403s: Object.fromEntries(TM_COOKIE_DOMAINS.map((d) => [d, 0])),
        });
      } else {
        // Kısmi başarı (örn. 5/8) veya Pause ekranı durumunda 3dk cooldown uygula ki
        // kalan domain'ler için IP dinlendikten sonra devam edilsin.
        writeSharedState({
          lastFailureAt: Date.now(),
          globalConsecutive403s: 0,
        });
      }
      return result.anySucceeded;
    } catch (err) {
      writeSharedState({ lastFailureAt: Date.now() });
      console.error(`[tm-harvester] ❌ Toplu cookie yenileme hatası: ${err.message}`);
      return false;
    } finally {
      releaseCrossProcessLock();
      activeLocalHarvestPromise = null;
    }
  })();

  return activeLocalHarvestPromise;
}

/**
 * Scheduler bir sorguyu çalıştırmadan HEMEN ÖNCE çağrılır:
 * 1. Başka bir lane şu an Chrome ile cookie topluyorsa, aynı anda API isteği atıp IP'yi
 *    yormamak için kilidin bitmesini bekler.
 * 2. Sorgunun çalışacağı domain'in cookie'si kesin ölüm sınırını (>= 5sa 55dk) geçmişse,
 *    ölü cookie ile 403 isteği atmak yerine önce cookie yenilemeyi tetikler; eğer cooldown
 *    nedeniyle henüz yenilenememişse false döndürerek scheduler'ın o tick'te istek atmasını engeller.
 */
export async function ensureTmCookiesReadyForQuery(domain, lane = "all") {
  if (!domain || !TM_COOKIE_DOMAINS.includes(domain)) return true;

  // 1. Aktif harvest varsa bitmesini bekle (harvest sırasında asla paralel API isteği atma)
  if (readLockFile()) {
    console.log(
      `[scheduler-${lane}] ⏳ Cookie yenileme işlemi devam ediyor — [${domain}] sorgusu yeni cookie'ler gelene kadar bekliyor...`
    );
    await waitForOtherProcessLock();
  } else {
    syncTmCookiesFromDisk();
  }

  // 2. EU/UK 6 saatlik domain'lerde cookie yaşı kesin sınırı (>= 5sa 55dk) geçtiyse ölü cookie ile istek atma
  if (TM_SIX_HOUR_DOMAINS.includes(domain)) {
    let info = decodeTmptInfo(getTmCookie(domain));
    if (!info.hasTmpt || (info.ageMs != null && info.ageMs >= TM_COOKIE_HARD_EXPIRED_AGE_MS)) {
      await refreshPrimaryTmCookies({
        lane,
        reason: `${domain} sorgu öncesi süresi dolmuş cookie (${info.ageMin ?? "?"}dk)`,
      });
      info = decodeTmptInfo(getTmCookie(domain));
      if (!info.hasTmpt || (info.ageMs != null && info.ageMs >= TM_COOKIE_HARD_EXPIRED_AGE_MS)) {
        console.warn(
          `[scheduler-${lane}] ⏸️ [${domain}] Cookie süresi dolmuş (${info.ageMin ?? "?"}dk) ve IP cooldown bekleniyor — 403 tetiklememek için bu tick atlanıyor.`
        );
        return false;
      }
    }
  }

  return true;
}

/**
 * Bir fetcher veya runQueryGroup 200 OK aldığında ardışık 403 sayacını sıfırlar.
 */
export function reportTmSuccess(domain) {
  if (!domain) return;
  const state = readSharedState();
  if ((state.domainConsecutive403s?.[domain] || 0) > 0 || (state.globalConsecutive403s || 0) > 0) {
    writeSharedState({
      globalConsecutive403s: 0,
      domainConsecutive403s: { [domain]: 0 },
    });
  }
}

/**
 * Bir fetcher veya runQueryGroup 403 (dynamic_block / block) aldığında çağrılır.
 * Ardışık 403 sayısı eşiğe (varsayılan 3) ulaştığında veya cookie yaşı 5 saati geçtiyse
 * tüm sistem için merkezi cookie yenilemeyi tetikler.
 */
export async function reportTmBlock(domain, detail = "403 block") {
  // Bu modülün yönetmediği domain'ler (ör. FR, IT, HU) yenileme akışını tetiklemez.
  if (!domain || !TM_COOKIE_DOMAINS.includes(domain)) return false;

  // Başka bir process az önce PrimaryCookies.env'yi güncellediyse hemen yükle
  if (syncTmCookiesFromDisk()) {
    return true;
  }

  // Eğer başka bir lane şu an harvest yapıyorsa onun bitmesini bekle
  if (readLockFile()) {
    await waitForOtherProcessLock();
    return true;
  }

  const state = readSharedState();
  const prevDomain = state.domainConsecutive403s?.[domain] || 0;
  const nextDomain = prevDomain + 1;
  const nextGlobal = (state.globalConsecutive403s || 0) + 1;

  writeSharedState({
    globalConsecutive403s: nextGlobal,
    domainConsecutive403s: { [domain]: nextDomain },
  });

  const info = decodeTmptInfo(getTmCookie(domain));
  const isStale = !info.hasTmpt || (info.ageMs != null && info.ageMs >= TM_COOKIE_PROACTIVE_MAX_AGE_MS);

  console.warn(
    `[tm-harvester] ⚠️ [${domain}] ${detail} — ardışık 403: domain=${nextDomain}/${CONSECUTIVE_403_THRESHOLD}, genel=${nextGlobal}/${CONSECUTIVE_403_THRESHOLD}, tmptYaş=${info.ageMin ?? "?"}dk`
  );

  if (isStale || nextDomain >= CONSECUTIVE_403_THRESHOLD || nextGlobal >= CONSECUTIVE_403_THRESHOLD) {
    return refreshPrimaryTmCookies({
      reason: isStale
        ? `${domain} 403 + tmpt süresi dolmuş (${info.ageMin ?? "?"}dk)`
        : `${domain} ardışık 403 eşiği aşıldı (${nextDomain})`,
    });
  }

  return false;
}

/**
 * Scheduler başlangıcında ve periyodik olarak (5 dakikada bir) cookie yaşlarını kontrol eder.
 * 5 saati dolduran cookie varsa 6. saatteki 403'ü beklemeden proaktif olarak tümünü yeniler.
 * 6 lane aynı anda başlasa bile lane bazlı küçük gecikme + dosya kilidi sayesinde çakışmaz.
 */
export function startTmCookieMonitor(lane = "all") {
  if (monitorStarted) return;
  const tmLanes = new Set(["all", "uk", "non-uk", "non_uk", "de", "es", "nl", "mx"]);
  if (!tmLanes.has(lane)) return;
  monitorStarted = true;

  // İlk yüklemede mevcut cookie durumunu logla
  syncTmCookiesFromDisk({ force: true, silent: false });

  // 6 lane aynı saniyede açıldığında kilit yarışını azaltmak için lane'e göre küçük başlangıç ofseti
  const staggerOffsets = { de: 2000, es: 4500, nl: 7000, "non-uk": 9500, uk: 12000, mx: 14500, all: 2000 };
  const initialDelay = staggerOffsets[lane] ?? 5000;

  const checkRoutine = async (triggerLabel) => {
    try {
      if (readLockFile()) return;
      const { expiredDomains } = getTmCookiesHealthReport(TM_COOKIE_PROACTIVE_MAX_AGE_MS);
      if (expiredDomains.length > 0) {
        await refreshPrimaryTmCookies({
          lane,
          reason: `${triggerLabel}: [${expiredDomains.join(", ")}] tmpt yaşı >= ${Math.round(TM_COOKIE_PROACTIVE_MAX_AGE_MS / 60000)}dk`,
        });
      }
    } catch (err) {
      console.warn(`[tm-harvester] Monitor kontrol uyarısı: ${err.message}`);
    }
  };

  setTimeout(() => checkRoutine("başlangıç yaş kontrolü"), initialDelay).unref?.();
  setInterval(() => checkRoutine("periyodik 5sa yaş kontrolü"), MONITOR_INTERVAL_MS).unref?.();
}
