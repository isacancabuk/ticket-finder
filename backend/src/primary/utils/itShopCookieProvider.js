import axios from "axios";
import { writeFile, readFile, mkdir } from "fs/promises";
import path from "path";

// ── Konfigürasyon ─────────────────────────────────────────────────────
const MAX_COOKIE_AGE_MS = 90 * 60 * 1000; // 1.5 saat
const MAX_IT_COOKIE_AGE_MS = 30 * 60 * 1000; // 30 dakika — Standard TM IT
const PROXY_BASE_URL = "http://localhost:3850";

const DEFAULT_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

// In-memory cache
const cachedCredentialsMap = {}; // { [cacheKey]: { cookieString, userAgent, _harvestedAt } }
const itCookieCache = { cookieString: null, userAgent: null, _harvestedAt: 0 };

// Global concurrency mutex
let activeHarvestPromise = null;

// Hata cooldown — harvester'ı sık sık tetiklemeyi önler
const lastFailureTimeMap = {};
const HARVEST_COOLDOWN_MS = 90 * 1000; // 90 saniye — Incapsula challenge solving uzun sürer

const COOKIE_DIR = path.resolve("shop-it-cookies");

// ── Cache Key Helpers ─────────────────────────────────────────────────

function getCacheKey(cdApplication, eventUrl) {
  const appKey = (cdApplication || "PARTNER2").toUpperCase();
  let eventId = "COMMON";
  if (eventUrl) {
    const match = eventUrl.match(/[-_](\d+)\.html/);
    if (match) eventId = match[1];
  }
  return `${appKey}_${eventId}`;
}

function getCookieFilePath(cdApplication, eventUrl) {
  const cacheKey = getCacheKey(cdApplication, eventUrl);
  return path.join(COOKIE_DIR, `shop-it-cookies-${cacheKey}.json`);
}

function getFallbackUrl(cdApplication) {
  const appKey = (cdApplication || "PARTNER2").toUpperCase();
  if (appKey === "PARTNER0") {
    return "https://shop.ticketmaster.it/partner/bruno-mars-the-romantic-tour_spm_15471.html";
  }
  return "https://shop.ticketmaster.it/partner-02/the-weeknd-after-hours-til-dawn-tour_spm_14543.html";
}

// ── Dosya Persistansı ─────────────────────────────────────────────────

async function loadPersistedCredentials(cdApplication, eventUrl) {
  const filePath = getCookieFilePath(cdApplication, eventUrl);
  const cacheKey = getCacheKey(cdApplication, eventUrl);
  try {
    const raw = await readFile(filePath, "utf-8");
    const data = JSON.parse(raw);
    if (data && data.cookieString && data.userAgent && data._harvestedAt) {
      const age = Date.now() - data._harvestedAt;
      if (age < MAX_COOKIE_AGE_MS) {
        cachedCredentialsMap[cacheKey] = {
          cookieString: data.cookieString,
          userAgent: data.userAgent,
          _harvestedAt: data._harvestedAt,
        };
        console.log(
          `[COOKIE-IT-SHOP] 💾 Persisted credential'lar yüklendi — ${cacheKey} (yaş: ${Math.round(age / 60000)} dk)`
        );
        return true;
      }
    }
  } catch {
    // Dosya yok veya bozuk
  }
  return false;
}

async function persistCredentials(cdApplication, eventUrl, cookieString, userAgent) {
  const filePath = getCookieFilePath(cdApplication, eventUrl);
  try {
    const data = { cookieString, userAgent, _harvestedAt: Date.now() };
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, JSON.stringify(data, null, 2), "utf-8");
  } catch (err) {
    console.error(`[COOKIE-IT-SHOP] ⚠️ Persist hatası — ${path.basename(filePath)}: ${err.message}`);
  }
}

// ── HTTP Proxy Client ─────────────────────────────────────────────────

/**
 * Shop-IT Harvester proxy'sinden (Port 3850) credential alır.
 */
async function fetchFromProxy(cdApplication, eventUrl, force = false) {
  const cacheKey = getCacheKey(cdApplication, eventUrl);
  console.log(`[COOKIE-IT-SHOP] 🔌 Proxy'den credential isteniyor — ${cacheKey}${force ? " (force)" : ""}...`);

  let response;
  try {
    response = await axios.get(`${PROXY_BASE_URL}/api/credentials`, {
      // force: harvester kendi cache'ini atlayıp oturumu gerçekten yenilesin
      params: { eventUrl, cdApplication, ...(force ? { force: 1 } : {}) },
      timeout: 180000, // 3 dakika — challenge solving uzun sürebilir
      proxy: false,
    });
  } catch (err) {
    if (err.code === "ECONNREFUSED" || err.code === "ECONNRESET") {
      throw new Error("IT_SHOP_HARVESTER_DOWN: Shop IT Harvester'a bağlanılamadı (localhost:3850). Harvester çalışmıyor olabilir.");
    }
    throw new Error(err.response?.data?.error || err.message);
  }

  if (!response.data?.success) {
    throw new Error(response.data?.error || "Proxy bilinmeyen hata döndürdü");
  }

  const { cookieString, userAgent } = response.data.credentials;

  // Cache ve persist
  cachedCredentialsMap[cacheKey] = {
    cookieString,
    userAgent,
    _harvestedAt: Date.now(),
  };
  await persistCredentials(cdApplication, eventUrl, cookieString, userAgent);

  console.log(`[COOKIE-IT-SHOP] ✅ Proxy'den credential alındı — ${cacheKey}`);

  return { cookieString, userAgent };
}

// ── Ana Giriş Noktası (Shop IT) ──────────────────────────────────────

/**
 * Shop IT cookie ve UA'yı cache'den veya proxy'den çözer.
 * Mevcut imzayı korur — tüm mevcut çağrı noktaları ile uyumlu.
 *
 * @param {string|boolean} cdApplicationOrForce
 * @param {string|boolean} eventUrlOrForce
 * @param {boolean} forceRefresh
 * @returns {Promise<{ cookieString: string, userAgent: string }>}
 */
export async function getITShopCredentials(cdApplicationOrForce = "PARTNER2", eventUrlOrForce = null, forceRefresh = false) {
  let app = "PARTNER2";
  let url = null;
  let force = forceRefresh;

  // Legacy argüman uyumluluğu
  if (typeof cdApplicationOrForce === "boolean") {
    force = cdApplicationOrForce;
    app = "PARTNER2";
  } else if (typeof cdApplicationOrForce === "string") {
    app = cdApplicationOrForce;
  }

  if (typeof eventUrlOrForce === "boolean") {
    force = eventUrlOrForce;
    url = null;
  } else if (typeof eventUrlOrForce === "string") {
    url = eventUrlOrForce;
  }

  const appKey = app.toUpperCase();
  if (!url) url = getFallbackUrl(app);

  const cacheKey = getCacheKey(app, url);

  // Devam eden harvest varsa bekle
  if (activeHarvestPromise) {
    console.log("[COOKIE-IT-SHOP] ⏳ Başka harvest devam ediyor, bekleniyor...");
    return await activeHarvestPromise;
  }

  const cached = cachedCredentialsMap[cacheKey];

  // Memory cache kontrolü
  if (!force && cached && Date.now() - cached._harvestedAt < MAX_COOKIE_AGE_MS) {
    return { cookieString: cached.cookieString, userAgent: cached.userAgent };
  }

  // Dosya cache kontrolü
  if (!force && !cached) {
    const loaded = await loadPersistedCredentials(app, url);
    if (loaded && cachedCredentialsMap[cacheKey]) {
      const live = cachedCredentialsMap[cacheKey];
      return { cookieString: live.cookieString, userAgent: live.userAgent };
    }
  }

  // Hata cooldown
  if (force) {
    const lastFailureTime = lastFailureTimeMap[cacheKey] || 0;
    const timeSinceFailure = Date.now() - lastFailureTime;
    if (timeSinceFailure < HARVEST_COOLDOWN_MS) {
      const remainingSec = Math.round((HARVEST_COOLDOWN_MS - timeSinceFailure) / 1000);
      console.warn(`[COOKIE-IT-SHOP] ⚠️ ${cacheKey} cooldown'da (${remainingSec}s kaldı)`);
      if (cachedCredentialsMap[cacheKey]) {
        const fb = cachedCredentialsMap[cacheKey];
        return { cookieString: fb.cookieString, userAgent: fb.userAgent };
      }
      throw new Error(`IT Shop Harvester ${cacheKey} için cooldown'da ve cache yok.`);
    }
  }

  if (force) {
    console.log(`[COOKIE-IT-SHOP] ⚠️ Force refresh — ${cacheKey}`);
  } else {
    console.log(`[COOKIE-IT-SHOP] ⏳ Credential'lar süresi dolmuş — ${cacheKey}`);
  }

  // Proxy'ye istek at
  activeHarvestPromise = (async () => {
    try {
      return await fetchFromProxy(app, url, force);
    } catch (err) {
      lastFailureTimeMap[cacheKey] = Date.now();
      console.error(`[COOKIE-IT-SHOP] ❌ Proxy hatası — ${cacheKey}. Cooldown ayarlandı.`);
      throw err;
    } finally {
      activeHarvestPromise = null;
    }
  })();

  try {
    return await activeHarvestPromise;
  } catch (err) {
    // Stale fallback
    if (cachedCredentialsMap[cacheKey]) {
      console.warn(`[COOKIE-IT-SHOP] ⚠️ Proxy hatası, stale cache'e düşülüyor — ${cacheKey}`);
      const fb = cachedCredentialsMap[cacheKey];
      return { cookieString: fb.cookieString, userAgent: fb.userAgent };
    }
    throw err;
  }
}

// ── Standard TM IT Cookie Giriş Noktası ──────────────────────────────

/**
 * Standard TM IT (www.ticketmaster.it) cookie'lerini proxy'den alır.
 * fetch-it.js tarafından kullanılır.
 *
 * @param {boolean} forceRefresh
 * @returns {Promise<{ cookieString: string, userAgent: string }>}
 */
export async function getITCookies(forceRefresh = false) {
  // Memory cache kontrolü
  if (!forceRefresh && itCookieCache._harvestedAt > 0 && Date.now() - itCookieCache._harvestedAt < MAX_IT_COOKIE_AGE_MS) {
    return { cookieString: itCookieCache.cookieString, userAgent: itCookieCache.userAgent };
  }

  console.log("[COOKIE-IT-SHOP] 🔌 Proxy'den TM IT cookie'leri isteniyor...");

  try {
    const response = await axios.get(`${PROXY_BASE_URL}/api/it-cookies`, {
      timeout: 60000,
    });

    if (!response.data?.success) {
      throw new Error(response.data?.error || "Proxy bilinmeyen hata döndürdü");
    }

    const { cookieString, userAgent } = response.data.credentials;

    // Cache güncelle
    itCookieCache.cookieString = cookieString;
    itCookieCache.userAgent = userAgent;
    itCookieCache._harvestedAt = Date.now();

    console.log("[COOKIE-IT-SHOP] ✅ TM IT cookie'ler proxy'den alındı");
    return { cookieString, userAgent };
  } catch (err) {
    console.error(`[COOKIE-IT-SHOP] ❌ TM IT cookie proxy hatası: ${err.message}`);

    // Stale cache fallback
    if (itCookieCache.cookieString) {
      console.warn("[COOKIE-IT-SHOP] ⚠️ Stale TM IT cookie cache'e düşülüyor");
      return { cookieString: itCookieCache.cookieString, userAgent: itCookieCache.userAgent };
    }

    throw err;
  }
}
