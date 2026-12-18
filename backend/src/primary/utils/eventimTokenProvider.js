import axios from "axios";
import { writeFile, readFile, mkdir } from "fs/promises";
import path from "path";
import { getEventimPortalInfo } from "./seeticketsParser.js";
import { buildEventimV7BlockUrl } from "./ticketoneHelpers.js";
import {
  EVENTIM_HARVESTER_DEFAULTS,
  isEventimLiteTokens,
  normalizeEventimPortalKey,
} from "./eventimHarvesterPolicy.js";

// ── Konfigürasyon ─────────────────────────────────────────────────────
const MAX_TOKEN_AGE_MS = 12 * 60 * 60 * 1000; // 12 saat — metadata/categories cache ömrü
// Eventim v7 imzalı URL'ler (seatmap/mapping/availability) canlıda 24+ saat geçerliliğini korur;
// 6 saat tazelik + 400/401/403 olursa reaktif forceRefresh ile tarayıcıya neredeyse hiç yük binmez.
const MAX_SIGNATURE_AGE_MS = 6 * 60 * 60 * 1000; // 6 saat
const MAX_LITE_AGE_MS =
  (Number(process.env.EVENTIM_LITE_TTL_MIN) || EVENTIM_HARVESTER_DEFAULTS.liteCacheMin) * 60 * 1000;
const MAX_SEETICKETS_AGE_MS =
  (Number(process.env.EVENTIM_SEETICKETS_CACHE_MIN) || EVENTIM_HARVESTER_DEFAULTS.seeticketsCacheMin) * 60 * 1000;
const MAX_STALE_FALLBACK_MS = 24 * 60 * 60 * 1000; // Full mode fallback: 24 saat
const MAX_LITE_STALE_MS = (Number(process.env.EVENTIM_LITE_STALE_MIN) || 45) * 60 * 1000;
const MAX_SEETICKETS_STALE_MS = 10 * 60 * 1000; // SeeTickets SSR fallback: 10 dakika
const TOKEN_DIR = path.resolve("eventim-tokens");
const PROXY_BASE_URL = "http://localhost:3855";

const cachedTokensMap = {};
const activeHarvestPromises = new Map();
const lastFailureTimeMap = {};
const HARVEST_COOLDOWN_MS = 60 * 1000;

const HEALTH_SYNC_INTERVAL_MS = 10 * 1000;
const portalBlockedUntil = new Map();
const eventBlockedUntil = new Map();
let legacyGlobalBlockedUntil = 0;
let lastHealthSyncAt = 0;

/** Belirli bir Eventim portalı geçici global bloktaysa kalan saniyeyi döner. */
export function getEventimPortalCooldownSec(portal) {
  const key = normalizeEventimPortalKey(portal);
  const remaining = (portalBlockedUntil.get(key) || 0) - Date.now();
  return remaining > 0 ? Math.ceil(remaining / 1000) : 0;
}

/** Belirli bir Eventim portal+etkinlik geçici soğumadaysa true döner. */
export function isEventimEventCoolingDown(portal, eventId) {
  if (!eventId) return false;
  const key = `${normalizeEventimPortalKey(portal)}:${String(eventId)}`;
  const until = eventBlockedUntil.get(key);
  if (!until) return false;
  if (Date.now() >= until) {
    eventBlockedUntil.delete(key);
    return false;
  }
  return true;
}

/** Eventim harvester global blok süresi aktifse kalan saniyeyi, yoksa 0 döner. */
export function getEventimGlobalCooldownSec(portal = null) {
  if (portal) return getEventimPortalCooldownSec(portal);
  const legacyRemaining = legacyGlobalBlockedUntil - Date.now();
  if (legacyRemaining > 0) return Math.ceil(legacyRemaining / 1000);
  const portals = ["DE", "UK", "SEETICKETS"];
  let minRemaining = Infinity;
  for (const p of portals) {
    const rem = (portalBlockedUntil.get(p) || 0) - Date.now();
    if (rem <= 0) return 0;
    if (rem < minRemaining) minRemaining = rem;
  }
  return Number.isFinite(minRemaining) && minRemaining > 0
    ? Math.ceil(minRemaining / 1000)
    : 0;
}

/**
 * Eventim harvester `/health` ucundan portal ve etkinlik bazlı güvenlik bloğu durumunu senkronlar.
 */
export async function syncEventimHarvesterState({ force = false } = {}) {
  const now = Date.now();
  if (!force && now - lastHealthSyncAt < HEALTH_SYNC_INTERVAL_MS) return;
  lastHealthSyncAt = now;

  try {
    const res = await axios.get(`${PROXY_BASE_URL}/health`, {
      timeout: 3000,
      proxy: false,
    });
    const portals = res.data?.portals;
    if (portals && typeof portals === "object") {
      legacyGlobalBlockedUntil = 0;
      const activeEventKeys = new Set();
      for (const [rawPortal, snap] of Object.entries(portals)) {
        const portalKey = normalizeEventimPortalKey(rawPortal);
        const gb = snap?.globalBlock;
        if (gb?.active && Number(gb.retryInSec) > 0) {
          portalBlockedUntil.set(portalKey, Date.now() + Number(gb.retryInSec) * 1000);
        } else if (gb && !gb.active && !gb.probeInFlight) {
          portalBlockedUntil.delete(portalKey);
        }
        if (Array.isArray(snap?.blockedEvents)) {
          for (const b of snap.blockedEvents) {
            const evId = String(b?.key || "");
            if (evId && Number(b?.retryInSec) > 0) {
              const mapKey = `${portalKey}:${evId}`;
              activeEventKeys.add(mapKey);
              eventBlockedUntil.set(mapKey, Date.now() + Number(b.retryInSec) * 1000);
            }
          }
        }
      }
      for (const [mapKey, until] of eventBlockedUntil) {
        if (!activeEventKeys.has(mapKey) || until <= Date.now()) {
          eventBlockedUntil.delete(mapKey);
        }
      }
    } else {
      const gb = res.data?.globalBlock;
      if (gb?.active && Number(gb.retryInSec) > 0) {
        legacyGlobalBlockedUntil = Date.now() + Number(gb.retryInSec) * 1000;
      } else if (gb && !gb.active && !gb.probeInFlight) {
        legacyGlobalBlockedUntil = 0;
      }
    }
  } catch {
    // Harvester kapalıysa mevcut istemci durumunu koru
  }
}

const resaleCache = new Map(); // `${platformId}:${eventId}` -> { data, fetchedAt }
const RESALE_CACHE_TTL_MS =
  (Number(process.env.EVENTIM_RESALE_CACHE_SEC) || EVENTIM_HARVESTER_DEFAULTS.resaleCacheSec) * 1000;

function isFresh(entry) {
  if (!entry) return false;
  const age = Date.now() - entry._harvestedAt;
  if (entry.tokens?.engine === "seetickets") {
    return age <= MAX_SEETICKETS_AGE_MS;
  }
  if (age >= MAX_TOKEN_AGE_MS) return false;
  const isLite = isEventimLiteTokens(entry.tokens);
  return age <= (isLite ? MAX_LITE_AGE_MS : MAX_SIGNATURE_AGE_MS);
}

function isUsableAsStale(entry) {
  if (!entry) return false;
  const age = Date.now() - entry._harvestedAt;
  if (entry.tokens?.engine === "seetickets") {
    return age <= MAX_SEETICKETS_STALE_MS;
  }
  const isLite = isEventimLiteTokens(entry.tokens);
  return age <= (isLite ? MAX_LITE_STALE_MS : MAX_STALE_FALLBACK_MS);
}

// ── HTML Parsing Fonksiyonları (Harvester tarafından import edilir) ───

export function parseEventimSeatmapOptions(html) {
  const configRegex = /<script\s+type="application\/configuration">\s*([\s\S]*?)\s*<\/script>/gi;
  const decode = (s) => (s ? String(s).replace(/\\u0026/g, "&") : null);
  let resaleApiOptions = null;
  let match;

  while ((match = configRegex.exec(html || "")) !== null) {
    let configJson;
    try {
      configJson = JSON.parse(match[1]);
    } catch {
      continue;
    }

    const seatmapOptions = configJson.seatmapOptions;
    if (seatmapOptions && seatmapOptions.mappingUrl) {
      let seatPlanGroup = null;
      const packageData = configJson.packageData;
      if (packageData?.isPackage && packageData.seatPlanGroups?.length > 0) {
        seatPlanGroup = packageData.seatPlanGroups[0].tdlSeatPlanGroup || null;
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

    if (
      !resaleApiOptions &&
      configJson.seatmapConfiguration?.apiOptions &&
      (configJson.seatmapConfiguration.apiOptions.id ||
        configJson.seatmapConfiguration.apiOptions.mappingUrl)
    ) {
      resaleApiOptions = configJson.seatmapConfiguration.apiOptions;
    }
  }

  // Fallback for sold-out / waiting-list events (e.g. Sienna Spiro on eventim.co.uk):
  // <section data-c="resalewidget"> still embeds signed seatmapConfiguration.apiOptions!
  if (resaleApiOptions) {
    const rawId = String(resaleApiOptions.id || "").trim();
    const idParts = rawId.split("-");
    const cType = idParts[0] || "web";
    const cId = idParts[1] && /^\d+$/.test(idParts[1]) ? parseInt(idParts[1], 10) : undefined;
    const evId = idParts[2] || undefined;

    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(resaleApiOptions.params || {})) {
      if (v != null && v !== "") qs.set(k, String(v));
    }
    const qsStr = qs.toString();
    const suffix = qsStr ? `?${qsStr}&a_holds=1&a_rowRules=1` : "?a_holds=1&a_rowRules=1";

    return {
      additionalRequestParams: qsStr ? `&${qsStr}` : "",
      mappingUrl: resaleApiOptions.mappingUrl
        ? decode(resaleApiOptions.mappingUrl)
        : rawId
          ? `/seatmap/api/public/mapping/${rawId}${suffix}`
          : null,
      availabilityUrl: resaleApiOptions.availabilityUrl
        ? decode(resaleApiOptions.availabilityUrl)
        : rawId
          ? `/seatmap/api/public/availability/${rawId}${suffix}`
          : null,
      server: resaleApiOptions.baseUrl || "https://public-api.eventim.com",
      cId,
      cType,
      evId,
      seatPlanGroup: null,
      fromResaleWidget: true,
    };
  }

  return null;
}

export function parseEventimSeatmapEnabled(html) {
  const configRegex = /<script\s+type="application\/configuration">\s*([\s\S]*?)\s*<\/script>/gi;
  let match;
  while ((match = configRegex.exec(html || "")) !== null) {
    try {
      const json = JSON.parse(match[1]);
      if (typeof json.isSeatmapEnabled === "boolean") return json.isSeatmapEnabled;
    } catch {
      // ignore non-JSON
    }
  }
  return null;
}

export function parseEventimDateToIso(str) {
  if (!str) return null;
  const s = String(str).trim();
  const isoMatch = s.match(/(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const deOrUkMatch = s.match(/(\d{1,2})[./](\d{1,2})[./](\d{4})/);
  if (deOrUkMatch) {
    const [, dd, mm, yyyy] = deOrUkMatch;
    return `${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`;
  }
  return null;
}

/**
 * Parses event metadata from JSON-LD, falling back / enriching from
 * browser-extracted DOM / dataLayer / og:title metadata (essential for `/noapp/` & `?affiliate=` URLs).
 */
export function parseEventimMetadata(html, domMeta = null) {
  const result = { eventName: null, eventLocation: null, eventDate: null };

  const ldRegex = /<script\s+type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/gi;
  let match;
  while ((match = ldRegex.exec(html || "")) !== null) {
    try {
      const json = JSON.parse(match[1]);
      const type = String(json["@type"] || "");
      if (!type.toLowerCase().includes("event")) continue;

      if (json.name) result.eventName = String(json.name).trim();
      if (json.location) {
        const parts = [];
        if (json.location.name) parts.push(String(json.location.name).trim());
        if (json.location.address?.addressLocality) {
          parts.push(String(json.location.address.addressLocality).trim());
        }
        if (parts.length > 0) result.eventLocation = parts.join(", ");
      }
      if (json.startDate) {
        result.eventDate = parseEventimDateToIso(json.startDate);
      }
      break;
    } catch {
      // continue
    }
  }

  // Enrich from og:title in raw HTML if missing
  // DE: "André Rieu - Tour 2027 @ ZAG arena | HANNOVER - Fr., 29.01.2027"
  // UK: "Bleachers @ Eventim Apollo | LONDON - Thu., 03/12/2026"
  const ogMatch = (html || "").match(
    /<meta\b[^>]*\bproperty=(?:"og:title"|'og:title')[^>]*\bcontent=(?:"([^"]*)"|'([^']*)')/i,
  );
  const ogTitle = domMeta?.ogTitle || (ogMatch ? (ogMatch[1] ?? ogMatch[2]) : null);
  if (ogTitle && (!result.eventName || !result.eventLocation || !result.eventDate)) {
    const cleanOg = ogTitle
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .trim();
    const atParts = cleanOg.split(/\s+@\s+/);
    if (!result.eventName && atParts[0]) {
      result.eventName = atParts[0].trim();
    }
    if (atParts[1]) {
      const dateMatch = atParts[1].match(/(\d{1,2}[./]\d{1,2}[./]\d{4})/);
      if (!result.eventDate && dateMatch) {
        result.eventDate = parseEventimDateToIso(dateMatch[1]);
      }
      if (!result.eventLocation) {
        const locPart = atParts[1]
          .replace(
            /\s*-\s*(?:Mo\.|Di\.|Mi\.|Do\.|Fr\.|Sa\.|So\.|Mon\.|Tue\.|Wed\.|Thu\.|Fri\.|Sat\.|Sun\.|Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)?,?\s*\d{1,2}[./]\d{1,2}[./]\d{4}.*$/i,
            "",
          )
          .replace(/\s*\|\s*/g, ", ")
          .trim();
        if (locPart) result.eventLocation = locPart;
      }
    }
  }

  // Enrich from browser DOM / dataLayer fallback
  if (domMeta) {
    if (!result.eventName && domMeta.eventName) {
      result.eventName = String(domMeta.eventName).trim();
    }
    if (!result.eventLocation && domMeta.eventLocation) {
      result.eventLocation = String(domMeta.eventLocation).trim();
    }
    if (!result.eventDate && domMeta.eventDate) {
      result.eventDate = parseEventimDateToIso(domMeta.eventDate);
    }
  }

  return result;
}

export function parsePriceString(str) {
  if (str == null) return 0;
  const raw = String(str).replace(/&nbsp;/gi, " ");
  const hasGbp = raw.includes("£") || /&pound;/i.test(raw);
  const cleaned = raw.replace(/[€£$\s\u00A0]|&pound;|&euro;/gi, "");
  if (!cleaned) return 0;

  if (/\.\d{1,2}$/.test(cleaned)) {
    return parseFloat(cleaned.replace(/,/g, "")) || 0;
  }
  if (/,\d{1,2}$/.test(cleaned)) {
    return parseFloat(cleaned.replace(/\./g, "").replace(",", ".")) || 0;
  }
  if (hasGbp) {
    return parseFloat(cleaned.replace(/,/g, "")) || 0;
  }
  return parseFloat(cleaned.replace(/\./g, "").replace(",", ".")) || 0;
}

/**
 * Parses Eventim DE price categories using 4 strategies:
 *  1) <script type="application/configuration"> price.p<id>
 *  2) Fast booking items (data-qa="fastBookingItem-N")
 *  3) Price category / stepper cards (pc-list-number-... / data-qa="price-category")
 *  4) application/ld+json offers fallback
 */
export function parseEventimPriceData(html) {
  // Strategy 1: application/configuration JSON blocks
  const configRegex = /<script\s+type="application\/configuration">\s*([\s\S]*?)\s*<\/script>/gi;
  let match;

  while ((match = configRegex.exec(html || "")) !== null) {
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

  // Strategy 2: fast booking items
  const fastCategories = parseEventimFastBookingItems(html);
  if (fastCategories.length > 0) {
    return fastCategories;
  }

  // Strategy 3: Stepper / pc-list-number HTML cards (no-seatmap or sold-out Bestplatzbuchung)
  const cardCategories = parseEventimCategoryCards(html);
  if (cardCategories.length > 0) {
    return cardCategories;
  }

  // Strategy 4: ld+json offers fallback
  const ldMatch = (html || "").match(/<script\s+type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/i);
  if (ldMatch) {
    try {
      const json = JSON.parse(ldMatch[1]);
      const rawOffers = json?.offers?.[0]?.itemOffered?.offers || json?.offers?.itemOffered?.offers || [];
      const seen = new Set();
      const ldCats = [];
      for (const o of rawOffers) {
        const name = String(o?.category || o?.name || "").trim();
        if (!name || seen.has(name.toUpperCase())) continue;
        seen.add(name.toUpperCase());
        const priceNum = parseFloat(String(o?.price || 0).replace(",", ".")) || 0;
        const avail = String(o?.availability || "").includes("InStock");
        const currSymbol = String(o?.priceCurrency || "").toUpperCase() === "GBP" ? "£" : "€";
        ldCats.push({
          id: ldCats.length + 1,
          name,
          priceAsInt: Math.round(priceNum * 1000),
          priceEur: priceNum,
          priceCents: Math.round(priceNum * 100),
          formattedPrice:
            priceNum > 0
              ? currSymbol === "£"
                ? `£ ${priceNum.toFixed(2)}`
                : `€ ${priceNum.toFixed(2).replace(".", ",")}`
              : null,
          available: avail,
        });
      }
      if (ldCats.length > 0) return ldCats;
    } catch {
      // ignore
    }
  }

  return [];
}

export function parseEventimFastBookingItems(html) {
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
      /zurzeit nicht verfügbar|derzeit nicht verfügbar|nicht verfügbar|ausverkauft|currently unavailable|not available|sold out/i.test(
        body,
      );

    const unitValue = attr("data-unit-value");
    let priceEur = unitValue != null ? unitValue / 1000 : 0;
    const priceText = (body.match(/data-qa="fastBookingItem-\d+-price"[^>]*>\s*([^<]+)/) || [])[1] || null;
    const formattedPrice = priceText ? priceText.replace(/&nbsp;/g, " ").trim() : null;
    if (!priceEur && formattedPrice) {
      priceEur = parsePriceString(formattedPrice);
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

function parseEventimCategoryCards(html) {
  const categories = [];
  const seenNames = new Set();

  // Prefer pc-list-number-... blocks
  const formRegex = /data-qa="pc-list-number-([^"]+)"/g;
  let formMatch;
  const categoryNames = [];
  while ((formMatch = formRegex.exec(html || "")) !== null) {
    const name = formMatch[1].replace(/&amp;/g, "&").trim();
    if (name && !seenNames.has(name.toUpperCase())) {
      seenNames.add(name.toUpperCase());
      categoryNames.push(name);
    }
  }

  for (const name of categoryNames) {
    const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const blockRegex = new RegExp(
      `pc-list-number-${escapedName}"[\\s\\S]*?(?=pc-list-number-|<\\/form>|$)`,
      "i",
    );
    const block = (blockRegex.exec(html) || [])[0] || "";

    let priceEur = 0;
    let formattedPrice = null;
    const priceMatch = block.match(/data-qa="tickettypeItem-price"[^>]*>\s*([^<]+)/);
    if (priceMatch) {
      formattedPrice = priceMatch[1].replace(/&nbsp;/g, " ").trim();
      priceEur = parsePriceString(formattedPrice);
    }

    const unitMatch = block.match(/data-unit-value="(\d+)"/);
    if (!priceEur && unitMatch) {
      priceEur = parseInt(unitMatch[1], 10) / 1000;
    }

    const hasUnavailableMarker =
      /zurzeit nicht verfügbar|derzeit nicht verfügbar|nicht verfügbar|ausverkauft|currently unavailable|not available|sold out/i.test(
        block,
      ) ||
      block.includes("ticket-type-unavailable") ||
      block.includes('data-qa="ticket-type-availability-hint"');

    const hasAvailableMarker =
      block.includes('data-qa="addToCart"') ||
      block.includes('data-qa="quantity-selector"') ||
      block.includes("Anzahl erhöhen") ||
      block.includes("Increase quantity") ||
      block.includes("js-stepper") ||
      block.includes("btn-add") ||
      block.includes("icon-plus") ||
      block.includes("addToBasket");

    const maxMatch = block.match(/data-max="(\d+)"/);
    const maxAmount = maxMatch ? parseInt(maxMatch[1], 10) : undefined;

    categories.push({
      id: categories.length + 1,
      name,
      priceAsInt: Math.round(priceEur * 1000),
      priceEur,
      priceCents: Math.round(priceEur * 100),
      formattedPrice,
      available: !hasUnavailableMarker && hasAvailableMarker,
      ...(maxAmount && maxAmount > 0 ? { maxAmount } : {}),
    });
  }

  if (categories.length > 0) return categories;

  // Fallback for `.pc-list-category` blocks without `pc-list-number-...`
  const cardParts = String(html || "").split(/data-qa="price-category"/);
  for (let i = 1; i < cardParts.length; i++) {
    const block = cardParts[i].split(/<\/form>/i)[0];
    const nameMatch = block.match(/pc-list-category[^>]*>\s*<span>\s*([^<]+)/);
    const name = nameMatch ? nameMatch[1].replace(/&amp;/g, "&").trim() : null;
    if (!name || seenNames.has(name.toUpperCase())) continue;
    seenNames.add(name.toUpperCase());

    let priceEur = 0;
    let formattedPrice = null;
    const priceMatch = block.match(/data-qa="tickettypeItem-price"[^>]*>\s*([^<]+)/);
    if (priceMatch) {
      formattedPrice = priceMatch[1].replace(/&nbsp;/g, " ").trim();
      priceEur = parsePriceString(formattedPrice);
    }

    const hasUnavailableMarker =
      /zurzeit nicht verfügbar|derzeit nicht verfügbar|nicht verfügbar|ausverkauft|currently unavailable|not available|sold out/i.test(
        block,
      ) ||
      block.includes("ticket-type-unavailable");

    const hasAvailableMarker =
      block.includes('data-qa="addToCart"') ||
      block.includes('data-qa="quantity-selector"') ||
      block.includes("Anzahl erhöhen") ||
      block.includes("Increase quantity") ||
      block.includes("js-stepper") ||
      block.includes("icon-plus");

    categories.push({
      id: categories.length + 1,
      name,
      priceAsInt: Math.round(priceEur * 1000),
      priceEur,
      priceCents: Math.round(priceEur * 100),
      formattedPrice,
      available: !hasUnavailableMarker && hasAvailableMarker,
    });
  }

  return categories;
}

// ── Dosya Persistansı ─────────────────────────────────────────────────

function getTokenCacheKey(eventUrl, eventId) {
  const portal = getEventimPortalInfo(eventUrl).portal;
  return `${portal}:${eventId}`;
}

function getTokenFilePath(portal, eventId) {
  return path.join(TOKEN_DIR, `eventim-token-${portal.toLowerCase()}-${eventId}.json`);
}

function getLegacyDeTokenFilePath(eventId) {
  return path.join(TOKEN_DIR, `eventim-token-${eventId}.json`);
}

async function loadPersistedTokens(portal, eventId, ignoreExpiry = false) {
  const cacheKey = `${portal}:${eventId}`;
  const candidates =
    portal === "DE"
      ? [getTokenFilePath(portal, eventId), getLegacyDeTokenFilePath(eventId)]
      : [getTokenFilePath(portal, eventId)];

  for (const filePath of candidates) {
    try {
      const raw = await readFile(filePath, "utf-8");
      const data = JSON.parse(raw);
      if (data && data.tokens && data._harvestedAt) {
        const age = Date.now() - data._harvestedAt;
        if (ignoreExpiry || age < MAX_TOKEN_AGE_MS) {
          cachedTokensMap[cacheKey] = {
            tokens: data.tokens,
            _harvestedAt: data._harvestedAt,
          };
          return true;
        }
      }
    } catch {
      // ignore missing/corrupt
    }
  }
  return false;
}

async function persistTokens(portal, eventId, tokens) {
  const filePath = getTokenFilePath(portal, eventId);
  try {
    await mkdir(TOKEN_DIR, { recursive: true });
    await writeFile(
      filePath,
      JSON.stringify({ tokens, _harvestedAt: Date.now() }, null, 2),
      "utf-8",
    );
  } catch (err) {
    console.error(
      `[TOKEN-EVENTIM] ⚠️ Token persist hatası — event ${portal}:${eventId}: ${err.message}`,
    );
  }
}

// ── HTTP Proxy Client ─────────────────────────────────────────────────

async function fetchFromProxy(eventUrl, eventId, portalInfo, forceRefresh = false) {
  const portal = normalizeEventimPortalKey(portalInfo.portal);
  const cacheKey = `${portal}:${eventId}`;
  console.log(
    `[TOKEN-EVENTIM] 🔌 Proxy'den token isteniyor — ${cacheKey}...`,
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
      throw new Error(
        "EVENTIM_HARVESTER_DOWN: Eventim Harvester'a bağlanılamadı (localhost:3855). Harvester çalışmıyor olabilir.",
      );
    }
    if (err.response?.status === 503 && err.response?.data?.blocked) {
      const retryInSec = Number(err.response.data.retryInSec) || 180;
      const untilMs = Date.now() + retryInSec * 1000;
      const portalKey = normalizeEventimPortalKey(err.response.data.portal || portal);
      if (err.response.data.globalCooldown) {
        portalBlockedUntil.set(portalKey, untilMs);
      } else if (eventId && eventId !== "unknown") {
        eventBlockedUntil.set(`${portalKey}:${String(eventId)}`, untilMs);
      }
      throw new Error(
        err.response.data.error ||
          `Eventim güvenlik bloğu — ${retryInSec} sn soğumada`,
      );
    }
    throw new Error(err.response?.data?.error || err.message);
  }

  if (!response.data?.success) {
    throw new Error(response.data?.error || "Proxy bilinmeyen hata döndürdü");
  }

  portalBlockedUntil.delete(portal);
  if (eventId) eventBlockedUntil.delete(`${portal}:${String(eventId)}`);
  legacyGlobalBlockedUntil = 0;
  const tokens = response.data.tokens;
  cachedTokensMap[cacheKey] = { tokens, _harvestedAt: Date.now() };
  await persistTokens(portal, eventId, tokens);

  if (portalInfo.platformId && Array.isArray(tokens.resaleOffers)) {
    resaleCache.set(`${portalInfo.platformId}:${eventId}`, {
      data: tokens.resaleOffers,
      fetchedAt: Date.now(),
    });
  }

  console.log(
    `[TOKEN-EVENTIM] ✅ Proxy'den token alındı — ${cacheKey} (engine=${tokens.engine || "cts"}, lite=${tokens.liteMode || false})`,
  );

  return tokens;
}

export async function getEventimTokens(eventUrl, forceRefresh = false) {
  const portalInfo = getEventimPortalInfo(eventUrl);
  const eventIdMatch = String(eventUrl || "").match(/[-/](\d{5,})\/?(?:\?|$|#)/);
  const eventId = eventIdMatch ? eventIdMatch[1] : "unknown";
  const cacheKey = getTokenCacheKey(eventUrl, eventId);

  const existingHarvest = activeHarvestPromises.get(cacheKey);
  if (existingHarvest) {
    try {
      return await existingHarvest;
    } catch {
      // fall through and try fresh
    }
  }

  const cached = cachedTokensMap[cacheKey];
  if (!forceRefresh && isFresh(cached)) {
    return cached.tokens;
  }

  if (!forceRefresh && !cached) {
    const loaded = await loadPersistedTokens(portalInfo.portal, eventId);
    if (loaded && cachedTokensMap[cacheKey] && isFresh(cachedTokensMap[cacheKey])) {
      return cachedTokensMap[cacheKey].tokens;
    }
  }

  const portalKey = normalizeEventimPortalKey(portalInfo.portal);
  const portalCooldownSec = getEventimPortalCooldownSec(portalKey);
  const eventCooling = isEventimEventCoolingDown(portalKey, eventId);
  if (portalCooldownSec > 0 || eventCooling) {
    if (!cachedTokensMap[cacheKey]) await loadPersistedTokens(portalInfo.portal, eventId, true);
    if (isUsableAsStale(cachedTokensMap[cacheKey])) {
      return cachedTokensMap[cacheKey].tokens;
    }
    throw new Error(
      portalCooldownSec > 0
        ? `Eventim [${portalKey}] güvenlik bloğu aktif — ${portalCooldownSec} sn sonra tekrar denenecek.`
        : `Eventim etkinlik ${portalKey}:${eventId} geçici blok soğumasında.`,
    );
  }

  const lastFailureTime = lastFailureTimeMap[cacheKey] || 0;
  const timeSinceFailure = Date.now() - lastFailureTime;
  if (lastFailureTime > 0 && timeSinceFailure < HARVEST_COOLDOWN_MS) {
    if (!cachedTokensMap[cacheKey]) await loadPersistedTokens(portalInfo.portal, eventId, true);
    if (isUsableAsStale(cachedTokensMap[cacheKey])) {
      return cachedTokensMap[cacheKey].tokens;
    }
    throw new Error(
      `Eventim harvester ${cacheKey} için cooldown'da ve yeterince yeni token yok.`,
    );
  }

  const harvestPromise = (async () => {
    try {
      return await fetchFromProxy(eventUrl, eventId, portalInfo, forceRefresh);
    } catch (err) {
      lastFailureTimeMap[cacheKey] = Date.now();
      throw err;
    } finally {
      activeHarvestPromises.delete(cacheKey);
    }
  })();

  activeHarvestPromises.set(cacheKey, harvestPromise);

  try {
    return await harvestPromise;
  } catch (err) {
    if (!cachedTokensMap[cacheKey]) await loadPersistedTokens(portalInfo.portal, eventId, true);
    const stale = cachedTokensMap[cacheKey];
    if (isUsableAsStale(stale)) {
      return stale.tokens;
    }
    throw err;
  }
}

/**
 * Fetches integrated Eventim Resale offers via the harvester's live browser context
 * (requires Akamai telemetry on `api-cloud.eventim.com`). Non-fatal: returns [] on failure.
 */
export async function getEventimResaleOffers(eventId, platformId = 1, origin = null) {
  const cacheKey = `${platformId}:${eventId}`;
  const cached = resaleCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < RESALE_CACHE_TTL_MS) {
    return cached.data;
  }

  const targetOrigin =
    origin || (Number(platformId) === 5 ? "https://www.eventim.co.uk" : "https://www.eventim.de");
  const portalKey = normalizeEventimPortalKey(targetOrigin);

  if (getEventimPortalCooldownSec(portalKey) > 0) {
    return cached?.data || [];
  }

  try {
    const res = await axios.get(`${PROXY_BASE_URL}/api/resale`, {
      params: { eventId, platformId, origin: targetOrigin },
      timeout: 20000,
      proxy: false,
    });
    const offers = Array.isArray(res.data?.offers) ? res.data.offers : [];
    resaleCache.set(cacheKey, { data: offers, fetchedAt: Date.now() });
    return offers;
  } catch (err) {
    console.warn(
      `[TOKEN-EVENTIM] ⚠️ Resale offers alınamadı (event ${platformId}:${eventId}): ${err.message}`,
    );
    return cached?.data || [];
  }
}

/**
 * Fallback helper: fetches an allowlisted `public-api.eventim.com` JSON URL inside
 * the harvester's browser context when plain axios gets 403/401.
 */
export async function proxyEventimJson(url, origin = null) {
  const res = await axios.get(`${PROXY_BASE_URL}/api/proxy-json`, {
    params: { url, ...(origin ? { origin } : {}) },
    timeout: 25000,
    proxy: false,
  });
  if (!res.data?.success) {
    throw new Error(res.data?.error || "Eventim proxy-json başarısız");
  }
  return res.data.data;
}

// ── Eventim v7 Sub-Block (Entrance) Cache & Loader ────────────────────
const BLOCK_ENTRANCE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const blockEntranceCache = new Map(); // `${seatmapKey}:${blockId}` -> { entrances, seatToEntrance, fetchedAt }

/**
 * Fetches `/seatmap/api/public/seatmap/{key}/block/{blockId}` for seated Eventim v7
 * macro-blocks so grouped blocks like Eventim Apollo "Circle" expand into individual
 * sub-blocks ("Circle Block 1" .. "Circle Block 11").
 *
 * Only emits sub-blocks when a block contains >= 2 distinct `entrance` names.
 */
export async function fetchEventimSubBlockEntrances({
  seatmapData,
  seatmapUrl,
  headers,
  origin = null,
  locale = "en",
}) {
  const resultMap = new Map();
  if (!seatmapData?.areas || !seatmapUrl) return resultMap;

  const allBlocks = (seatmapData.areas || []).flatMap((a) => a?.blocks || []);
  const seatedBlocks = allBlocks.filter(
    (b) => Array.isArray(b?.rows) && b.rows.length > 0 && b?.id != null,
  );
  if (seatedBlocks.length === 0) return resultMap;

  const candidates = (
    seatedBlocks.length <= 12
      ? seatedBlocks
      : seatedBlocks.filter((b) => b.rows.length >= 30)
  ).slice(0, 12);
  if (candidates.length === 0) return resultMap;

  const seatmapKey = seatmapData.seatmapKey || seatmapData.seatmapId || seatmapUrl.split("?")[0];
  const now = Date.now();
  const toFetch = [];

  for (const b of candidates) {
    const cacheKey = `${seatmapKey}:${b.id}`;
    const cached = blockEntranceCache.get(cacheKey);
    if (cached && now - cached.fetchedAt < BLOCK_ENTRANCE_CACHE_TTL_MS) {
      if (cached.entrances.length >= 2) {
        resultMap.set(b.id, {
          entrances: cached.entrances,
          seatToEntrance: cached.seatToEntrance,
        });
      }
    } else {
      toFetch.push(b);
    }
  }

  if (toFetch.length > 0) {
    await Promise.all(
      toFetch.map(async (b) => {
        const blockUrl = buildEventimV7BlockUrl(seatmapUrl, b.id);
        if (!blockUrl) return;
        let payload = null;
        try {
          payload = (await axios.get(blockUrl, { headers, timeout: 12000 })).data;
        } catch (err) {
          const st = err.response?.status;
          if (st === 401 || st === 403) {
            payload = await proxyEventimJson(blockUrl, origin).catch(() => null);
          }
        }
        if (!payload || !Array.isArray(payload.seatInfos)) return;

        const seatToEntrance = new Map();
        const distinct = new Set();
        for (const info of payload.seatInfos) {
          const ent = String(info?.entrance || "").trim();
          if (!ent) continue;
          distinct.add(ent);
          if (info?.id != null) seatToEntrance.set(info.id, ent);
        }

        const entrances = Array.from(distinct).sort((a, x) =>
          a.localeCompare(x, locale, { numeric: true }),
        );
        const cacheKey = `${seatmapKey}:${b.id}`;
        blockEntranceCache.set(cacheKey, {
          entrances,
          seatToEntrance,
          fetchedAt: Date.now(),
        });

        if (entrances.length >= 2) {
          resultMap.set(b.id, { entrances, seatToEntrance });
        }
      }),
    );
  }

  return resultMap;
}
