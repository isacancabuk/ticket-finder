/**
 * Şablon ↔ TixStock farkı (saf fonksiyonlar). Kullanım: templateChanges.js, templateService.getTemplate.
 */

/** events/details → remote biçimi (layout, şablonun saklarken kullandığı biçimle aynı) */
export const toRemote = (d) => ({
  name: d.name,
  date: d.date,
  time: d.time,
  mapUrl: d.mapUrl,
  layout: { categories: d.categories, exchanges: d.exchanges, address: d.address },
});

const sectionSets = (layout) => new Map((layout?.categories || []).map((c) => [c.name, new Set(c.sections.map((s) => s.name))]));

/**
 * Bir tarihin şablondaki hali ile TixStock'taki hali arasındaki fark.
 * @param {{ eventName, eventDate, eventTime, layout }} ev
 * @param {object|null} remote
 * @returns {null | { gone: true } | { name?, date?, time?, addedCategories, removedCategories, addedSections, removedSections, addedExchanges, removedExchanges }}
 *   null = fark yok ya da henüz kontrol edilmedi
 */
export function diffEvent(ev, remote) {
  if (!remote) return null;
  if (remote.gone) return { gone: true };
  const before = sectionSets(ev.layout);
  const after = sectionSets(remote.layout);
  const d = {
    addedCategories: [], removedCategories: [], addedSections: [], removedSections: [],
    addedExchanges: [], removedExchanges: [],
  };
  if (remote.name !== ev.eventName) d.name = { from: ev.eventName, to: remote.name };
  if (remote.date !== ev.eventDate) d.date = { from: ev.eventDate, to: remote.date };
  if ((remote.time || null) !== (ev.eventTime || null)) d.time = { from: ev.eventTime, to: remote.time };

  for (const [cat, names] of after) {
    if (!before.has(cat)) d.addedCategories.push({ category: cat, sections: [...names] });
    else {
      const added = [...names].filter((n) => !before.get(cat).has(n));
      if (added.length) d.addedSections.push({ category: cat, sections: added });
    }
  }
  for (const [cat, names] of before) {
    if (!after.has(cat)) d.removedCategories.push({ category: cat, sections: [...names] });
    else {
      const removed = [...names].filter((n) => !after.get(cat).has(n));
      if (removed.length) d.removedSections.push({ category: cat, sections: removed });
    }
  }
  const exBefore = new Map((ev.layout?.exchanges || []).map((x) => [x.id, x.title]));
  const exAfter = new Map((remote.layout?.exchanges || []).map((x) => [x.id, x.title]));
  d.addedExchanges = [...exAfter].filter(([id]) => !exBefore.has(id)).map(([id, title]) => ({ id, title }));
  d.removedExchanges = [...exBefore].filter(([id]) => !exAfter.has(id)).map(([id, title]) => ({ id, title }));

  const empty = !d.name && !d.date && !d.time && Object.values(d).every((v) => !Array.isArray(v) || !v.length);
  return empty ? null : d;
}

/**
 * Şablonun ekranda gösterilecek değişiklik özeti.
 * removedGrouped: gruptaki ama değişiklikler alınınca hiçbir tarihte bulunmayacak bloklar.
 */
export function summarizeChanges(t) {
  const events = t.events.map((e) => ({ id: e.id, eventDate: e.eventDate, checkedAt: e.remoteCheckedAt, diff: diffEvent(e, e.remote) }));
  const after = new Map();
  for (const e of t.events) {
    const layout = e.remote && !e.remote.gone ? e.remote.layout : e.layout;
    for (const [cat, names] of sectionSets(layout)) {
      if (!after.has(cat)) after.set(cat, new Set());
      names.forEach((n) => after.get(cat).add(n));
    }
  }
  const catName = new Map(t.categories.map((c) => [c.id, c.tixstockName]));
  const groupName = new Map(t.categories.flatMap((c) => c.groups.map((g) => [g.id, g.name])));
  const removedGrouped = (t.sections || [])
    .filter((s) => s.groupId && !after.get(catName.get(s.categoryId))?.has(s.sectionName))
    .map((s) => ({ category: catName.get(s.categoryId), group: groupName.get(s.groupId) || "", section: s.sectionName }));
  const checked = t.events.map((e) => e.remoteCheckedAt).filter(Boolean);
  return {
    hasChanges: events.some((e) => e.diff),
    checkedAt: checked.length ? new Date(Math.min(...checked.map((d) => new Date(d).getTime()))) : null,
    events: events.filter((e) => e.diff),
    removedGrouped,
  };
}

