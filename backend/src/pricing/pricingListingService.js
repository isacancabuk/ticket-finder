import { randomUUID } from "crypto";
import prisma from "../prisma.js";
import {
  STATUS,
  STATUS_ORDER,
  ALERT_CONDITIONS,
  ALL_SITES,
  EVENT_TYPES,
  REFERENCE_RANGE,
  sourceSiteFor,
  listingSourceSite,
} from "./core/constants.js";
import { perTicket } from "./core/priceCalc.js";
import { enrichCards } from "./listingView.js";
import { syncSiteStates } from "./siteStates.js";
import { recomputeListingDecision } from "./recomputeListingDecision.js";

/* ======================================================================
 * İlan Fiyatlandırma — PricingListing CRUD (spec: header-inputs.md §4–§5)
 *
 * Bir ilan (kart) = aynı listingId'yi paylaşan, kategori başına bir satır.
 * Ortak alanlar (etkinlik, URL'ler, açıklama, broker, durum) tüm satırlara aynen yazılır.
 * ====================================================================== */

export const BROKERS = ["Cafer", "Kadir", "Okan", "Gizem"];
export { EVENT_TYPES };
// Kart durumu (backend-scheduler.md §9): yeni ilan NORMAL başlar; PRICE_UP … PRICE_DOWN decision engine'den,
// STOPPED kullanıcıdan, EXPIRED sistemden gelir. Sıra pricing/core/constants.js'teki STATUS_ORDER'da.
export const STATUSES = STATUS_ORDER;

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

/** Source site'ın link alanı (kayıtta kaynağın linki zorunlu) */
const SOURCE_URL_FIELD = {
  ticketmaster: "primaryEventUrl",
  viagogo: "viagogoEventUrl",
  stubhub: "stubhubEventUrl",
  gigsberg: "gigsbergEventUrl",
  vivid: "vividEventUrl",
  ticombo: "ticomboEventUrl",
  tixstock: "tixstockEventUrl",
};

const REFERENCE_FIELDS = ["referenceLowDual", "referenceHighDual", "referenceLowQuad", "referenceHighQuad"];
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

/**
 * Referans aralığı (source-site.md §6): gönderilmeyen alanlar yazılmaz (kayıtta DB varsayılanı 75 / 125,
 * düzenlemede mevcut değer korunur). Gönderildiyse tam sayı, 0–1000, alt < üst.
 */
function referenceFields(cat, category) {
  const out = {};
  for (const f of REFERENCE_FIELDS) {
    if (cat[f] == null || cat[f] === "") continue;
    const n = Number(cat[f]);
    if (!Number.isInteger(n) || n < REFERENCE_RANGE.min || n > REFERENCE_RANGE.max) {
      throw new ValidationError(`"${category}" referans aralığı ${REFERENCE_RANGE.min}–${REFERENCE_RANGE.max} arası tam sayı olmalı`);
    }
    out[f] = n;
  }
  for (const [k, label] of [["Dual", "2'li"], ["Quad", "4'lü"]]) {
    const low = out[`referenceLow${k}`];
    const high = out[`referenceHigh${k}`];
    if ((low == null) !== (high == null)) throw new ValidationError(`"${category}" ${label} referans aralığının iki ucu birlikte gönderilmeli`);
    if (low != null && low >= high) throw new ValidationError(`"${category}" ${label} referans aralığında alt sınır üst sınırdan küçük olmalı`);
  }
  return out;
}

/** Kategori satırının yalnızca izin verilen alanları */
function categoryRow(cat, i) {
  const category = str(cat?.category);
  if (!category) throw new ValidationError(`${i + 1}. kategorinin adı boş`);
  return {
    category,
    listingPriceDual: toCents(cat.listingPriceDual, `"${category}" 2'li ilan fiyatı`),
    listingPriceQuad: toCents(cat.listingPriceQuad, `"${category}" 4'lü ilan fiyatı`),
    ...referenceFields(cat, category),
    ...pick(cat, CATEGORY_MATCH_FIELDS),
  };
}

/**
 * Kayıttaki source site (source-site.md §5): konser → Viagogo, futbol → StubHub, "Diğer" → seçilen site
 * (Primary dahil). Kaynağın linki zorunlu. Sonradan değiştirilemez (güncelleme gövdesinden alınmaz).
 */
function resolveSourceSite(body, common) {
  const sourceSite = common.eventType === "OTHER" ? str(body.sourceSite) : sourceSiteFor(common.eventType);
  if (!ALL_SITES.includes(sourceSite)) throw new ValidationError(`sourceSite şunlardan biri olmalı: ${ALL_SITES.join(", ")}`);
  if (!common[SOURCE_URL_FIELD[sourceSite]]) throw new ValidationError("Kaynak sitenin etkinlik linki zorunludur");
  return sourceSite;
}

/** Ortak (kart düzeyi) alanlar */
function commonFields(body, { partial = false } = {}) {
  const master = pick(body.masterEvent || {}, MASTER_FIELDS);
  const urls = pick(body.urls || {}, URL_FIELDS);
  const common = { ...master, ...urls };

  if ("description" in body) common.description = str(body.description);
  if ("brooker" in body) common.brooker = str(body.brooker);
  // status gövdeden alınmaz: durdur / devam ettir endpoint'leri ve decision engine yazar (backend-scheduler.md §12)

  if (!partial || "eventType" in master) {
    if (!EVENT_TYPES.includes(common.eventType)) throw new ValidationError(`eventType şunlardan biri olmalı: ${EVENT_TYPES.join(", ")}`);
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
      card = {
        ...pick(rest, ["listingId", ...MASTER_FIELDS, ...URL_FIELDS, "description", "brooker", "status"]),
        sourceSite: listingSourceSite(row),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        categories: [],
      };
      byListing.set(row.listingId, card);
    }
    if (row.updatedAt > card.updatedAt) card.updatedAt = row.updatedAt;
    card.categories.push({
      id: row.id,
      category: row.category,
      listingPriceDual: row.listingPriceDual,
      listingPriceQuad: row.listingPriceQuad,
      ...Object.fromEntries(REFERENCE_FIELDS.map((f) => [f, row[f]])),
      ...Object.fromEntries(CATEGORY_MATCH_FIELDS.map((f) => [f, row[f]])),
    });
  }
  return [...byListing.values()];
}

/** Kart listesi (§12 Karar 1): hücre durumları, status, rozetler, vurgu; backend sıralı (status, sonra tarih) */
export async function listListings({ brooker, eventType, status } = {}) {
  const where = {};
  if (brooker) where.brooker = brooker;
  if (eventType) where.eventType = eventType;
  if (status) where.status = status;
  const rows = await prisma.pricingListing.findMany({ where, orderBy: [{ createdAt: "desc" }, { category: "asc" }] });
  return enrichCards(groupRows(rows), rows);
}

/** Tek kart (§12 Karar 3): modal ve edit ekranı; sayılar, site durumları, koşullar, önerilen fiyat */
export async function getListing(listingId) {
  const rows = await prisma.pricingListing.findMany({ where: { listingId }, orderBy: [{ createdAt: "asc" }, { category: "asc" }] });
  if (!rows.length) return null;
  const [card] = await enrichCards(groupRows(rows), rows, { detail: true, sort: false });
  return card;
}

/** Kart düzeyi alanlar (yetki kontrolü için) */
export async function getListingOwner(listingId) {
  return prisma.pricingListing.findFirst({ where: { listingId }, select: { listingId: true, brooker: true, status: true, eventDate: true, primaryEventUrl: true } });
}

/** §5.4 — tek transaction içinde tüm kategori satırları aynı listingId ile yazılır */
export async function createListing(body) {
  const common = commonFields(body);
  const categories = Array.isArray(body.categories) ? body.categories : [];
  if (!categories.length) throw new ValidationError("En az bir kategori gerekli");

  const sourceSite = resolveSourceSite(body, common);
  const listingId = randomUUID();
  const data = categories.map((c, i) => {
    const row = { ...common, ...categoryRow(c, i), sourceSite, listingId };
    if (common.eventType === "FOOTBALL") {
      row.ticketmasterOriginalCategory = null;
      row.ticketmasterSections = null;
    }
    return row;
  });

  await prisma.$transaction([prisma.pricingListing.createMany({ data })]);
  // Linki olan her site için iş satırı; ilk check hemen (§7 Karar 6)
  await syncSiteStates(listingId);
  return { listingId, count: data.length };
}

/** Category row'unun eşleştirmeyi etkileyen alanları değişti mi (§7 Karar 8) */
function matchingChanged(prev, next) {
  return prev.category !== next.category || CATEGORY_MATCH_FIELDS.some((f) => (prev[f] ?? null) !== (next[f] ?? null));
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
  // Etkinlik tipi ve kaynak sonradan değişmez (source-site.md §5 Karar 4); kaynağın linki silinemez
  delete common.eventType;
  const sourceUrlField = SOURCE_URL_FIELD[listingSourceSite(existing[0])];
  if (sourceUrlField in common && !common[sourceUrlField]) throw new ValidationError("Kaynak sitenin etkinlik linki silinemez");
  const ops = [];
  const base = existing[0];
  let recheckAll = false; // category / section değişti, ekleme ya da çıkarma var → yeniden check (§7 Karar 8)

  if (Array.isArray(body.categories)) {
    if (!body.categories.length) throw new ValidationError("En az bir kategori gerekli");
    const keepIds = new Set();
    body.categories.forEach((c, i) => {
      const row = categoryRow(c, i);
      const prev = c.id && existing.find((e) => e.id === c.id);
      if (prev) {
        keepIds.add(c.id);
        if (matchingChanged(prev, row)) recheckAll = true;
        ops.push(prisma.pricingListing.update({ where: { id: c.id }, data: { ...row, ...common } }));
      } else {
        // Yeni satır: kart düzeyi alanlar mevcut satırdan, kategoriye özel alanlar yalnızca gönderilenden
        recheckAll = true;
        const shared = {
          ...pick(base, [...MASTER_FIELDS, ...URL_FIELDS, "description", "brooker", "status"]),
          sourceSite: listingSourceSite(base),
          telegramNotify: base.telegramNotify,
          telegramMutedConditions: base.telegramMutedConditions,
        };
        ops.push(prisma.pricingListing.create({ data: { ...shared, ...row, ...common, listingId } }));
      }
    });
    // Çıkarılan category'nin satırı ve snapshot'ları silinir (cascade, §11 Karar 5)
    const removeIds = existing.filter((e) => !keepIds.has(e.id)).map((e) => e.id);
    if (removeIds.length) {
      recheckAll = true;
      ops.push(prisma.pricingListing.deleteMany({ where: { id: { in: removeIds } } }));
    }
  } else if (Object.keys(common).length) {
    ops.push(prisma.pricingListing.updateMany({ where: { listingId }, data: common }));
  }

  if (ops.length) await prisma.$transaction(ops);

  // Link eklendi / değişti / kaldırıldı → iş satırları; category / section değiştiyse tüm siteler yeniden check.
  // Yalnızca fiyat / açıklama / broker değiştiyse decision mevcut fiyatlarla yeniden hesaplanır (§7 Karar 8).
  await syncSiteStates(listingId, { previous: base, recheckAll });
  await recomputeListingDecision(listingId);
  return { listingId, recheck: recheckAll };
}

/** Listing'in tüm satırları, iş satırları, check kayıtları ve snapshot'ları (cascade) silinir (§11 Karar 6) */
export async function deleteListing(listingId) {
  const [, , { count }] = await prisma.$transaction([
    prisma.pricingSiteState.deleteMany({ where: { listingId } }),
    prisma.pricingCheckResult.deleteMany({ where: { listingId } }),
    prisma.pricingListing.deleteMany({ where: { listingId } }),
  ]);
  return count;
}

/**
 * Modal'daki kontrol geçmişi (query-modal.md §4): check kayıtları en yeni önce. Kayıtlar 30 gün tutulur.
 * `gapMs`: aynı sitenin bir önceki check'inden geçen süre (kontrol sıklığını görmek için).
 * @returns {Promise<Array|null>} listing yoksa null
 */
export async function listChecks(listingId, { site = null, limit = 1000 } = {}) {
  if (!(await getListingOwner(listingId))) return null;
  const rows = await prisma.pricingCheckResult.findMany({
    where: { listingId, ...(site ? { site } : {}) },
    orderBy: { checkedAt: "desc" },
    take: limit,
  });
  const nextOlder = new Map();
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    const prev = nextOlder.get(r.site);
    r.gapMs = prev ? r.checkedAt - prev : null;
    nextOlder.set(r.site, r.checkedAt);
  }
  return rows.map(({ id, site: s, checkedAt, success, errorMessage, errorCategory, latencyMs, requestCount, gapMs }) => ({
    id, site: s, checkedAt, success, errorMessage, errorCategory, latencyMs, requestCount, gapMs,
  }));
}

/**
 * Modal grafikleri (query-modal.md §7): listing'in tüm fiyat kayıtları, category row × site serileri halinde.
 * Fiyatlar bilet başı (each, cent); kayıtta grup toplamı olduğu için adede bölünür. İlan fiyatı kayıtta each.
 * Nokta: [zaman (ms), fiyat 2'li, fiyat 4'lü, ilan sayısı 2'li, ilan sayısı 4'lü, etkinlik toplamı, ilan fiyatı 2'li, ilan fiyatı 4'lü,
 *         referans alt 2'li, üst 2'li, alt 4'lü, üst 4'lü] (referans null = eski kayıt, 75–125)
 * `failures`: son 30 günün hatalı check'leri [site, zaman (ms)] (grafikte işaret için).
 * @returns {Promise<object|null>} listing yoksa null
 */
export async function getHistory(listingId) {
  const rows = await prisma.pricingListing.findMany({
    where: { listingId },
    orderBy: [{ createdAt: "asc" }, { category: "asc" }],
    select: {
      id: true, category: true, eventType: true, sourceSite: true, eventDate: true, listingPriceDual: true, listingPriceQuad: true, createdAt: true,
      referenceLowDual: true, referenceHighDual: true, referenceLowQuad: true, referenceHighQuad: true,
    },
  });
  if (!rows.length) return null;

  const [snaps, failed] = await Promise.all([
    prisma.pricingPriceSnapshot.findMany({
      where: { listingId },
      orderBy: { checkedAt: "asc" },
      select: {
        pricingListingId: true, site: true, checkedAt: true, priceDual: true, priceQuad: true,
        listingCountDual: true, listingCountQuad: true, eventTotalListings: true, listingPriceDual: true, listingPriceQuad: true,
        referenceLowDual: true, referenceHighDual: true, referenceLowQuad: true, referenceHighQuad: true,
      },
    }),
    prisma.pricingCheckResult.findMany({ where: { listingId, success: false }, orderBy: { checkedAt: "asc" }, select: { site: true, checkedAt: true } }),
  ]);

  const series = Object.fromEntries(rows.map((r) => [r.id, {}]));
  for (const s of snaps) {
    const bySite = series[s.pricingListingId];
    if (!bySite) continue;
    (bySite[s.site] ||= []).push([
      s.checkedAt.getTime(),
      perTicket(s.priceDual, 2),
      perTicket(s.priceQuad, 4),
      s.listingCountDual,
      s.listingCountQuad,
      s.eventTotalListings,
      s.listingPriceDual,
      s.listingPriceQuad,
      s.referenceLowDual,
      s.referenceHighDual,
      s.referenceLowQuad,
      s.referenceHighQuad,
    ]);
  }

  return {
    listingId,
    eventDate: rows[0].eventDate,
    sourceSite: listingSourceSite(rows[0]),
    startedAt: rows.reduce((min, r) => (r.createdAt < min ? r.createdAt : min), rows[0].createdAt).getTime(),
    rows: rows.map((r) => ({
      id: r.id,
      category: r.category,
      listingPriceDual: r.listingPriceDual,
      listingPriceQuad: r.listingPriceQuad,
      ...Object.fromEntries(REFERENCE_FIELDS.map((f) => [f, r[f]])),
    })),
    series,
    failures: failed.map((f) => [f.site, f.checkedAt.getTime()]),
  };
}

/* ── Aksiyonlar (§12 Karar 4) ─────────────────────────────────────────── */

export class ActionError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const FR_CHECK_NOW_MIN_GAP_MS = 10 * 60 * 1000;

/** "Şimdi kontrol et": tüm sitelerin nextCheckAt = şimdi (§7 Karar 4) */
export async function checkNow(listingId) {
  const owner = await getListingOwner(listingId);
  if (!owner) return null;
  if (owner.status === STATUS.STOPPED || owner.status === STATUS.EXPIRED) {
    throw new ActionError("Durdurulmuş ya da tarihi geçmiş ilan kontrol edilemez");
  }
  // FR'de blok riski yüzünden Primary en fazla 10 dk'da bir (primary-fr-it.md §6.6)
  const now = new Date();
  const frRecent = /ticketmaster\.fr\//i.test(owner.primaryEventUrl || "")
    ? { OR: [{ site: { not: "ticketmaster" } }, { lastCheckedAt: null }, { lastCheckedAt: { lte: new Date(now - FR_CHECK_NOW_MIN_GAP_MS) } }] }
    : {};
  const { count } = await prisma.pricingSiteState.updateMany({ where: { listingId, ...frRecent }, data: { nextCheckAt: now } });
  return { listingId, sites: count };
}

/** Durdur: status DURDURULDU; satır koşulları temizlenir, satır status'leri NORMAL (§11 Karar 2) */
export async function stopListing(listingId) {
  const owner = await getListingOwner(listingId);
  if (!owner) return null;
  if (owner.status === STATUS.EXPIRED) throw new ActionError("Tarihi geçmiş ilan durdurulamaz");
  await prisma.pricingListing.updateMany({
    where: { listingId },
    data: {
      status: STATUS.STOPPED,
      statusChangedAt: new Date(),
      statusDual: STATUS.NORMAL,
      statusQuad: STATUS.NORMAL,
      conditionsDual: [],
      conditionsQuad: [],
      decisionSiteDual: null,
      decisionSiteQuad: null,
      decisionRowId: null,
      decisionQuantity: null,
      decisionSite: null,
    },
  });
  return { listingId, status: STATUS.STOPPED };
}

/** Devam ettir: status NORMAL; iş normal sırasını bekler (nextCheckAt değişmez) (§11 Karar 3) */
export async function resumeListing(listingId) {
  const owner = await getListingOwner(listingId);
  if (!owner) return null;
  if (owner.status !== STATUS.STOPPED) throw new ActionError("Yalnızca durdurulmuş ilan devam ettirilebilir");
  await prisma.pricingListing.updateMany({ where: { listingId }, data: { status: STATUS.NORMAL, statusChangedAt: new Date() } });
  return { listingId, status: STATUS.NORMAL };
}

/** Karttaki zil ve koşul bazlı bildirim seçimi (§13 Karar 2) */
export async function setTelegramNotify(listingId, { telegramNotify, telegramMutedConditions }) {
  const data = {};
  if (telegramNotify !== undefined) {
    if (typeof telegramNotify !== "boolean") throw new ValidationError("telegramNotify true / false olmalı");
    data.telegramNotify = telegramNotify;
  }
  if (telegramMutedConditions !== undefined) {
    if (!Array.isArray(telegramMutedConditions) || telegramMutedConditions.some((c) => !ALERT_CONDITIONS.includes(c))) {
      throw new ValidationError("telegramMutedConditions geçersiz");
    }
    data.telegramMutedConditions = [...new Set(telegramMutedConditions)];
  }
  if (!Object.keys(data).length) throw new ValidationError("Değiştirilecek bildirim ayarı yok");
  const { count } = await prisma.pricingListing.updateMany({ where: { listingId }, data });
  return count ? { listingId, ...data } : null;
}
