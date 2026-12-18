/**
 * Etkinlik Hazırlık şablonları: oluşturma, okuma, kaydetme (Save draft), tarih ekle/çıkar,
 * kopyalama, arşivleme (docs/event-prep/backend.md).
 */
import prisma from "../prisma.js";
import { fetchEventDetails, cityFromAddress } from "./tixstock/eventDetails.js";
import { isFloorCategory } from "./floorDetect.js";
import { assignFirstSeats } from "./firstSeat.js";
import { saveTixstockMap, getMap } from "./maps.js";
import { extractShapeIds, buildMapIndex, prepareInlineSvg, mapCoverage } from "./mapIndex.js";
import { validateTemplate } from "./validation.js";
import { summarizeChanges, diffEvent } from "./templateDiff.js";

export const DEFAULT_SHIP_DAYS_BEFORE = 2;
/** Floor grubunda açılan ilan satırları (frontend prepUtils.defaultQuantities ile aynı) */
export const FLOOR_LISTING_QUANTITIES = [2, 2, 4, 4, 6, 6, 8, 10];
const STATUSES = ["DRAFT", "SENT", "ARCHIVED"];

const badRequest = (message) => Object.assign(new Error(message), { status: 400 });
const notFound = (message = "Şablon bulunamadı") => Object.assign(new Error(message), { status: 404 });

/** YYYY-MM-DD − n gün */
export function shiftDate(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** TixStock detayından PrepTemplateEvent satırı */
function eventRowFromDetails(d) {
  return {
    tixstockEventId: d.tixstockEventId,
    eventName: d.name,
    eventDate: d.date,
    eventTime: d.time,
    dateToShip: shiftDate(d.date, -DEFAULT_SHIP_DAYS_BEFORE),
    mapUrl: d.mapUrl,
    layout: { categories: d.categories, exchanges: d.exchanges, address: d.address },
  };
}

/** Birden çok tarihin kategori adlarını ilk görülme sırasıyla birleştirir */
function unionCategoryNames(detailsList) {
  const names = [];
  for (const d of detailsList) for (const c of d.categories) if (!names.includes(c.name)) names.push(c.name);
  return names;
}

const TEMPLATE_INCLUDE = {
  events: { orderBy: { eventDate: "asc" } },
  categories: {
    orderBy: { sortOrder: "asc" },
    include: {
      groups: {
        orderBy: { sortOrder: "asc" },
        include: {
          listings: { orderBy: { sortOrder: "asc" } },
          sections: { select: { sectionName: true }, orderBy: { sectionName: "asc" } },
        },
      },
    },
  },
  sections: { select: { categoryId: true, sectionName: true, groupId: true } },
  candidateMap: { select: { id: true } },
};

/** Şablonun tamamı; satılmayacak section'lar ayrıca listelenir */
export async function getTemplate(id) {
  const t = await prisma.prepTemplate.findUnique({ where: { id }, include: TEMPLATE_INCLUDE });
  if (!t) throw notFound();
  const out = {
    ...t,
    categories: t.categories.map((c) => ({
      ...c,
      groups: c.groups.map((g) => ({ ...g, sections: g.sections.map((s) => s.sectionName) })),
    })),
    excludedSections: t.sections.filter((s) => !s.groupId).map(({ categoryId, sectionName }) => ({ categoryId, sectionName })),
  };
  out.changes = summarizeChanges(out);
  return out;
}

/**
 * Haritadan seçim için şablonun haritası (sayfaya gömülecek SVG) + şekil → section eşlemesi.
 * Eşleme şablon tarihlerinin section birleşimiyle yapılır; DB'de saklanmaz.
 */
export async function getTemplateMap(id, { candidate = false } = {}) {
  const t = await prisma.prepTemplate.findUnique({
    where: { id },
    select: { mapId: true, candidateMapId: true, events: { select: { layout: true } } },
  });
  if (!t) throw notFound();
  const mapId = candidate ? t.candidateMapId : t.mapId;
  if (!mapId) return { svg: null, shapes: [], noShape: [], coverage: null };
  const map = await getMap(mapId);
  if (!map || !/svg/i.test(map.mime)) return { svg: null, shapes: [], noShape: [], coverage: null };

  const union = new Map();
  for (const ev of t.events) {
    for (const c of ev.layout?.categories || []) {
      if (!union.has(c.name)) union.set(c.name, new Set());
      for (const sec of c.sections || []) union.get(c.name).add(sec.name);
    }
  }
  const categories = [...union].map(([name, set]) => ({ name, sections: [...set] }));
  const svg = Buffer.from(map.content).toString("utf8");
  const index = buildMapIndex(extractShapeIds(svg), categories);
  return { mapId, svg: prepareInlineSvg(svg), ...index, coverage: mapCoverage(index, categories) };
}

/** Şablon listesi (arşiv hariç, istenirse status/broker filtresi) */
export async function listTemplates({ status, broker } = {}) {
  const where = {
    status: status && STATUSES.includes(status) ? status : { not: "ARCHIVED" },
    ...(broker ? { broker } : {}),
  };
  const rows = await prisma.prepTemplate.findMany({
    where,
    orderBy: { updatedAt: "desc" },
    select: {
      id: true, name: true, broker: true, artist: true, city: true, venueName: true, status: true,
      createdAt: true, updatedAt: true, sentAt: true, copiedFromId: true,
      candidateMapId: true,
      events: {
        select: { tixstockEventId: true, eventName: true, eventDate: true, eventTime: true, layout: true, remote: true },
        orderBy: { eventDate: "asc" },
      },
      _count: { select: { sections: true } },
    },
  });
  return rows.map(({ candidateMapId, events, ...t }) => ({
    ...t,
    hasChanges: Boolean(candidateMapId) || events.some((e) => diffEvent(e, e.remote)),
    events: events.map(({ layout: _l, remote: _r, ...e }) => e),
  }));
}

/**
 * Seçilen TixStock etkinlik(ler)inden şablon oluşturur: layout, harita, kategoriler (floor tespiti),
 * date to ship (2 gün önce), sanatçı / şehir / mekan otomatik.
 * @param {{ tixstockEventIds: string[], name?: string, broker: string }} input
 */
export async function createTemplate({ tixstockEventIds, name, broker }) {
  const ids = [...new Set((tixstockEventIds || []).filter(Boolean))];
  if (!ids.length) throw badRequest("En az bir TixStock etkinliği seçilmeli");
  if (!broker?.trim()) throw badRequest("Broker seçilmeli");

  const details = await fetchEventDetails(ids);
  const list = ids.map((id) => details.get(id));
  const first = list[0];
  const map = await saveTixstockMap(list.find((d) => d.mapUrl)?.mapUrl);

  const created = await prisma.prepTemplate.create({
    data: {
      name: name?.trim() || `${first.name} · ${first.address.split(",")[0] || ""}`.trim(),
      broker: broker.trim(),
      artist: first.performers[0] || first.name,
      city: cityFromAddress(first.address) || null,
      venueName: first.address || null,
      mapId: map?.id ?? null,
      events: { create: list.map(eventRowFromDetails) },
      categories: {
        create: unionCategoryNames(list).map((n, i) => ({ tixstockName: n, isFloor: isFloorCategory(n), sortOrder: i })),
      },
    },
    select: { id: true },
  });
  await createDefaultFloorGroups(created.id, list);
  return getTemplate(created.id);
}

/**
 * Floor kategorileri gruplanmış açılır: kategorinin bütün blokları tek grupta, varsayılan floor satırları,
 * fiyat boş (kullanıcı doğrudan fiyat girer; gerekirse grubu böler). Sadece grubu olmayan floor kategorilerine.
 * @param {string} templateId
 * @param {{ categories: { name: string, sections: { name: string }[] }[] }[]} detailsList TixStock detayları ya da tarihlerin layout'u
 * @param {string[]} [onlyCategoryNames] verilirse sadece bu kategoriler (değişiklik alınınca yeni gelenler)
 */
export async function createDefaultFloorGroups(templateId, detailsList, onlyCategoryNames) {
  if (onlyCategoryNames && !onlyCategoryNames.length) return;
  const cats = await prisma.prepCategory.findMany({
    where: { templateId, isFloor: true, groups: { none: {} }, ...(onlyCategoryNames ? { tixstockName: { in: onlyCategoryNames } } : {}) },
    select: { id: true, tixstockName: true },
  });
  for (const c of cats) {
    const sections = [];
    for (const d of detailsList) {
      for (const s of d.categories.find((x) => x.name === c.tixstockName)?.sections || []) {
        if (!sections.includes(s.name)) sections.push(s.name);
      }
    }
    if (!sections.length) continue;
    const rows = assignFirstSeats(FLOOR_LISTING_QUANTITIES.map((quantity) => ({ quantity, firstSeat: null, price: null })));
    await prisma.$transaction(async (tx) => {
      const group = await tx.prepGroup.create({
        data: {
          categoryId: c.id,
          name: c.tixstockName,
          listings: { create: rows.map((r, i) => ({ ...r, sortOrder: i })) },
        },
        select: { id: true },
      });
      await tx.prepSectionAssignment.createMany({
        data: sections.map((sectionName) => ({ templateId, categoryId: c.id, sectionName, groupId: group.id })),
        skipDuplicates: true,
      });
    });
  }
}

// ── Save draft ─────────────────────────────────────────────────────────

const toIntOrNull = (v) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Math.round(Number(v)) : NaN);

/**
 * Formun tamamını kaydeder. Gruplar, ilan satırları ve section atamaları silinip yeniden yazılır.
 * payload: {
 *   name, broker, artist, city, venueName, ticketType, subTicketType, inHand,
 *   events: [{ id, dateToShip }],
 *   categories: [{ id, ourName, faceValue, isFloor,
 *                  groups: [{ name, restrictionIds, sections: [name], listings: [{ quantity, firstSeat, price }] }] }],
 *   excludedSections: [{ categoryId, sectionName }]
 * }  (faceValue / price EUR cent)
 */
export async function saveTemplate(id, payload = {}) {
  const t = await prisma.prepTemplate.findUnique({
    where: { id },
    select: { id: true, events: { select: { id: true } }, categories: { select: { id: true } } },
  });
  if (!t) throw notFound();
  const eventIds = new Set(t.events.map((e) => e.id));
  const categoryIds = new Set(t.categories.map((c) => c.id));

  // Section tekilliği: (kategori, ad) bir grupta ya da satılmayacak listesinde, tek yerde
  const seen = new Set();
  const dupes = [];
  const claim = (categoryId, sectionName) => {
    const key = `${categoryId}\u0000${sectionName}`;
    if (seen.has(key)) dupes.push(sectionName);
    seen.add(key);
  };

  const categories = (payload.categories || []).map((c) => {
    if (!categoryIds.has(c.id)) throw badRequest("Şablona ait olmayan kategori");
    const faceValue = toIntOrNull(c.faceValue);
    if (Number.isNaN(faceValue)) throw badRequest("Face value sayı olmalı");
    const groups = (c.groups || []).map((g, gi) => {
      const sections = [...new Set((g.sections || []).map((s) => String(s).trim()).filter(Boolean))];
      sections.forEach((s) => claim(c.id, s));
      const rows = (g.listings || []).map((r) => {
        const quantity = toIntOrNull(r.quantity);
        const firstSeat = toIntOrNull(r.firstSeat);
        const price = toIntOrNull(r.price);
        if (!(quantity > 0)) throw badRequest("İlan adedi pozitif tam sayı olmalı");
        if (Number.isNaN(firstSeat) || Number.isNaN(price)) throw badRequest("First seat ve fiyat sayı olmalı");
        return { quantity, firstSeat, price };
      });
      return {
        name: String(g.name ?? "").trim(),
        restrictionIds: (g.restrictionIds || []).map(Number).filter(Number.isFinite),
        sortOrder: gi,
        sections,
        listings: assignFirstSeats(rows).map((r, ri) => ({ ...r, sortOrder: ri })),
      };
    });
    return {
      id: c.id,
      ourName: c.ourName?.trim() || null,
      faceValue,
      isFloor: Boolean(c.isFloor),
      groups,
    };
  });

  const excluded = (payload.excludedSections || []).map((s) => {
    if (!categoryIds.has(s.categoryId)) throw badRequest("Şablona ait olmayan kategori");
    const sectionName = String(s.sectionName ?? "").trim();
    claim(s.categoryId, sectionName);
    return { categoryId: s.categoryId, sectionName };
  });
  if (dupes.length) throw badRequest(`Bu section'lar birden çok yerde seçilmiş: ${[...new Set(dupes)].join(", ")}`);

  const scalar = {};
  for (const k of ["name", "broker"]) {
    if (payload[k] !== undefined) {
      if (!String(payload[k]).trim()) throw badRequest(k === "name" ? "Düzen adı boş olamaz" : "Broker boş olamaz");
      scalar[k] = String(payload[k]).trim();
    }
  }
  for (const k of ["artist", "city", "venueName", "ticketType", "subTicketType"]) {
    if (payload[k] !== undefined) scalar[k] = payload[k] ? String(payload[k]).trim() : null;
  }
  if (payload.inHand !== undefined) scalar.inHand = Boolean(payload.inHand);
  if (scalar.ticketType && scalar.ticketType !== "eticket") scalar.subTicketType = null;

  await prisma.$transaction(async (tx) => {
    await tx.prepTemplate.update({ where: { id }, data: scalar });

    for (const e of payload.events || []) {
      if (!eventIds.has(e.id)) throw badRequest("Şablona ait olmayan tarih");
      if (e.dateToShip !== undefined) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(e.dateToShip))) throw badRequest("Date to ship YYYY-MM-DD olmalı");
        await tx.prepTemplateEvent.update({ where: { id: e.id }, data: { dateToShip: e.dateToShip } });
      }
    }

    if (payload.categories !== undefined || payload.excludedSections !== undefined) {
      await tx.prepSectionAssignment.deleteMany({ where: { templateId: id } });
      await tx.prepGroup.deleteMany({ where: { category: { templateId: id } } });
    }

    for (const c of categories) {
      await tx.prepCategory.update({
        where: { id: c.id },
        data: { ourName: c.ourName, faceValue: c.faceValue, isFloor: c.isFloor },
      });
      for (const g of c.groups) {
        const group = await tx.prepGroup.create({
          data: {
            categoryId: c.id,
            name: g.name,
            restrictionIds: g.restrictionIds,
            sortOrder: g.sortOrder,
            listings: { create: g.listings },
          },
          select: { id: true },
        });
        if (g.sections.length) {
          await tx.prepSectionAssignment.createMany({
            data: g.sections.map((sectionName) => ({ templateId: id, categoryId: c.id, sectionName, groupId: group.id })),
          });
        }
      }
    }
    if (excluded.length) {
      await tx.prepSectionAssignment.createMany({
        data: excluded.map((s) => ({ templateId: id, categoryId: s.categoryId, sectionName: s.sectionName, groupId: null })),
      });
    }
  });

  return getTemplate(id);
}

// ── Tarih ekle / çıkar ─────────────────────────────────────────────────

/** TixStock etkinliğini şablona tarih olarak ekler; yeni kategori adları satır olarak eklenir */
export async function addTemplateEvent(id, tixstockEventId) {
  const t = await prisma.prepTemplate.findUnique({
    where: { id },
    select: { events: { select: { tixstockEventId: true } }, categories: { select: { tixstockName: true, sortOrder: true } } },
  });
  if (!t) throw notFound();
  if (t.events.some((e) => e.tixstockEventId === tixstockEventId)) throw badRequest("Bu tarih şablonda zaten var");

  const d = (await fetchEventDetails([tixstockEventId])).get(tixstockEventId);
  const existing = new Set(t.categories.map((c) => c.tixstockName));
  let sort = Math.max(-1, ...t.categories.map((c) => c.sortOrder)) + 1;
  await prisma.$transaction([
    prisma.prepTemplateEvent.create({ data: { templateId: id, ...eventRowFromDetails(d) } }),
    ...d.categories
      .filter((c) => !existing.has(c.name))
      .map((c) => prisma.prepCategory.create({ data: { templateId: id, tixstockName: c.name, isFloor: isFloorCategory(c.name), sortOrder: sort++ } })),
  ]);
  return getTemplate(id);
}

export async function removeTemplateEvent(id, eventId) {
  const events = await prisma.prepTemplateEvent.findMany({ where: { templateId: id }, select: { id: true } });
  if (!events.length) throw notFound();
  if (!events.some((e) => e.id === eventId)) throw notFound("Tarih bulunamadı");
  if (events.length === 1) throw badRequest("Şablonun son tarihi çıkarılamaz");
  await prisma.prepTemplateEvent.delete({ where: { id: eventId } });
  return getTemplate(id);
}

// ── Kopyalama ve arşiv ─────────────────────────────────────────────────

/**
 * "Bu şablondan yeni şablon oluştur". tixstockEventIds verilirse yeni şablon o etkinliklere bağlanır;
 * kategori ve section'lar isimle eşleşir, eşleşmeyenler kopyalanmaz ve raporda döner.
 * @returns {{ template, unmatched: { categories: string[], sections: { category: string, section: string }[] } }}
 */
export async function copyTemplate(id, { name, broker, tixstockEventIds } = {}) {
  const src = await getTemplate(id);

  let eventRows;
  let layoutCats; // Map<categoryName, Set<sectionName>> (yeni etkinliklerin birleşimi)
  let mapId = src.mapId;
  let header = { artist: src.artist, city: src.city, venueName: src.venueName };
  const newIds = [...new Set((tixstockEventIds || []).filter(Boolean))];

  if (newIds.length) {
    const details = await fetchEventDetails(newIds);
    const list = newIds.map((x) => details.get(x));
    eventRows = list.map(eventRowFromDetails);
    layoutCats = new Map();
    for (const d of list) for (const c of d.categories) {
      if (!layoutCats.has(c.name)) layoutCats.set(c.name, new Set());
      c.sections.forEach((s) => layoutCats.get(c.name).add(s.name));
    }
    mapId = (await saveTixstockMap(list.find((d) => d.mapUrl)?.mapUrl))?.id ?? null;
    header = { artist: list[0].performers[0] || list[0].name, city: cityFromAddress(list[0].address) || null, venueName: list[0].address || null };
  } else {
    eventRows = src.events.map(({ tixstockEventId, eventName, eventDate, eventTime, dateToShip, mapUrl, layout }) => ({
      tixstockEventId, eventName, eventDate, eventTime, dateToShip, mapUrl, layout,
    }));
  }

  const unmatched = { categories: [], sections: [] };
  const catNames = layoutCats ? [...layoutCats.keys()] : src.categories.map((c) => c.tixstockName);
  const sectionOk = (catName, s) => !layoutCats || layoutCats.get(catName)?.has(s);

  const created = await prisma.$transaction(async (tx) => {
    const t = await tx.prepTemplate.create({
      data: {
        name: name?.trim() || `${src.name} (kopya)`,
        broker: broker?.trim() || src.broker,
        ...header,
        ticketType: src.ticketType,
        subTicketType: src.subTicketType,
        inHand: src.inHand,
        mapId,
        copiedFromId: src.id,
        events: { create: eventRows },
      },
      select: { id: true },
    });

    for (const [i, catName] of catNames.entries()) {
      const old = src.categories.find((c) => c.tixstockName === catName);
      const cat = await tx.prepCategory.create({
        data: {
          templateId: t.id,
          tixstockName: catName,
          ourName: old?.ourName ?? null,
          faceValue: old?.faceValue ?? null,
          isFloor: old ? old.isFloor : isFloorCategory(catName),
          sortOrder: i,
        },
        select: { id: true },
      });
      if (!old) continue;
      for (const g of old.groups) {
        const sections = g.sections.filter((s) => {
          const ok = sectionOk(catName, s);
          if (!ok) unmatched.sections.push({ category: catName, section: s });
          return ok;
        });
        const group = await tx.prepGroup.create({
          data: {
            categoryId: cat.id,
            name: g.name,
            restrictionIds: g.restrictionIds,
            sortOrder: g.sortOrder,
            listings: { create: g.listings.map(({ quantity, firstSeat, price, sortOrder }) => ({ quantity, firstSeat, price, sortOrder })) },
          },
          select: { id: true },
        });
        if (sections.length) {
          await tx.prepSectionAssignment.createMany({
            data: sections.map((sectionName) => ({ templateId: t.id, categoryId: cat.id, sectionName, groupId: group.id })),
          });
        }
      }
      const excluded = src.excludedSections.filter((s) => s.categoryId === old.id && sectionOk(catName, s.sectionName));
      if (excluded.length) {
        await tx.prepSectionAssignment.createMany({
          data: excluded.map((s) => ({ templateId: t.id, categoryId: cat.id, sectionName: s.sectionName, groupId: null })),
        });
      }
    }
    for (const c of src.categories) {
      if (!catNames.includes(c.tixstockName) && c.groups.length) unmatched.categories.push(c.tixstockName);
    }
    return t;
  });

  return { template: await getTemplate(created.id), unmatched };
}

export async function archiveTemplate(id) {
  const res = await prisma.prepTemplate.updateMany({ where: { id }, data: { status: "ARCHIVED" } });
  if (!res.count) throw notFound();
  return { ok: true };
}

export async function getTemplateValidation(id) {
  return validateTemplate(await getTemplate(id));
}

/** Bir mekanda satılmayacak olarak işaretlenen section'lar (sadece bilgi; §2.2) */
export async function listUnsoldSections(venueName) {
  if (!venueName?.trim()) throw badRequest("Mekan adı gerekli");
  const rows = await prisma.prepSectionAssignment.findMany({
    where: { groupId: null, template: { venueName: venueName.trim() } },
    select: {
      sectionName: true,
      category: { select: { tixstockName: true, ourName: true } },
      template: { select: { id: true, name: true, artist: true, status: true, updatedAt: true } },
    },
    orderBy: [{ sectionName: "asc" }],
  });
  return rows;
}
