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
// Bir yenileme başladığında yaşı 4 saati (240 dk) geçmiş diğer EU/UK cookie'leri de aynı turda tazelenir
const BATCH_SYNC_AGE_MS = 240 * 60 * 1000;
// Ardışık kaç 403 (dynamic_block / block) alındığında otomatik harvest tetiklensin
const CONSECUTIVE_403_THRESHOLD = Number(process.env.TM_403_HARVEST_THRESHOLD) || 3;
// Başarılı harvest sonrası minimum bekleme (aynı anda/art arda gereksiz Chrome açılmasını önler)
const MIN_HARVEST_INTERVAL_MS = 5 * 60 * 1000;
// Başarısız harvest sonrası bekleme
const FAILURE_COOLDOWN_MS = 3 * 60 * 1000;
// Lock dosyası maksimum geçerlilik süresi (öksüz kilit koruması)
const MAX_LOCK_AGE_MS = 10 * 60 * 1000;
// Scheduler içinde periyodik sağlık kontrolü aralığı
const MONITOR_INTERVAL_MS = 5 * 60 * 1000;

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
  UK: {
    type: "qp",
    tld: "co.uk",
    host: "www.ticketmaster.co.uk",
    pub: "pubapi.ticketmaster.co.uk",
    fallbackEvents: [
      { eventId: "360065667A811BF7", url: "https://www.ticketmaster.co.uk/fall-out-boy-twilight-of-the-glasgow-30-05-2027/event/360065667A811BF7" },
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
 * Tüm 9 domain için canlı doğrulama + yaş kontrolü yapar ve yenilenmesi gerekenleri belirler.
 */
async function determineDomainsToHarvest({ force = false } = {}) {
  syncTmCookiesFromDisk();
  const checks = await Promise.all(
    TM_COOKIE_DOMAINS.map(async (domain) => {
      const cookie = getTmCookie(domain);
      const live = await verifyDomainCookieLive(domain, cookie);
      return { domain, live };
    })
  );

  const brokenOrStale = [];
  for (const { domain, live } of checks) {
    const isSixHourDomain = TM_SIX_HOUR_DOMAINS.includes(domain);
    const ageMs = live.info?.ageMs ?? Infinity;
    const isStale = isSixHourDomain && ageMs >= TM_COOKIE_PROACTIVE_MAX_AGE_MS;

    if (!live.ok || isStale) {
      brokenOrStale.push(domain);
    }
  }

  // Eğer en az bir EU/UK cookie bozulduysa veya süresi dolduysa, 4 saati geçmiş diğer EU/UK
  // cookie'lerini de aynı turda yenile ki 6 saatlik sayaçları birlikte sıfırlansın.
  if (force || brokenOrStale.some((d) => TM_SIX_HOUR_DOMAINS.includes(d))) {
    const batchSet = new Set(brokenOrStale);
    for (const { domain, live } of checks) {
      if (TM_SIX_HOUR_DOMAINS.includes(domain)) {
        const ageMs = live.info?.ageMs ?? Infinity;
        if (force || !live.ok || ageMs >= BATCH_SYNC_AGE_MS) {
          batchSet.add(domain);
        }
      }
    }
    // Eğer tüm 8 EU/UK domain aynı anda sıfırlansın isteniyorsa (veya çoğu bozuksa) 8'ini de dahil et
    if (batchSet.size >= 1) {
      for (const d of TM_SIX_HOUR_DOMAINS) batchSet.add(d);
    }
    return {
      domainsToHarvest: [...batchSet],
      initialChecks: checks,
    };
  }

  return {
    domainsToHarvest: brokenOrStale,
    initialChecks: checks,
  };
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
 * Tek bir domain için açık Chrome sekmesinde yeni cookie yakalar ve canlı doğrular.
 */
async function harvestDomainInPage(page, cdp, domain) {
  const cfg = DOMAIN_CONFIG[domain];
  const candidates = await getCandidateEventsForDomain(domain);

  // Önce bu domain'in eski tmpt / SID / eps_sid çerezlerini tarayıcıdan sil ki
  // Ticketmaster edge katmanı taze f3 zaman damgalı yeni tmpt üretsin.
  for (const cookieName of ["tmpt", "SID", "eps_sid"]) {
    for (const dom of [`.ticketmaster.${cfg.tld}`, `www.ticketmaster.${cfg.tld}`, `availability.ticketmaster.${cfg.tld}`]) {
      await cdp.send("Network.deleteCookies", { name: cookieName, domain: dom }).catch(() => {});
    }
  }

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
    for (const candidate of candidates) {
      capturedWireCookie = null;
      targetApi200Seen = false;

      console.log(`[tm-harvester]   🌐 [${domain}] Açılıyor (${candidate.source}): ${candidate.url}`);
      await page.goto(candidate.url, { waitUntil: "domcontentloaded", timeout: 35000 }).catch(() => {});

      // Standart GDPR çerez banner'ı çıkarsa kabul et (anti-bot/captcha değil)
      const deadline = Date.now() + 18000;
      let consentClicked = false;

      while (Date.now() < deadline) {
        await sleep(1000);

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
            return bestCookie;
          }
        }
      }
    }

    // Tüm adaylar tükendiyse ana sayfadan rastgele bir /event/ linki bulup son kez dene
    const homeUrl = `https://www.ticketmaster.${cfg.tld}/`;
    console.log(`[tm-harvester]   🔎 [${domain}] Aday etkinliklerden sonuç alınamadı, ana sayfadan etkinlik aranıyor: ${homeUrl}`);
    await page.goto(homeUrl, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
    await sleep(3000);

    const discoveredUrl = await page
      .evaluate((tld) => {
        const links = Array.from(document.querySelectorAll("a[href*='/event/']"));
        for (const a of links) {
          const href = a.href;
          if (href && href.includes(`ticketmaster.${tld}/event/`)) return href;
        }
        return null;
      }, cfg.tld)
      .catch(() => null);

    if (discoveredUrl) {
      await page.goto(discoveredUrl, { waitUntil: "domcontentloaded", timeout: 35000 }).catch(() => {});
      await sleep(5000);
      const { cookies } = await cdp.send("Network.getAllCookies").catch(() => ({ cookies: [] }));
      const domainCookies = cookies.filter((c) =>
        (c.domain || "").replace(/^\./, "").endsWith(`ticketmaster.${cfg.tld}`)
      );
      const cdpCookieStr = domainCookies.map((c) => `${c.name}=${c.value}`).join("; ");
      const bestCookie =
        capturedWireCookie && capturedWireCookie.includes("tmpt=")
          ? capturedWireCookie
          : cdpCookieStr;
      const check = await verifyDomainCookieLive(domain, bestCookie);
      if (check.ok) {
        console.log(
          `[tm-harvester]   ✅ [${domain}] Ana sayfadan keşfedilen etkinlikle cookie doğrulandı — tmpt=#${check.info?.shortId}`
        );
        return bestCookie;
      }
    }

    console.warn(`[tm-harvester]   ❌ [${domain}] Geçerli yeni cookie alınamadı`);
    return null;
  } finally {
    cdp.off("Network.requestWillBeSent", onRequestWillBeSent);
    cdp.off("Network.requestWillBeSentExtraInfo", onRequestExtraInfo);
    cdp.off("Network.responseReceived", onResponseReceived);
  }
}

/**
 * Tek bir Chrome oturumu açarak hedef domain'lerin tümü için sırayla yeni cookie toplar,
 * her birini axios ile doğruladıktan sonra PrimaryCookies.env dosyasına yazar.
 */
async function runBatchBrowserHarvest(domainsToHarvest) {
  const start = Date.now();
  console.log(
    `[tm-harvester] 🚀 Tek Chrome oturumuyla toplu cookie yenileme başlıyor: [${domainsToHarvest.join(", ")}]`
  );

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
      "--window-position=-2400,-2400",
      "--window-size=1440,900",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
    ],
  });

  restoreFocusOnMac(previousApp);

  const harvested = {};
  try {
    const cdp = await page.target().createCDPSession();
    await cdp.send("Network.enable");

    for (const domain of domainsToHarvest) {
      try {
        const freshCookie = await harvestDomainInPage(page, cdp, domain);
        if (freshCookie) {
          harvested[domain] = freshCookie;
          // Her başarılı domain sonrası diske de yaz ki diğer lane'ler hemen faydalanabilsin
          writeTmCookiesToEnv({ [domain]: freshCookie });
        }
      } catch (err) {
        console.warn(`[tm-harvester]   ⚠️ [${domain}] Harvest hatası: ${err.message}`);
      }
    }
  } finally {
    await browser.close().catch(() => {});
  }

  const count = Object.keys(harvested).length;
  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  console.log(
    `[tm-harvester] 🎉 Toplu cookie yenileme tamamlandı (${count}/${domainsToHarvest.length} domain, ${elapsed}s)`
  );
  return count > 0;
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
    const sinceSuccess = Date.now() - (state.lastSuccessAt || 0);
    if (sinceSuccess < MIN_HARVEST_INTERVAL_MS) {
      return false;
    }
    const sinceFailure = Date.now() - (state.lastFailureAt || 0);
    if (sinceFailure < FAILURE_COOLDOWN_MS) {
      return false;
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
        console.log(`[tm-harvester] ✅ Tüm Primary TM cookie'leri güncel ve canlı doğrulamadan geçti (${reason})`);
        writeSharedState({
          lastSuccessAt: Date.now(),
          globalConsecutive403s: 0,
          domainConsecutive403s: Object.fromEntries(TM_COOKIE_DOMAINS.map((d) => [d, 0])),
        });
        return true;
      }

      console.log(
        `[tm-harvester] 🔁 Cookie yenileme tetiklendi (${reason}) — yenilenecek: [${domainsToHarvest.join(", ")}]`
      );

      const ok = await runBatchBrowserHarvest(domainsToHarvest);
      if (ok) {
        writeSharedState({
          lastSuccessAt: Date.now(),
          globalConsecutive403s: 0,
          domainConsecutive403s: Object.fromEntries(TM_COOKIE_DOMAINS.map((d) => [d, 0])),
        });
      } else {
        writeSharedState({ lastFailureAt: Date.now() });
      }
      return ok;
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
  if (!domain) return false;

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
