import { randomUUID } from "crypto";
import prisma from "../prisma.js";

/* ======================================================================
 * İlan Fiyatlandırma — PricingListing CRUD (spec: header-inputs.md §4–§5)
 *
 * Bir ilan (kart) = aynı listingId'yi paylaşan, kategori başına bir satır.
 * Ortak alanlar (etkinlik, URL'ler, açıklama, broker, durum) tüm satırlara aynen yazılır.
 * ====================================================================== */

export const BROKERS = ["Cafer", "Kadir", "Okan", "Gizem"];
export const EVENT_TYPES = ["CONCERT", "FOOTBALL"];
// Kart durumu: yeni ilan STABLE başlar; UP/DOWN arka plandaki fiyat karşılaştırması belirler (ileride)
export const STATUSES = ["STABLE", "UP", "DOWN", "STOPPED", "EXPIRED"];

const MASTER_FIELDS = [
  "eventType", "eventName", "eventFullName", "eventDate", "eventLocation",
  "eventCountry", "eventFootballLeague", "eventFootballSeason",
];

const URL_FIELDS = [
  "primaryEventUrl", "primarySeanceId",
  "viagogoEventUrl", "viagogoEventId",
  "stubhubEventUrl", "stubhubEventId",
  "vividEventUrl",
  "gigsbergEventUrl", "gigsbergEventId",
  "ticomboEventUrl",
  "tixstockEventUrl", "tixstockEventId", "tixstockMapUrl",
];

const SITE_PREFIXES = ["ticketmaster", "viagogo", "stubhub", "vivid", "gigsberg", "ticombo", "tixstock"];
const CATEGORY_MATCH_FIELDS = SITE_PREFIXES.flatMap((p) => [`${p}OriginalCategory`, `${p}Sections`]);

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

const str = (v) => (v == null ? null : String(v).trim() || null);

function pick(obj, fields) {
  const out = {};
  for (const f of fields) if (obj && f in obj) out[f] = str(obj[f]);
  return out;
}

function toCents(value, label) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new ValidationError(`${label} pozitif bir tam sayı (EUR cent) olmalı`);
  return n;
}

/** Kategori satırının yalnızca izin verilen alanları */
function categoryRow(cat, i) {
  const category = str(cat?.category);
  if (!category) throw new ValidationError(`${i + 1}. kategorinin adı boş`);
  return {
    category,
    listingPriceDual: toCents(cat.listingPriceDual, `"${category}" 2'li ilan fiyatı`),
    listingPriceQuad: toCents(cat.listingPriceQuad, `"${category}" 4'lü ilan fiyatı`),
    ...pick(cat, CATEGORY_MATCH_FIELDS),
  };
}

/** Ortak (kart düzeyi) alanlar */
function commonFields(body, { partial = false } = {}) {
  const master = pick(body.masterEvent || {}, MASTER_FIELDS);
  const urls = pick(body.urls || {}, URL_FIELDS);
  const common = { ...master, ...urls };

  if ("description" in body) common.description = str(body.description);
  if ("brooker" in body) common.brooker = str(body.brooker);
  if ("status" in body) common.status = str(body.status);

  if (!partial || "eventType" in master) {
    if (!EVENT_TYPES.includes(common.eventType)) throw new ValidationError("eventType CONCERT veya FOOTBALL olmalı");
  }
  if (!partial) {
    for (const f of ["eventName", "eventFullName", "eventDate"]) {
      if (!common[f]) throw new ValidationError(`${f} zorunludur`);
    }
  }
  if (common.eventDate && !/^\d{4}-\d{2}-\d{2}$/.test(common.eventDate)) {
    throw new ValidationError("eventDate YYYY-MM-DD biçiminde olmalı");
  }
  if (!partial || "brooker" in common) {
    if (!BROKERS.includes(common.brooker)) throw new ValidationError(`brooker şunlardan biri olmalı: ${BROKERS.join(", ")}`);
  }
  if ("status" in common && !STATUSES.includes(common.status)) {
    throw new ValidationError(`status şunlardan biri olmalı: ${STATUSES.join(", ")}`);
  }
  // Futbolda Primary (Ticketmaster) yoktur (§2.2.B)
  if (common.eventType === "FOOTBALL") {
    common.primaryEventUrl = null;
    common.primarySeanceId = null;
  }
  return common;
}

/** Satırları kart yapısına gruplar: { listingId, ...ortak alanlar, categories: [...] } */
function groupRows(rows) {
  const byListing = new Map();
  for (const row of rows) {
    let card = byListing.get(row.listingId);
    if (!card) {
      const { category, listingPriceDual, listingPriceQuad, ...rest } = row;
      card = { ...pick(rest, ["listingId", ...MASTER_FIELDS, ...URL_FIELDS, "description", "brooker", "status"]), createdAt: row.createdAt, updatedAt: row.updatedAt, categories: [] };
      byListing.set(row.listingId, card);
    }
    if (row.updatedAt > card.updatedAt) card.updatedAt = row.updatedAt;
    card.categories.push({
      id: row.id,
      category: row.category,
      listingPriceDual: row.listingPriceDual,
      listingPriceQuad: row.listingPriceQuad,
      ...Object.fromEntries(CATEGORY_MATCH_FIELDS.map((f) => [f, row[f]])),
    });
  }
  return [...byListing.values()];
}

export async function listListings({ brooker, eventType, status } = {}) {
  const where = {};
  if (brooker) where.brooker = brooker;
  if (eventType) where.eventType = eventType;
  if (status) where.status = status;
  const rows = await prisma.pricingListing.findMany({ where, orderBy: [{ createdAt: "desc" }, { category: "asc" }] });
  return groupRows(rows);
}

export async function getListing(listingId) {
  const rows = await prisma.pricingListing.findMany({ where: { listingId }, orderBy: { createdAt: "asc" } });
  return rows.length ? groupRows(rows)[0] : null;
}

/** §5.4 — tek transaction içinde tüm kategori satırları aynı listingId ile yazılır */
export async function createListing(body) {
  const common = commonFields(body);
  const categories = Array.isArray(body.categories) ? body.categories : [];
  if (!categories.length) throw new ValidationError("En az bir kategori gerekli");

  const listingId = randomUUID();
  const data = categories.map((c, i) => {
    const row = { ...common, ...categoryRow(c, i), listingId };
    if (common.eventType === "FOOTBALL") {
      row.ticketmasterOriginalCategory = null;
      row.ticketmasterSections = null;
    }
    return row;
  });

  await prisma.$transaction([prisma.pricingListing.createMany({ data })]);
  return { listingId, count: data.length };
}

/**
 * §5.5 — Ortak alanlar tüm satırlara uygulanır. `categories` gönderilirse satırlar senkronize edilir:
 * id'si olan güncellenir, id'siz olan eklenir, gönderilmeyen satırlar silinir.
 */
export async function updateListing(listingId, body) {
  const existing = await prisma.pricingListing.findMany({ where: { listingId } });
  if (!existing.length) return null;

  const common = commonFields(body, { partial: true });
  Object.keys(common).forEach((k) => common[k] === undefined && delete common[k]);
  const ops = [];

  if (Array.isArray(body.categories)) {
    if (!body.categories.length) throw new ValidationError("En az bir kategori gerekli");
    const base = existing[0];
    const keepIds = new Set();
    body.categories.forEach((c, i) => {
      const row = categoryRow(c, i);
      if (c.id && existing.some((e) => e.id === c.id)) {
        keepIds.add(c.id);
        ops.push(prisma.pricingListing.update({ where: { id: c.id }, data: { ...row, ...common } }));
      } else {
        // Yeni satır: kart düzeyi alanlar mevcut satırdan, kategoriye özel alanlar yalnızca gönderilenden
        const shared = pick(base, [...MASTER_FIELDS, ...URL_FIELDS, "description", "brooker", "status"]);
        ops.push(prisma.pricingListing.create({ data: { ...shared, ...row, ...common, listingId } }));
      }
    });
    const removeIds = existing.filter((e) => !keepIds.has(e.id)).map((e) => e.id);
    if (removeIds.length) ops.push(prisma.pricingListing.deleteMany({ where: { id: { in: removeIds } } }));
  } else if (Object.keys(common).length) {
    ops.push(prisma.pricingListing.updateMany({ where: { listingId }, data: common }));
  }

  if (ops.length) await prisma.$transaction(ops);
  return { listingId };
}

export async function deleteListing(listingId) {
  const { count } = await prisma.pricingListing.deleteMany({ where: { listingId } });
  return count;
}
