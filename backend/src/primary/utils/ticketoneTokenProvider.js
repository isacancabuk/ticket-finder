import axios from "axios";
import { writeFile, readFile } from "fs/promises";
import path from "path";

// ── Konfigürasyon ─────────────────────────────────────────────────────
const MAX_TOKEN_AGE_MS = 12 * 60 * 60 * 1000; // 12 saat — metadata/categories cache ömrü
// Eventim v7 imzalı URL'ler canlıda 24+ saat geçerli kalır; 6 saat tazelik + 400/401/403 reaktif yenileme
const MAX_SIGNATURE_AGE_MS = 6 * 60 * 60 * 1000; // 6 saat
// Lite mode'da (koltuk haritası yok) SSR fetch ile okunur; 10 dk tazelik Akamai yükünü düşürür.
const MAX_LITE_AGE_MS = (Number(process.env.TICKETONE_LITE_TTL_MIN) || 10) * 60 * 1000;
// Harvester'a ulaşılamazsa eski token'a en fazla bu kadar süre düşülür; daha eskisi hata döner
const MAX_STALE_FALLBACK_MS = 24 * 60 * 60 * 1000; // Full mode fallback: 24 saat
const MAX_LITE_STALE_MS = 20 * 60 * 1000; // Lite mode fallback: 20 dakika

/** Bu token'lar hâlâ taze sayılır mı? (lite: 5 dk, full: 6 saat) */
function isFresh(entry) {
  if (!entry) return false;
  const age = Date.now() - entry._harvestedAt;
  if (age >= MAX_TOKEN_AGE_MS) return false;
  const isLite = entry.tokens.liteMode || !entry.tokens.seatmapOptions;
  return age <= (isLite ? MAX_LITE_AGE_MS : MAX_SIGNATURE_AGE_MS);
}

/** Proxy hatasında düşülebilecek kadar yeni mi? */
function isUsableAsStale(entry) {
  if (!entry) return false;
  const age = Date.now() - entry._harvestedAt;
  const isLite = entry.tokens.liteMode || !entry.tokens.seatmapOptions;
  return age <= (isLite ? MAX_LITE_STALE_MS : MAX_STALE_FALLBACK_MS);
}
const TOKEN_DIR = path.resolve("ticketone-tokens");
const PROXY_BASE_URL = "http://localhost:3849";

// In-memory cache: { [eventId]: { tokens, _harvestedAt } }
const cachedTokensMap = {};

// Per-event concurrency mutex: Map<eventId, Promise>
const activeHarvestPromises = new Map();

// Hata sonrası cooldown — harvester'ı sık sık tetiklemeyi önler
const lastFailureTimeMap = {};
const HARVEST_COOLDOWN_MS = 60 * 1000; // 60 saniye

// Global + per-event Akamai devre kesici senkronizasyonu (harvester /health + 503 blok yanıtları)
const HEALTH_SYNC_INTERVAL_MS = 10 * 1000;
let globalBlockedUntil = 0;
const eventBlockedUntil = new Map(); // eventId -> untilMs
let lastHealthSyncAt = 0;

/** TicketOne harvester global blok süresi bitmediyse kalan saniyeyi, yoksa 0 döner. */
export function getTicketOneGlobalCooldownSec() {
  const remaining = globalBlockedUntil - Date.now();
  return remaining > 0 ? Math.ceil(remaining / 1000) : 0;
}

/** Verilen TicketOne eventId şu an etkinlik bazlı blok cooldown'ında mı? */
export function isTicketOneEventCoolingDown(eventId) {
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

/**
 * TicketOne harvester'ın /health ucundan global ve etkinlik bazlı blok durumunu senkronlar.
 * En fazla 10 saniyede bir ağ çağrısı yapar; harvester kapalıysa sessizce döner.
 */
export async function syncTicketOneHarvesterState({ force = false } = {}) {
  const now = Date.now();
  if (!force && now - lastHealthSyncAt < HEALTH_SYNC_INTERVAL_MS) return;
  lastHealthSyncAt = now;

  try {
    const res = await axios.get(`${PROXY_BASE_URL}/health`, {
      timeout: 3000,
      proxy: false,
    });
    const gb = res.data?.globalBlock;
    if (gb?.active && Number(gb.retryInSec) > 0) {
      globalBlockedUntil = Date.now() + Number(gb.retryInSec) * 1000;
    } else if (gb && !gb.active && !gb.probeInFlight) {
      globalBlockedUntil = 0;
    }

    if (Array.isArray(res.data?.blockedEvents)) {
      const activeIds = new Set();
      for (const b of res.data.blockedEvents) {
        const key = String(b?.key || "");
        if (key && Number(b?.retryInSec) > 0) {
          activeIds.add(key);
          eventBlockedUntil.set(key, Date.now() + Number(b.retryInSec) * 1000);
        }
      }
      for (const [evId, until] of eventBlockedUntil) {
        if (!activeIds.has(evId) || until <= Date.now()) {
          eventBlockedUntil.delete(evId);
        }
      }
    }
  } catch {
    // Harvester kapalı veya ulaşılamıyorsa mevcut istemci durumunu koru
  }
}

// ── HTML Parsing Fonksiyonları (Harvester tarafından import edilir) ───

/**
 * Parses seatmapOptions from the event page HTML.
 * Returns the signed API parameters and URLs.
 */
export function parseSeatmapOptions(html) {
  const configRegex = /<script\s+type="application\/configuration">\s*([\s\S]*?)\s*<\/script>/gi;
  let match;

  while ((match = configRegex.exec(html)) !== null) {
    let configJson;
    try {
      configJson = JSON.parse(match[1]);
    } catch {
      continue;
    }

    const seatmapOptions = configJson.seatmapOptions;
    if (!seatmapOptions || !seatmapOptions.mappingUrl) continue;

    const decode = (s) => (s ? s.replace(/\\u0026/g, "&") : null);

    // Package event desteği: seatPlanGroup
    let seatPlanGroup = null;
    const packageData = configJson.packageData;
    if (packageData?.isPackage && packageData.seatPlanGroups?.length > 0) {
      seatPlanGroup = packageData.seatPlanGroups[0].tdlSeatPlanGroup || null;
      if (seatPlanGroup) {
        console.log(
          `[TOKEN-TICKETONE] 📦 Package event — seatPlanGroup: ${seatPlanGroup}`
        );
      }
    }

    return {
      additionalRequestParams: decode(seatmapOptions.additionalRequestParams),
      mappingUrl: decode(seatmapOptions.mappingUrl),
      availabilityUrl: decode(seatmapOptions.availabilityUrl),
      server: seatmapOptions.server || "https://public-api.eventim.com",
      cId: seatmapOptions.cid ?? seatmapOptions.cId,
      cType: seatmapOptions.ctype ?? seatmapOptions.cType ?? "web",
      evId: seatmapOptions.evId,
      seatPlanGroup,
    };
  }

  return null;
}

/**
 * Sayfadaki config'ten koltuk haritasının açık olup olmadığını okur.
 * Tükenmiş / haritasız etkinliklerde `isSeatmapEnabled: false` gelir ve `seatmapOptions`
 * hiç oluşmaz; harvester bunu görünce beklemeden lite mode'a geçer.
 * @returns {boolean|null} null = bilgi yok
 */
export function parseSeatmapEnabled(html) {
  const configRegex = /<script\s+type="application\/configuration">\s*([\s\S]*?)\s*<\/script>/gi;
  let match;
  while ((match = configRegex.exec(html)) !== null) {
    try {
      const json = JSON.parse(match[1]);
      if (typeof json.isSeatmapEnabled === "boolean") return json.isSeatmapEnabled;
    } catch {
      // bu blok JSON değil
    }
  }
  return null;
}

/**
 * Parses event metadata from JSON-LD in the HTML.
 */
export function parseEventMetadata(html) {
  const result = { eventName: null, eventLocation: null, eventDate: null };

  const ldMatch = html.match(
    /<script\s+type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/i
  );
  if (!ldMatch) return result;

  try {
    const json = JSON.parse(ldMatch[1]);
    const type = json["@type"] || "";
    if (!type.toLowerCase().includes("event")) return result;

    result.eventName = json.name || null;

    if (json.location) {
      const parts = [];
      if (json.location.name) parts.push(json.location.name);
      if (json.location.address?.addressLocality) {
        parts.push(json.location.address.addressLocality);
      }
      result.eventLocation = parts.join(", ") || null;
    }

    if (json.startDate) {
      result.eventDate = json.startDate.split("T")[0];
    }
  } catch {
    // JSON parse hatası
  }

  return result;
}

/**
 * Parses price categories with Euro amounts from the application/configuration script.
 */
export function parsePriceData(html) {
  // Strategy 1: application/configuration JSON blokları (full mode)
  const configRegex = /<script\s+type="application\/configuration">\s*([\s\S]*?)\s*<\/script>/gi;
  let match;

  while ((match = configRegex.exec(html)) !== null) {
    let configJson;
    try {
      configJson = JSON.parse(match[1]);
    } catch {
      continue;
    }

    const priceObj = configJson.price;
    if (!priceObj || typeof priceObj !== "object") continue;

    const keys = Object.keys(priceObj);
    if (keys.length === 0 || !keys[0].startsWith("p")) continue;

    const categories = [];
    for (const [key, val] of Object.entries(priceObj)) {
      const numericId = parseInt(key.replace("p", ""), 10);
      if (isNaN(numericId)) continue;

      const ticketTypes = Array.isArray(val.ticketTypes) ? val.ticketTypes : null;
      const leading = ticketTypes
        ? ticketTypes.find((t) => t?.leadingTicketType === true) || ticketTypes[0] || null
        : null;
      const priceAsInt = leading?.priceAsInt || val.defaultPriceAsInt || 0;
      const hasSellableTicketTypes = ticketTypes ? ticketTypes.length > 0 : true;
      const maxAmount = val.maxAmount > 0 ? val.maxAmount : undefined;
      const useDefaultFmt = !leading || priceAsInt === val.defaultPriceAsInt;

      categories.push({
        id: numericId,
        name: val.title || val.priceCategoryId || key,
        priceAsInt,
        priceEur: priceAsInt / 1000,
        priceCents: Math.round(priceAsInt / 10),
        formattedPrice:
          leading?.formattedPrice ||
          (useDefaultFmt ? val.defaultFormattedPrice : null) ||
          null,
        available: val.minAmount !== 2147483647 && hasSellableTicketTypes,
        ...(maxAmount !== undefined ? { maxAmount } : {}),
      });
    }

    if (categories.length > 0) return categories;
  }

  // Strategy 2: "fast booking" düzeni — kategori listesi fastBookingItem-N öğeleri olarak gelir
  // (ör. ayakta / tek kategorili etkinlikler). Satıştaki öğede radio + fiyat bulunur; tükenmiş
  // öğe "fast-booking-disabled" sınıfı ve "Non disponibile" yazısı taşır.
  const fastCategories = parseFastBookingItems(html);
  if (fastCategories.length > 0) {
    console.log(
      `[TOKEN-TICKETONE] 📋 Fast booking düzeninden ${fastCategories.length} kategori parse edildi ` +
        `(${fastCategories.filter((c) => c.available).length} satışta)`
    );
    return fastCategories;
  }

  // Strategy 3: HTML elementlerinden parse (fallback — sold-out etkinlikler)
  const categories = [];
  const seenNames = new Set();

  const formRegex = /data-qa="pc-list-number-([^"]+)"/g;
  let formMatch;
  const categoryNames = [];
  while ((formMatch = formRegex.exec(html)) !== null) {
    const name = formMatch[1].trim();
    if (name && !seenNames.has(name.toUpperCase())) {
      seenNames.add(name.toUpperCase());
      categoryNames.push(name);
    }
  }

  if (categoryNames.length === 0) return [];

  for (const name of categoryNames) {
    const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const blockRegex = new RegExp(
      `pc-list-number-${escapedName}"[\\s\\S]*?(?=pc-list-number-|<\\/form>|$)`,
      "i"
    );
    const blockMatch = blockRegex.exec(html);
    const block = blockMatch ? blockMatch[0] : "";

    let priceEur = 0;
    let formattedPrice = null;
    const priceMatch = block.match(
      /data-qa="tickettypeItem-price"[^>]*>\s*([^<]+)/
    );
    if (priceMatch) {
      formattedPrice = priceMatch[1].replace(/&nbsp;/g, " ").trim();
      const numStr = formattedPrice
        .replace(/[€\s\u00A0]/g, "")
        .replace(/\./g, "")
        .replace(",", ".");
      priceEur = parseFloat(numStr) || 0;
    }

    // Availability tespiti:
    // 1. Negatif sinyaller: "Non disponibile", /en/ "Currently not available" veya unavailable CSS sınıfı
    // 2. Pozitif sinyaller: Miktar seçici, sepete ekle düğmesi
    const hasUnavailableMarker =
      /non disponibile|attualmente non disponibile|currently not available|not available|sold out/i.test(block) ||
      block.includes("ticket-type-unavailable") ||
      block.includes('data-qa="ticket-type-availability-hint"');

    // Pozitif sinyal: qty selector veya add-to-cart button varsa KESİNLİKLE available
    const hasAvailableMarker =
      block.includes('data-qa="addToCart"') ||
      block.includes('data-qa="quantity-selector"') ||
      block.includes("btn-add") ||
      block.includes("icon-plus") ||
      block.includes("addToBasket");

    // Negatif sinyal varsa ve pozitif sinyal yoksa → UNAVAILABLE
    const isUnavailable = hasUnavailableMarker && !hasAvailableMarker;

    categories.push({
      id: categories.length + 1,
      name,
      priceAsInt: Math.round(priceEur * 1000),
      priceEur,
      priceCents: Math.round(priceEur * 100),
      formattedPrice,
      available: !isUnavailable,
    });
  }

  if (categories.length > 0) {
    console.log(
      `[TOKEN-TICKETONE] 📋 HTML fallback'ten ${categories.length} fiyat kategorisi parse edildi`
    );
  }

  return categories;
}

/**
 * "Fast booking" sayfa düzenindeki kategori öğelerini okur.
 * @returns {Array<{id:number,name:string,priceAsInt:number,priceEur:number,priceCents:number,formattedPrice:string|null,available:boolean,minAmount?:number,maxAmount?:number}>}
 */
export function parseFastBookingItems(html) {
  const parts = String(html || "").split(/data-qa="fastBookingItem-(\d+)"/);
  const categories = [];
  for (let i = 1; i < parts.length; i += 2) {
    const index = parseInt(parts[i], 10);
    // Öğenin gövdesi bir sonraki liste sarmalayıcısına kadar sürer
    const body = parts[i + 1].split(/event-list-item-wrapper clearfix/)[0];
    // Öğenin kendi class'ı data-qa'dan hemen önce yazılır
    const ownClass = (parts[i - 1].slice(-300).match(/class="([^"]*fastbooking-item[^"]*)"\s*$/) || [])[1] || "";

    const nameMatch = body.match(/pc-list-category[^>]*>\s*<span>\s*([^<]+)/);
    const attrNameMatch = body.match(/data-pc-title="([^"]+)"/);
    const rawName = nameMatch ? nameMatch[1] : attrNameMatch ? attrNameMatch[1] : null;
    const name = rawName ? rawName.replace(/&amp;/g, "&").trim() : null;
    if (!name) continue;

    const attr = (key) => {
      const m = body.match(new RegExp(`${key}="(\\d+)"`));
      return m ? parseInt(m[1], 10) : null;
    };
    const hasRadio = /data-qa="fastBookingRadio-\d+"/.test(body);
    const markedUnavailable =
      /fast-booking-disabled/.test(ownClass) ||
      /ticket-type-item-wrapper-unavailable/.test(body) ||
      /Non disponibile|Currently not available|Not available|Sold out/i.test(body);

    // Fiyat: data-unit-value binde bir Euro cinsindedir (46000 → 46,00 €); yoksa görünen metin
    const unitValue = attr("data-unit-value");
    let priceEur = unitValue != null ? unitValue / 1000 : 0;
    const priceText = (body.match(/data-qa="fastBookingItem-\d+-price"[^>]*>\s*([^<]+)/) || [])[1] || null;
    const formattedPrice = priceText ? priceText.replace(/&nbsp;/g, " ").trim() : null;
    if (!priceEur && formattedPrice) {
      priceEur = parseFloat(formattedPrice.replace(/[€\s\u00A0]/g, "").replace(/\./g, "").replace(",", ".")) || 0;
    }

    const category = {
      id: index,
      name,
      priceAsInt: unitValue != null ? unitValue : Math.round(priceEur * 1000),
      priceEur,
      priceCents: unitValue != null ? Math.round(unitValue / 10) : Math.round(priceEur * 100),
      formattedPrice,
      available: hasRadio && !markedUnavailable,
    };
    const minAmount = attr("data-min");
    const maxAmount = attr("data-max");
    if (minAmount != null) category.minAmount = minAmount;
    if (maxAmount != null && maxAmount > 0) category.maxAmount = maxAmount;
    categories.push(category);
  }
  return categories;
}

// ── Dosya Persistansı ─────────────────────────────────────────────────

function getTokenFilePath(eventId) {
  return path.join(TOKEN_DIR, `ticketone-token-${eventId}.json`);
}

/**
 * Persisted token'ları dosyadan yükler.
 */
async function loadPersistedTokens(eventId, ignoreExpiry = false) {
  const filePath = getTokenFilePath(eventId);
  try {
    const raw = await readFile(filePath, "utf-8");
    const data = JSON.parse(raw);
    if (data && data.tokens && data._harvestedAt) {
      const age = Date.now() - data._harvestedAt;
      if (ignoreExpiry || age < MAX_TOKEN_AGE_MS) {
        cachedTokensMap[eventId] = {
          tokens: data.tokens,
          _harvestedAt: data._harvestedAt,
        };
        const label = ignoreExpiry && age >= MAX_TOKEN_AGE_MS ? "STALE" : "fresh";
        console.log(
          `[TOKEN-TICKETONE] 💾 ${label} token'lar yüklendi — event ${eventId} (yaş: ${Math.round(age / 60000)} dk)`
        );
        return true;
      }
    }
  } catch {
    // Dosya yok veya bozuk
  }
  return false;
}

async function persistTokens(eventId, tokens) {
  const filePath = getTokenFilePath(eventId);
  try {
    const data = { tokens, _harvestedAt: Date.now() };
    await writeFile(filePath, JSON.stringify(data, null, 2), "utf-8");
  } catch (err) {
    console.error(
      `[TOKEN-TICKETONE] ⚠️ Token persist hatası — event ${eventId}: ${err.message}`
    );
  }
}

// ── HTTP Proxy Client ─────────────────────────────────────────────────

/**
 * Harvester proxy'ye (Port 3849) HTTP isteği atarak token'ları alır.
 */
async function fetchFromProxy(eventUrl, eventId, forceRefresh = false) {
  console.log(
    `[TOKEN-TICKETONE] 🔌 Proxy'den token isteniyor — event ${eventId}...`
  );

  let response;
  try {
    response = await axios.get(`${PROXY_BASE_URL}/api/tokens`, {
      params: { eventUrl, ...(forceRefresh ? { forceRefresh: "true" } : {}) },
      timeout: 65000, // Frontend/axios zaman aşımından kısa tutulur ki asılı kalmasın
      proxy: false,
    });
  } catch (err) {
    if (err.code === "ECONNREFUSED" || err.code === "ECONNRESET") {
      throw new Error("TICKETONE_HARVESTER_DOWN: TicketOne Harvester'a bağlanılamadı (localhost:3849). Harvester çalışmıyor olabilir.");
    }
    if (err.response?.status === 503 && err.response?.data?.blocked) {
      const retryInSec = Number(err.response.data.retryInSec) || 180;
      const untilMs = Date.now() + retryInSec * 1000;
      if (err.response.data.globalCooldown) {
        globalBlockedUntil = untilMs;
      } else if (eventId && eventId !== "unknown") {
        eventBlockedUntil.set(String(eventId), untilMs);
      }
      throw new Error(err.response.data.error || `TicketOne güvenlik bloğu — ${retryInSec} sn soğumada`);
    }
    throw new Error(err.response?.data?.error || err.message);
  }

  if (!response.data?.success) {
    throw new Error(response.data?.error || "Proxy bilinmeyen hata döndürdü");
  }

  globalBlockedUntil = 0;
  if (eventId) eventBlockedUntil.delete(String(eventId));
  const tokens = response.data.tokens;

  // Cache ve persist
  cachedTokensMap[eventId] = { tokens, _harvestedAt: Date.now() };
  await persistTokens(eventId, tokens);

  console.log(
    `[TOKEN-TICKETONE] ✅ Proxy'den token alındı — event ${eventId} (lite=${tokens.liteMode || false})`
  );

  return tokens;
}

// ── Ana Giriş Noktası ─────────────────────────────────────────────────

/**
 * Geçerli Eventim token'larını cache'den veya proxy harvest'tan çözer.
 *
 * @param {string} eventUrl - TicketOne event URL'si
 * @param {boolean} forceRefresh - true ise cache'i atla
 * @returns {Promise<object>} seatmapOptions, metadata, priceCategories içeren token nesnesi
 */
export async function getTicketOneTokens(eventUrl, forceRefresh = false) {
  // URL'den eventId çıkar
  const eventIdMatch = eventUrl.match(/[-/](\d{6,})\/?(?:\?|$|#)/);
  const eventId = eventIdMatch ? eventIdMatch[1] : "unknown";

  // Bu event için devam eden harvest varsa bekle
  const existingHarvest = activeHarvestPromises.get(eventId);
  if (existingHarvest) {
    console.log(
      `[TOKEN-TICKETONE] ⏳ Event ${eventId} için harvest zaten devam ediyor, bekleniyor...`
    );
    try {
      return await existingHarvest;
    } catch {
      // Devam eden harvest başarısızsa kendimiz deneyelim
    }
  }

  // Memory cache kontrolü
  const cached = cachedTokensMap[eventId];
  if (!forceRefresh && isFresh(cached)) {
    return cached.tokens;
  }

  // Dosya cache kontrolü
  if (!forceRefresh && !cached) {
    const loaded = await loadPersistedTokens(eventId);
    if (loaded && cachedTokensMap[eventId]) {
      const fileCached = cachedTokensMap[eventId];
      if (isFresh(fileCached)) {
        return fileCached.tokens;
      }
    }
  }

  // Global veya etkinlik bazlı güvenlik bloğu aktifken proxy'ye yüklenme
  const globalCooldownSec = getTicketOneGlobalCooldownSec();
  if (globalCooldownSec > 0 || isTicketOneEventCoolingDown(eventId)) {
    if (!cachedTokensMap[eventId]) await loadPersistedTokens(eventId, true);
    if (isUsableAsStale(cachedTokensMap[eventId])) {
      console.warn(
        `[TOKEN-TICKETONE] ⚠️ Cooldown aktif (${globalCooldownSec > 0 ? `global ${globalCooldownSec}s` : `event ${eventId}`}) — stale token kullanılıyor`
      );
      return cachedTokensMap[eventId].tokens;
    }
    throw new Error(
      globalCooldownSec > 0
        ? `TicketOne güvenlik bloğu aktif — ${globalCooldownSec} sn sonra tekrar denenecek`
        : `TicketOne etkinlik ${eventId} geçici blok soğumasında`
    );
  }

  // Per-event hata cooldown kontrolü (forceRefresh olsa da olmasa da uyulur)
  const lastFailureTime = lastFailureTimeMap[eventId] || 0;
  const timeSinceFailure = Date.now() - lastFailureTime;
  if (lastFailureTime > 0 && timeSinceFailure < HARVEST_COOLDOWN_MS) {
    const remainingSec = Math.round((HARVEST_COOLDOWN_MS - timeSinceFailure) / 1000);
    console.warn(
      `[TOKEN-TICKETONE] ⚠️ Event ${eventId} cooldown'da (${remainingSec}s kaldı)`
    );
    if (!cachedTokensMap[eventId]) await loadPersistedTokens(eventId, true);
    if (isUsableAsStale(cachedTokensMap[eventId])) {
      console.warn(`[TOKEN-TICKETONE] ⚠️ Stale token'lar kullanılıyor — event ${eventId} (cooldown aktif)`);
      return cachedTokensMap[eventId].tokens;
    }
    throw new Error(`TicketOne harvester event ${eventId} için cooldown'da (${remainingSec}s kaldı) ve yeterince yeni token yok.`);
  }

  if (forceRefresh) {
    console.log(`[TOKEN-TICKETONE] ⚠️ Force refresh — event ${eventId}`);
  } else {
    console.log(`[TOKEN-TICKETONE] ⏳ Token'lar süresi dolmuş veya yok — event ${eventId}`);
  }

  // Per-event mutex ile harvest başlat
  const harvestPromise = (async () => {
    try {
      return await fetchFromProxy(eventUrl, eventId, forceRefresh);
    } catch (err) {
      lastFailureTimeMap[eventId] = Date.now();
      console.error(`[TOKEN-TICKETONE] ❌ Proxy hatası — event ${eventId}. Cooldown ayarlandı.`);
      throw err;
    } finally {
      activeHarvestPromises.delete(eventId);
    }
  })();

  activeHarvestPromises.set(eventId, harvestPromise);

  try {
    return await harvestPromise;
  } catch (err) {
    // Kısa süreli harvester sorunlarında son token'a düş; ama yalnızca yeterince yeniyse.
    // Daha eski veriyle "bilet yok" demek yerine hata dönmek gerekir.
    if (!cachedTokensMap[eventId]) await loadPersistedTokens(eventId, true);
    const stale = cachedTokensMap[eventId];
    if (isUsableAsStale(stale)) {
      const ageMin = Math.round((Date.now() - stale._harvestedAt) / 60000);
      console.warn(`[TOKEN-TICKETONE] ⚠️ Proxy hatası, ${ageMin} dk'lık token'a düşülüyor — event ${eventId}`);
      return stale.tokens;
    }
    throw err;
  }
}
