/**
 * Haritadan blok seçimi (Faz 5): şekil durumları, grup renkleri, section atama.
 * Şekil → section eşlemesi backend'den gelir (GET /templates/:id/map, src/eventPrep/mapIndex.js).
 */

import { groupPrices, priceRows } from "./mapPrices";

export const EXCLUDED = "__excluded";

/** Diğer grupların renkleri (mor yok: mor = aktif grup) */
export const GROUP_COLORS = ["#0ea5e9", "#f59e0b", "#10b981", "#ef4444", "#ec4899", "#14b8a6", "#84cc16", "#f97316"];
export const EXCLUDED_COLOR = "#52525b";

/** Her grubun sabit rengi (şablondaki sırasıyla) */
export function groupColors(draft) {
  const m = new Map();
  let i = 0;
  for (const c of draft.categories) for (const g of c.groups) m.set(g.key, GROUP_COLORS[i++ % GROUP_COLORS.length]);
  return m;
}

/** Kategori içindeki section → sahibi (grup key ya da EXCLUDED) */
export function ownersOf(category) {
  const m = new Map();
  for (const g of category.groups) for (const n of g.sections) m.set(n, g.key);
  for (const n of category.excluded) m.set(n, EXCLUDED);
  return m;
}

export function ownerLabel(category, key) {
  if (key === EXCLUDED) return "Satılmayacak";
  const g = category.groups.find((x) => x.key === key);
  return g ? g.name || "Adsız grup" : "";
}

/**
 * Şekillerin görünüşü.
 * @param {{ id, category, kind, sections }[]} shapes
 * @param draft
 * @param {{ categoryId: string, key: string } | null} target aktif grup (yoksa sadece gösterim)
 * @returns {Map<string, { state: "active"|"group"|"excluded"|"empty"|"none", color?: string, off?: boolean, clickable?: boolean, label: string, prices?: { quantity: number, cents: number }[], priceInfo?: { name: string|null, rows: { qty: string, text: string }[] }[] }>}
 */
export function shapeViews(shapes, draft, target) {
  const colors = groupColors(draft);
  const catByName = new Map(draft.categories.map((c) => [c.tixstockName, c]));
  const owners = new Map(draft.categories.map((c) => [c.id, ownersOf(c)]));
  const activeCat = target ? draft.categories.find((c) => c.id === target.categoryId) : null;
  const out = new Map();

  for (const sh of shapes) {
    const cat = sh.category ? catByName.get(sh.category) : null;
    if (sh.kind === "none" || !cat) {
      out.set(sh.id, { state: "none", label: "" });
      continue;
    }
    const own = owners.get(cat.id);
    const keys = [...new Set(sh.sections.map((n) => own.get(n)).filter(Boolean))];
    let state = "empty";
    let color;
    if (target && keys.includes(target.key)) state = "active";
    else if (keys.some((k) => k !== EXCLUDED)) {
      state = "group";
      color = colors.get(keys.find((k) => k !== EXCLUDED));
    } else if (keys.includes(EXCLUDED)) state = "excluded";

    const off = Boolean(activeCat) && cat.id !== activeCat.id;
    const where = keys.map((k) => ownerLabel(cat, k)).join(", ");
    const priced = keys.map((k) => cat.groups.find((g) => g.key === k)).filter(Boolean);
    const names = sh.kind === "candidates" ? `${sh.sections.length} aday blok` : sh.sections.join(" / ");
    out.set(sh.id, {
      state,
      color,
      off,
      clickable: Boolean(activeCat) && !off,
      prices: priced.flatMap(groupPrices),
      // Şekle birden çok grup düşüyorsa ipucunda grup adıyla ayrılır
      priceInfo: priced.map((g) => ({ name: priced.length > 1 ? g.name || "Adsız grup" : null, rows: priceRows(groupPrices(g)) })),
      label: `${cat.ourName || cat.tixstockName} · ${names}${where ? ` — ${where}` : ""}`,
    });
  }
  return out;
}

/**
 * section'ları hedefe taşır (önce her yerden çıkarılır). targetKey null → sadece çıkarılır.
 * Kategori nesnesini değiştirir (update içinde çağrılır).
 */
export function assignSections(category, names, targetKey) {
  const drop = new Set(names);
  for (const g of category.groups) g.sections = g.sections.filter((n) => !drop.has(n));
  category.excluded = category.excluded.filter((n) => !drop.has(n));
  if (!targetKey) return;
  if (targetKey === EXCLUDED) category.excluded.push(...names);
  else category.groups.find((g) => g.key === targetKey)?.sections.push(...names);
}
