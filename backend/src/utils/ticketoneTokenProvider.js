import axios from "axios";
import { writeFile, readFile } from "fs/promises";
import path from "path";

// ── Konfigürasyon ─────────────────────────────────────────────────────
const MAX_TOKEN_AGE_MS = 60 * 60 * 1000; // 60 dakika — metadata/categories cache ömrü
const MAX_SIGNATURE_AGE_MS = 8 * 60 * 1000; // 8 dakika — Eventim API signature süresi
const TOKEN_DIR = path.resolve("ticketone-tokens");
const PROXY_BASE_URL = "http://localhost:3849";

// In-memory cache: { [eventId]: { tokens, _harvestedAt } }
const cachedTokensMap = {};

// Per-event concurrency mutex: Map<eventId, Promise>
const activeHarvestPromises = new Map();

// Hata sonrası cooldown — harvester'ı sık sık tetiklemeyi önler
const lastFailureTimeMap = {};
const HARVEST_COOLDOWN_MS = 60 * 1000; // 60 saniye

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
      cId: seatmapOptions.cId,
      cType: seatmapOptions.cType || "web",
      evId: seatmapOptions.evId,
      seatPlanGroup,
    };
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

      categories.push({
        id: numericId,
        name: val.title || val.priceCategoryId || key,
        priceAsInt: val.defaultPriceAsInt || 0,
        priceEur: (val.defaultPriceAsInt || 0) / 1000,
        priceCents: Math.round(((val.defaultPriceAsInt || 0) / 1000) * 100),
        formattedPrice: val.defaultFormattedPrice || null,
        available: val.minAmount !== 2147483647,
      });
    }

    if (categories.length > 0) return categories;
  }

  // Strategy 2: HTML elementlerinden parse (fallback — sold-out etkinlikler)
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
      `pc-list-number-${escapedName}"[\\s\\S]*?(?=pc-list-number-|$)`,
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
      formattedPrice = priceMatch[1].trim();
      const numStr = formattedPrice
        .replace(/&nbsp;/g, " ")
        .replace(/[€\s\u00A0]/g, "")
        .replace(",", ".");
      priceEur = parseFloat(numStr) || 0;
    }

    // Availability tespiti:
    // 1. Negatif sinyaller: "Non disponibile" veya unavailable CSS sınıfı
    // 2. Pozitif sinyaller: Miktar seçici, sepete ekle düğmesi
    const hasUnavailableMarker =
      block.includes("Non disponibile") ||
      block.includes("ticket-type-unavailable") ||
      block.includes("ATTUALMENTE NON DISPONIBILE");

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
async function fetchFromProxy(eventUrl, eventId) {
  console.log(
    `[TOKEN-TICKETONE] 🔌 Proxy'den token isteniyor — event ${eventId}...`
  );

  const response = await axios.get(`${PROXY_BASE_URL}/api/tokens`, {
    params: { eventUrl },
    timeout: 120000, // 2 dakika — tarayıcı navigasyon uzun sürebilir
  });

  if (!response.data?.success) {
    throw new Error(response.data?.error || "Proxy bilinmeyen hata döndürdü");
  }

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
  if (!forceRefresh && cached && Date.now() - cached._harvestedAt < MAX_TOKEN_AGE_MS) {
    const signatureAge = Date.now() - cached._harvestedAt;
    if (cached.tokens.seatmapOptions && signatureAge > MAX_SIGNATURE_AGE_MS) {
      console.log(
        `[TOKEN-TICKETONE] ⏳ Signature süresi dolmuş — event ${eventId} (${Math.round(signatureAge / 60000)}dk). Yenileniyor...`
      );
      // Fall through
    } else {
      return cached.tokens;
    }
  }

  // Dosya cache kontrolü
  if (!forceRefresh && !cached) {
    const loaded = await loadPersistedTokens(eventId);
    if (loaded && cachedTokensMap[eventId]) {
      const fileCached = cachedTokensMap[eventId];
      const signatureAge = Date.now() - fileCached._harvestedAt;
      if (!fileCached.tokens.seatmapOptions || signatureAge <= MAX_SIGNATURE_AGE_MS) {
        return fileCached.tokens;
      }
      console.log(
        `[TOKEN-TICKETONE] ⏳ Dosya cache'deki signature süresi dolmuş — event ${eventId}. Yenileniyor...`
      );
    }
  }

  // Hata cooldown kontrolü
  if (forceRefresh) {
    const lastFailureTime = lastFailureTimeMap[eventId] || 0;
    const timeSinceFailure = Date.now() - lastFailureTime;
    if (timeSinceFailure < HARVEST_COOLDOWN_MS) {
      const remainingSec = Math.round((HARVEST_COOLDOWN_MS - timeSinceFailure) / 1000);
      console.warn(
        `[TOKEN-TICKETONE] ⚠️ Event ${eventId} cooldown'da (${remainingSec}s kaldı)`
      );
      if (cachedTokensMap[eventId]) return cachedTokensMap[eventId].tokens;
      const loaded = await loadPersistedTokens(eventId, true);
      if (loaded && cachedTokensMap[eventId]) {
        console.warn(`[TOKEN-TICKETONE] ⚠️ Stale token'lar kullanılıyor — event ${eventId} (cooldown aktif)`);
        return cachedTokensMap[eventId].tokens;
      }
      throw new Error(`TicketOne harvester event ${eventId} için cooldown'da ve cache yok.`);
    }
  }

  if (forceRefresh) {
    console.log(`[TOKEN-TICKETONE] ⚠️ Force refresh — event ${eventId}`);
  } else {
    console.log(`[TOKEN-TICKETONE] ⏳ Token'lar süresi dolmuş veya yok — event ${eventId}`);
  }

  // Per-event mutex ile harvest başlat
  const harvestPromise = (async () => {
    try {
      return await fetchFromProxy(eventUrl, eventId);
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
    // Fallback 1: memory cache
    if (cachedTokensMap[eventId]) {
      console.warn(`[TOKEN-TICKETONE] ⚠️ Proxy hatası, stale memory cache'e düşülüyor — event ${eventId}`);
      return cachedTokensMap[eventId].tokens;
    }
    // Fallback 2: dosya cache
    const loaded = await loadPersistedTokens(eventId, true);
    if (loaded && cachedTokensMap[eventId]) {
      console.warn(`[TOKEN-TICKETONE] ⚠️ Proxy hatası, stale dosya cache'e düşülüyor — event ${eventId}`);
      return cachedTokensMap[eventId].tokens;
    }
    throw err;
  }
}
