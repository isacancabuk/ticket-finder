import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { parseSgdPriceCents } from "./sgClient.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = path.resolve(__dirname, "../../..");
const STORE_FILE = path.join(BACKEND_DIR, "sg-known-sections.json");

let store = { byEvent: {}, byVenue: {} };
let loadedMtimeMs = -1;

function reloadIfChanged() {
  try {
    const { mtimeMs } = fs.statSync(STORE_FILE);
    if (mtimeMs === loadedMtimeMs) return;
    const parsed = JSON.parse(fs.readFileSync(STORE_FILE, "utf-8"));
    if (parsed && typeof parsed === "object") {
      store = {
        byEvent: parsed.byEvent && typeof parsed.byEvent === "object" ? parsed.byEvent : {},
        byVenue: parsed.byVenue && typeof parsed.byVenue === "object" ? parsed.byVenue : {},
      };
    }
    loadedMtimeMs = mtimeMs;
  } catch (err) {
    if (err.code === "ENOENT") loadedMtimeMs = -1;
  }
}

function persistStore() {
  const tmp = `${STORE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf-8");
  fs.renameSync(tmp, STORE_FILE);
  loadedMtimeMs = fs.statSync(STORE_FILE).mtimeMs;
}

export function stripFieldPrefix(sectionKey) {
  return String(sectionKey || "").replace(/^field_/i, "").trim().toUpperCase();
}

export function normalizeVenueKey(venueName) {
  return String(venueName || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ");
}

export function isReusableVenueCategory(groupName) {
  const clean = String(groupName || "").trim();
  if (!clean) return false;
  return /^(CAT\s*\d+|STANDING|GENERAL\s*ADMISSION|GEN\s*ADM|FLOOR|PIT|STALL|CIRCLE|BALCONY|GALLERY|VIP\s*STANDING|RESTRICTED\s*VIEW|WHEELCHAIR|PEN)/i.test(
    clean,
  );
}

function formatPriceRange(pricesCents) {
  const valid = pricesCents.filter((p) => typeof p === "number" && Number.isFinite(p));
  if (valid.length === 0) return "";
  const min = Math.min(...valid);
  const max = Math.max(...valid);
  const fmt = (c) => `$${(c / 100).toFixed(0)}`;
  return min === max ? fmt(min) : `${fmt(min)} - ${fmt(max)}`;
}

function getZonePricesCents(zone) {
  if (!Array.isArray(zone?.price)) return [];
  return zone.price
    .map((p) => parseSgdPriceCents(p?.ticketPrice))
    .filter((p) => p != null);
}

function compareDescNatural(a, b) {
  return a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });
}

function buildSubLabel(zoneKey, descUpper, siblingKeys) {
  const rawCode = stripFieldPrefix(zoneKey);
  if (rawCode === descUpper) {
    const hasExplicitA = siblingKeys.some((k) => stripFieldPrefix(k) === `${descUpper}_A`);
    if (!hasExplicitA) {
      return { code: `${descUpper}_A`, suffixLabel: "A" };
    }
  }
  const prefix = `${descUpper}_`;
  const suffix = rawCode.startsWith(prefix) ? rawCode.slice(prefix.length) : rawCode;
  return { code: rawCode, suffixLabel: suffix };
}

/**
 * Builds both event-specific sections (with live SGD prices) and reusable
 * venue-level sections (without tour-specific prices or VIP package names)
 * from a Ticketmaster SG `var zone` object.
 *
 * Exposes BOTH category codes (e.g. `CAT 2`, `CAT 1 STANDING`) and blocks
 * with separated A/B/C sub-zones (`109`, `109_A`, `109_B`, `105_A`, `105_B`).
 */
export function buildSGManifestFromZone(zoneObj, venueName = null) {
  if (!zoneObj || typeof zoneObj !== "object") {
    return { eventSections: [], venueSections: [] };
  }

  const entries = Object.entries(zoneObj).filter(([, z]) => z && typeof z === "object");
  if (entries.length === 0) {
    return { eventSections: [], venueSections: [] };
  }

  const eventSections = [];
  const venueSections = [];
  const seenEventCodes = new Set();
  const seenVenueCodes = new Set();

  // 1. Categories grouped by groupName
  const catMap = new Map();
  for (const [, z] of entries) {
    const groupRaw = String(z.groupName || "").trim();
    if (!groupRaw) continue;
    const groupUpper = groupRaw.toUpperCase();
    const order = Number(z.groupOrder) || 999;
    const prices = getZonePricesCents(z);

    if (!catMap.has(groupUpper)) {
      catMap.set(groupUpper, { groupRaw, groupUpper, order, prices: [] });
    }
    const bucket = catMap.get(groupUpper);
    bucket.order = Math.min(bucket.order, order);
    bucket.prices.push(...prices);
  }

  const sortedCats = [...catMap.values()].sort(
    (a, b) => a.order - b.order || compareDescNatural(a.groupRaw, b.groupRaw),
  );

  const venueTag = venueName ? ` (Önbellek — ${venueName})` : " (Önbellek)";

  for (const cat of sortedCats) {
    const priceStr = formatPriceRange(cat.prices);
    const label = priceStr
      ? `Kategori: ${cat.groupRaw} (${priceStr})`
      : `Kategori: ${cat.groupRaw}`;
    if (!seenEventCodes.has(cat.groupUpper)) {
      seenEventCodes.add(cat.groupUpper);
      eventSections.push({ code: cat.groupUpper, name: label, isCategory: true });
    }
    if (isReusableVenueCategory(cat.groupRaw) && !seenVenueCodes.has(cat.groupUpper)) {
      seenVenueCodes.add(cat.groupUpper);
      venueSections.push({
        code: cat.groupUpper,
        name: `Kategori: ${cat.groupRaw}${venueTag}`,
        isCategory: true,
      });
    }
  }

  // 2. Blocks grouped by description (with A/B/C sub-zones separated)
  const descMap = new Map();
  for (const [key, z] of entries) {
    const descRaw = String(z.description || stripFieldPrefix(key)).trim();
    const descUpper = descRaw.toUpperCase();
    if (!descMap.has(descUpper)) {
      descMap.set(descUpper, { descRaw, descUpper, items: [] });
    }
    descMap.get(descUpper).items.push({ key, zone: z });
  }

  const sortedDescs = [...descMap.values()].sort((a, b) =>
    compareDescNatural(a.descRaw, b.descRaw),
  );

  for (const group of sortedDescs) {
    const { descRaw, descUpper, items } = group;
    const allPrices = items.flatMap(({ zone }) => getZonePricesCents(zone));

    if (items.length === 1) {
      const { key, zone } = items[0];
      const stripped = stripFieldPrefix(key);
      const code = stripped && stripped !== descUpper ? stripped : descUpper;
      const groupRaw = String(zone.groupName || "").trim();
      const priceStr = formatPriceRange(allPrices);
      const eventName = [
        `Blok ${descRaw}`,
        groupRaw ? `— ${groupRaw}` : "",
        priceStr ? `(${priceStr})` : "",
      ]
        .filter(Boolean)
        .join(" ");

      if (!seenEventCodes.has(code)) {
        seenEventCodes.add(code);
        eventSections.push({ code, name: eventName });
      }
      if (!seenVenueCodes.has(code)) {
        seenVenueCodes.add(code);
        venueSections.push({
          code,
          name: `Blok ${descRaw}${venueTag}`,
        });
      }
      continue;
    }

    // Multiple sub-zones share the same description (e.g. 109_A + 109_B, PEN_EE + PEN_GA)
    const parentPriceStr = formatPriceRange(allPrices);
    if (!seenEventCodes.has(descUpper)) {
      seenEventCodes.add(descUpper);
      eventSections.push({
        code: descUpper,
        name: parentPriceStr
          ? `Blok ${descRaw} (Tümü — ${parentPriceStr})`
          : `Blok ${descRaw} (Tümü)`,
      });
    }
    if (!seenVenueCodes.has(descUpper)) {
      seenVenueCodes.add(descUpper);
      venueSections.push({
        code: descUpper,
        name: `Blok ${descRaw} (Tümü)${venueTag}`,
      });
    }

    const siblingKeys = items.map((i) => i.key);
    const sortedItems = [...items].sort((a, b) =>
      compareDescNatural(stripFieldPrefix(a.key), stripFieldPrefix(b.key)),
    );

    for (const { key, zone } of sortedItems) {
      const { code, suffixLabel } = buildSubLabel(key, descUpper, siblingKeys);
      const groupRaw = String(zone.groupName || "").trim();
      const priceStr = formatPriceRange(getZonePricesCents(zone));
      const eventName = [
        `Blok ${descRaw} (${suffixLabel})`,
        groupRaw ? `— ${groupRaw}` : "",
        priceStr ? `(${priceStr})` : "",
      ]
        .filter(Boolean)
        .join(" ");

      if (!seenEventCodes.has(code)) {
        seenEventCodes.add(code);
        eventSections.push({ code, name: eventName });
      }
      if (!seenVenueCodes.has(code)) {
        seenVenueCodes.add(code);
        const reusableCat = isReusableVenueCategory(groupRaw) ? ` — ${groupRaw}` : "";
        venueSections.push({
          code,
          name: `Blok ${descRaw} (${suffixLabel})${reusableCat}${venueTag}`,
        });
      }
    }
  }

  return { eventSections, venueSections };
}

/**
 * Persists known sections for both the specific SG event (`eventId`) and its venue (`venueName`)
 * so Hard Sold Out events at the same stadium/venue can still populate the Section Picker.
 */
export function rememberSgSections({ eventId, venueName, zoneObj }) {
  if (!zoneObj || typeof zoneObj !== "object") return;
  const { eventSections, venueSections } = buildSGManifestFromZone(zoneObj, venueName);
  if (eventSections.length === 0) return;

  try {
    reloadIfChanged();
    const nowIso = new Date().toISOString();
    let changed = false;

    if (eventId) {
      const key = String(eventId).trim();
      const prev = store.byEvent[key];
      const prevJson = prev ? JSON.stringify(prev.sections) : "";
      const nextJson = JSON.stringify(eventSections);
      if (prevJson !== nextJson) {
        store.byEvent[key] = {
          venueName: venueName || prev?.venueName || null,
          updatedAt: nowIso,
          sections: eventSections,
        };
        changed = true;
      }
    }

    const venueKey = normalizeVenueKey(venueName);
    if (venueKey && venueSections.length > 0) {
      const prev = store.byVenue[venueKey];
      const prevJson = prev ? JSON.stringify(prev.sections) : "";
      const nextJson = JSON.stringify(venueSections);
      if (prevJson !== nextJson) {
        store.byVenue[venueKey] = {
          venueName,
          updatedAt: nowIso,
          sections: venueSections,
        };
        changed = true;
      }
    }

    if (changed) {
      persistStore();
    }
  } catch (err) {
    console.warn("[sgKnownSections] Bölüm önbelleği yazılamadı:", err.message);
  }
}

/**
 * Returns cached sections for an eventId, or falls back to cached venue/stadium sections.
 * @returns {{ source: "event"|"venue", sections: Array<{code: string, name: string}> } | null}
 */
export function getKnownSgSections({ eventId, venueName }) {
  reloadIfChanged();
  const evKey = eventId ? String(eventId).trim() : "";
  if (evKey && Array.isArray(store.byEvent[evKey]?.sections) && store.byEvent[evKey].sections.length > 0) {
    return { source: "event", sections: store.byEvent[evKey].sections };
  }

  const venueKey = normalizeVenueKey(venueName);
  if (venueKey && Array.isArray(store.byVenue[venueKey]?.sections) && store.byVenue[venueKey].sections.length > 0) {
    return { source: "venue", sections: store.byVenue[venueKey].sections };
  }

  return null;
}
