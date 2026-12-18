/**
 * TixStock'ta etkinlik değişikliği tespiti (docs/event-prep/README.md §11 "2026-12-18").
 *
 * Şablonun tarihleri TixStock'tan yeniden okunur; son okunan hal PrepTemplateEvent.remote'a yazılır,
 * şablonun kendi alanlarına (layout, ad, tarih) dokunulmaz. Fark ekranda gösterilir; kullanıcı
 * "Değişiklikleri al" deyince uygulanır. Harita ayrı: TixStock'taki harita farklıysa aday olarak
 * saklanır (candidateMapId), kullanıcı karşılaştırıp geçer.
 */
import prisma from "../prisma.js";
import { fetchEventDetails } from "./tixstock/eventDetails.js";
import { TixstockError } from "./tixstock/client.js";
import { isFloorCategory } from "./floorDetect.js";
import { saveTixstockMap } from "./maps.js";
import { createDefaultFloorGroups, getTemplate } from "./templateService.js";
import { toRemote, diffEvent, summarizeChanges } from "./templateDiff.js";

const CHECK_INTERVAL_MS = 60 * 60 * 1000;

const notFound = (message = "Şablon bulunamadı") => Object.assign(new Error(message), { status: 404 });
const badRequest = (message) => Object.assign(new Error(message), { status: 400 });

/** Şablonun tarihlerini TixStock'tan okur, remote'u ve aday haritayı günceller. */
export async function checkTemplate(id) {
  const t = await prisma.prepTemplate.findUnique({
    where: { id },
    select: { id: true, mapId: true, candidateMapId: true, events: { select: { id: true, tixstockEventId: true, mapUrl: true }, orderBy: { eventDate: "asc" } } },
  });
  if (!t) throw notFound();
  const now = new Date();
  for (const e of t.events) {
    let remote;
    try {
      remote = toRemote((await fetchEventDetails([e.tixstockEventId])).get(e.tixstockEventId));
    } catch (err) {
      if (err.code !== "TIXSTOCK_EVENT_NOT_FOUND") throw err;
      remote = { gone: true };
    }
    await prisma.prepTemplateEvent.update({ where: { id: e.id }, data: { remote, remoteCheckedAt: now } });
    e.remote = remote;
  }
  // Şablon haritası ilk haritalı tarihten gelir (createTemplate ile aynı)
  const mapUrl = t.events.map((e) => (e.remote.gone ? null : e.remote.mapUrl)).find(Boolean);
  if (mapUrl) {
    const map = await saveTixstockMap(mapUrl);
    if (map) {
      const candidateMapId = map.id === t.mapId ? null : map.id;
      await prisma.prepTemplate.update({ where: { id }, data: { candidateMapId } });
      if (t.candidateMapId && t.candidateMapId !== candidateMapId) await deleteMapIfUnused(t.candidateMapId);
    }
  }
}

/**
 * "Değişiklikleri al": TixStock'taki hal şablona yazılır. Yeni kategoriler eklenir (floor ise
 * varsayılan grupla); hiçbir tarihte kalmayan satılmayacak bloklar silinir. Gruptaki kalkan bloklar
 * silinmez: kırmızı görünür ve eksik listesine girer, kullanıcı gruptan çıkarır.
 */
export async function applyTemplateChanges(id) {
  const t = await getTemplate(id);
  const summary = summarizeChanges(t);
  if (!summary.hasChanges) throw badRequest("Alınacak değişiklik yok");
  if (summary.events.some((e) => e.diff.gone)) {
    throw badRequest("Bir tarih TixStock'ta bulunamadı; önce o tarihi şablondan çıkarın");
  }

  const changed = t.events.filter((e) => diffEvent(e, e.remote));
  const knownCats = new Set(t.categories.map((c) => c.tixstockName));
  const newCats = [];
  for (const e of changed) for (const c of e.remote.layout.categories) {
    if (!knownCats.has(c.name)) { knownCats.add(c.name); newCats.push(c.name); }
  }
  const layouts = t.events.map((e) => (changed.includes(e) ? e.remote.layout : e.layout));
  const alive = new Set(layouts.flatMap((l) => (l?.categories || []).flatMap((c) => c.sections.map((s) => `${c.name}\u0000${s.name}`))));
  const catName = new Map(t.categories.map((c) => [c.id, c.tixstockName]));
  const deadExcluded = t.excludedSections.filter((s) => !alive.has(`${catName.get(s.categoryId)}\u0000${s.sectionName}`));

  let sort = Math.max(-1, ...t.categories.map((c) => c.sortOrder)) + 1;
  await prisma.$transaction([
    ...changed.map((e) => prisma.prepTemplateEvent.update({
      where: { id: e.id },
      data: { eventName: e.remote.name, eventDate: e.remote.date, eventTime: e.remote.time, mapUrl: e.remote.mapUrl, layout: e.remote.layout },
    })),
    ...newCats.map((name) => prisma.prepCategory.create({ data: { templateId: id, tixstockName: name, isFloor: isFloorCategory(name), sortOrder: sort++ } })),
    ...deadExcluded.map((s) => prisma.prepSectionAssignment.deleteMany({ where: { templateId: id, categoryId: s.categoryId, sectionName: s.sectionName, groupId: null } })),
  ]);
  await createDefaultFloorGroups(id, layouts.filter(Boolean), newCats);
  return { template: await getTemplate(id), newCategories: newCats };
}

/** Aday haritaya geç; eski harita başka şablonda kullanılmıyorsa silinir. */
export async function useCandidateMap(id) {
  const t = await prisma.prepTemplate.findUnique({ where: { id }, select: { mapId: true, candidateMapId: true } });
  if (!t) throw notFound();
  if (!t.candidateMapId) throw badRequest("Yeni harita yok");
  await prisma.prepTemplate.update({ where: { id }, data: { mapId: t.candidateMapId, candidateMapId: null } });
  if (t.mapId) await deleteMapIfUnused(t.mapId);
  return getTemplate(id);
}

async function deleteMapIfUnused(mapId) {
  const users = await prisma.prepTemplate.count({ where: { OR: [{ mapId }, { candidateMapId: mapId }] } });
  if (!users) await prisma.prepMap.deleteMany({ where: { id: mapId } });
}

/** Arşivlenmemiş ve tarihi geçmemiş şablonları sırayla kontrol eder. Token yoksa / geçersizse durur. */
export async function checkAllTemplates() {
  const today = new Date().toISOString().slice(0, 10);
  const templates = await prisma.prepTemplate.findMany({
    where: { status: { not: "ARCHIVED" }, events: { some: { eventDate: { gte: today } } } },
    select: { id: true },
  });
  let checked = 0;
  for (const { id } of templates) {
    try {
      await checkTemplate(id);
      checked++;
    } catch (err) {
      console.warn(`[event-prep] Şablon kontrolü başarısız (${id}):`, err.message);
      if (err instanceof TixstockError && /TOKEN/.test(err.code || "")) break;
    }
  }
  return { total: templates.length, checked };
}

/** Saatte bir arka plan kontrolü (API sürecinde) */
export function startTemplateChangeWatcher() {
  const run = () => checkAllTemplates()
    .then((r) => r.total && console.log(`[event-prep] TixStock değişiklik kontrolü: ${r.checked}/${r.total} şablon`))
    .catch((err) => console.warn("[event-prep] TixStock değişiklik kontrolü başarısız:", err.message));
  setTimeout(run, 60 * 1000);
  setInterval(run, CHECK_INTERVAL_MS);
}
