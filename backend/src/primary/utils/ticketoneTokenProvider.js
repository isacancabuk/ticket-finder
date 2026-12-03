import axios from "axios";
import { writeFile, readFile } from "fs/promises";
import path from "path";

const MAX_TOKEN_AGE_MS = 12 * 60 * 60 * 1000;
const MAX_SIGNATURE_AGE_MS = 6 * 60 * 60 * 1000;
const MAX_LITE_AGE_MS = (Number(process.env.TICKETONE_LITE_TTL_MIN) || 15) * 60 * 1000;
const MAX_STALE_FALLBACK_MS = 24 * 60 * 60 * 1000;
const MAX_LITE_STALE_MS = (Number(process.env.TICKETONE_LITE_STALE_MIN) || 45) * 60 * 1000;

function isFresh(entry) {
  if (!entry) return false;
  const age = Date.now() - entry._harvestedAt;
  if (age >= MAX_TOKEN_AGE_MS) return false;
  const isLite = entry.tokens.liteMode || !entry.tokens.seatmapOptions;
  return age <= (isLite ? MAX_LITE_AGE_MS : MAX_SIGNATURE_AGE_MS);
}

function isUsableAsStale(entry) {
  if (!entry) return false;
  const age = Date.now() - entry._harvestedAt;
  const isLite = entry.tokens.liteMode || !entry.tokens.seatmapOptions;
  return age <= (isLite ? MAX_LITE_STALE_MS : MAX_STALE_FALLBACK_MS);
}
const TOKEN_DIR = path.resolve("ticketone-tokens");
const PROXY_BASE_URL = "http://localhost:3849";

const cachedTokensMap = {};

const activeHarvestPromises = new Map();

const lastFailureTimeMap = {};
const HARVEST_COOLDOWN_MS = 60 * 1000;

const HEALTH_SYNC_INTERVAL_MS = 10 * 1000;
let globalBlockedUntil = 0;
const eventBlockedUntil = new Map();
let lastHealthSyncAt = 0;

export function getTicketOneGlobalCooldownSec() {
  const remaining = globalBlockedUntil - Date.now();
  return remaining > 0 ? Math.ceil(remaining / 1000) : 0;
}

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
  }
}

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

export function parseSeatmapEnabled(html) {
  const configRegex = /<script\s+type="application\/configuration">\s*([\s\S]*?)\s*<\/script>/gi;
  let match;
  while ((match = configRegex.exec(html)) !== null) {
    try {
      const json = JSON.parse(match[1]);
      if (typeof json.isSeatmapEnabled === "boolean") return json.isSeatmapEnabled;
    } catch {
    }
  }
  return null;
}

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
  }

  return result;
}

export function parsePriceData(html) {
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

  const fastCategories = parseFastBookingItems(html);
  if (fastCategories.length > 0) {
    console.log(
      `[TOKEN-TICKETONE] 📋 Fast booking düzeninden ${fastCategories.length} kategori parse edildi ` +
        `(${fastCategories.filter((c) => c.available).length} satışta)`
    );
    return fastCategories;
  }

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

    const hasUnavailableMarker =
      /non disponibile|attualmente non disponibile|currently not available|not available|sold out/i.test(block) ||
      block.includes("ticket-type-unavailable") ||
      block.includes('data-qa="ticket-type-availability-hint"');

    const hasAvailableMarker =
      block.includes('data-qa="addToCart"') ||
      block.includes('data-qa="quantity-selector"') ||
      block.includes("btn-add") ||
      block.includes("icon-plus") ||
      block.includes("addToBasket");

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

export function parseFastBookingItems(html) {
  const parts = String(html || "").split(/data-qa="fastBookingItem-(\d+)"/);
  const categories = [];
  for (let i = 1; i < parts.length; i += 2) {
    const index = parseInt(parts[i], 10);
    const body = parts[i + 1].split(/event-list-item-wrapper clearfix/)[0];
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

function getTokenFilePath(eventId) {
  return path.join(TOKEN_DIR, `ticketone-token-${eventId}.json`);
}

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

async function fetchFromProxy(eventUrl, eventId, forceRefresh = false) {
  console.log(
    `[TOKEN-TICKETONE] 🔌 Proxy'den token isteniyor — event ${eventId}...`
  );

  let response;
  try {
    response = await axios.get(`${PROXY_BASE_URL}/api/tokens`, {
      params: { eventUrl, ...(forceRefresh ? { forceRefresh: "true" } : {}) },
      timeout: 120000,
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

  cachedTokensMap[eventId] = { tokens, _harvestedAt: Date.now() };
  await persistTokens(eventId, tokens);

  console.log(
    `[TOKEN-TICKETONE] ✅ Proxy'den token alındı — event ${eventId} (lite=${tokens.liteMode || false})`
  );

  return tokens;
}

export async function getTicketOneTokens(eventUrl, forceRefresh = false) {
  const eventIdMatch = eventUrl.match(/[-/](\d{6,})\/?(?:\?|$|#)/);
  const eventId = eventIdMatch ? eventIdMatch[1] : "unknown";

  const existingHarvest = activeHarvestPromises.get(eventId);
  if (existingHarvest) {
    console.log(
      `[TOKEN-TICKETONE] ⏳ Event ${eventId} için harvest zaten devam ediyor, bekleniyor...`
    );
    try {
      return await existingHarvest;
    } catch {
    }
  }

  const cached = cachedTokensMap[eventId];
  if (!forceRefresh && isFresh(cached)) {
    return cached.tokens;
  }

  if (!forceRefresh && !cached) {
    const loaded = await loadPersistedTokens(eventId);
    if (loaded && cachedTokensMap[eventId]) {
      const fileCached = cachedTokensMap[eventId];
      if (isFresh(fileCached)) {
        return fileCached.tokens;
      }
    }
  }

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
