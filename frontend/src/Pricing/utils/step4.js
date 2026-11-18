import { PLATFORM_META, isValidPlatformUrl, cleanPlatformUrl, platformSearchKey, platformOrder, sourceOf } from "./platformMatching";
import { coreBlock, flattenTree, matchCategoryOnTarget } from "./sectionMatching";

/* ======================================================================
 * Adım 4 — Kategori & Section state yardımcıları (spec: header-inputs.md §2.4)
 *
 * state.step4 = {
 *   key,                       // Adım 3 çıktısı değişirse Adım 4 sıfırlanır
 *   stage: 1 | 2,              // 1: kaynak kategori/blok seçimi, 2: sıralı site doğrulama
 *   manifests: { [platform]: { status: "loading"|"ready"|"error", tree, error } },
 *   categories: [{ id, sourceName, name, included, sections: [code], targets: { [platform]: Target } }],
 *   reviewIndex, visited: [platform]
 * }
 * Target = { originalCategory, sections: [code], overlap, method, touched }
 * ====================================================================== */

/** Kaynak hariç, Adım 3'te dahil edilmiş ve URL'si geçerli hedef platformlar (doğrulama sırasıyla) */
export function targetPlatforms(state) {
  return platformOrder(state).filter((p) => {
    const st = state.platforms[p];
    return st?.enabled && isValidPlatformUrl(p, st.url);
  });
}

/** Platform → manifest isteği parametreleri */
export function manifestParams(state, platform) {
  const source = sourceOf(state);
  if (platform === source) {
    // Kaynağın linki, FR seansı ve TixStock haritası Adım 2'den
    return {
      eventUrl: cleanPlatformUrl(source, state.event[PLATFORM_META[source].urlField]),
      seanceId: source === "ticketmaster" ? state.event.primarySeanceId || null : null,
      mapUrl: source === "tixstock" ? state.event.tixstockMapUrl || null : null,
    };
  }
  const st = state.platforms[platform];
  return {
    eventUrl: cleanPlatformUrl(platform, st.url),
    seanceId: platform === "ticketmaster" ? st.seanceId || null : null,
    mapUrl: platform === "tixstock" ? st.mapUrl || null : null,
  };
}

export function step4Key(state) {
  if (!state.event || !state.platformsKey) return null;
  const targets = targetPlatforms(state).map((p) => {
    const { eventUrl, seanceId, mapUrl } = manifestParams(state, p);
    return `${p}=${eventUrl}${seanceId ? `#${seanceId}` : ""}${mapUrl ? "+map" : ""}`;
  });
  return [platformSearchKey(state), ...targets].join("|");
}

let idSeq = 0;
export const newCategoryId = () => `cat_${Date.now().toString(36)}_${idSeq++}`;

// Engelli / refakatçi erişim alanları — ilan verilmediği için varsayılan olarak dahil edilmez
const ACCESS_AREA_RE = /\b(ap|access|accessible|accessibility|wheelchair|rolstoel\w*|rollstuhl\w*|rullstol|pmr|carers?)\b/i;

/** Kaynak manifest ağacından Aşama 1'in başlangıç kategorileri */
export function initialCategories(tree) {
  return (tree?.categories || [])
    .filter((c) => c.sections.length > 0 || c.code)
    .map((c) => ({
      id: newCategoryId(),
      sourceName: c.name,
      name: c.name,
      included: !ACCESS_AREA_RE.test(c.name),
      sections: c.sections.length ? c.sections.map((s) => s.code) : [c.code],
      targets: {},
    }));
}

/** Kategorinin kaynak blok çekirdekleri */
export function categoryCores(category, sourceTree) {
  const rows = flattenTree(sourceTree);
  const byCode = new Map(rows.map((r) => [r.code, r]));
  return category.sections.map((code) => byCode.get(code)?.core ?? coreBlock(code, category.sourceName || ""));
}

/** Dokunulmamış hedef eşleşmeleri yeniden hesaplar (kullanıcı düzenlediyse korunur) */
export function autoMatchTargets(step4, platforms, sourcePlatform) {
  const sourceTree = step4.manifests[sourcePlatform]?.tree;
  if (!sourceTree) return step4;

  const categories = step4.categories.map((cat) => {
    if (!cat.included) return cat;
    const cores = categoryCores(cat, sourceTree);
    const targets = { ...cat.targets };
    platforms.forEach((p) => {
      const m = step4.manifests[p];
      if (m?.status !== "ready" || targets[p]?.touched) return;
      targets[p] = { ...matchCategoryOnTarget({ ...cat, cores }, m.tree), touched: false };
    });
    return { ...cat, targets };
  });
  return { ...step4, categories };
}

export function includedCategories(step4) {
  return (step4?.categories || []).filter((c) => c.included && c.name.trim() && c.sections.length > 0);
}

export function isStep4Complete(state) {
  const s4 = state.step4;
  if (!s4 || s4.key !== step4Key(state) || s4.stage !== 2) return false;
  if (includedCategories(s4).length === 0) return false;
  const targets = targetPlatforms(state);
  return targets.every((p) => s4.visited.includes(p));
}

/** §2.4.3 / §4 — kategori başına bir satır; Adım 5'e aktarılır */
export function buildStep4Output(state) {
  const s4 = state.step4;
  const source = sourceOf(state);
  const targets = targetPlatforms(state);
  const fieldPrefix = (p) => (p === "ticketmaster" ? "ticketmaster" : p);

  return includedCategories(s4).map((cat) => {
    const row = {
      id: cat.id, // Adım 5 fiyatlarını eşlemek için (API'ye gönderilmez)
      category: cat.name.trim(),
      [`${source}OriginalCategory`]: cat.sourceName,
      [`${source}Sections`]: cat.sections.join(", "),
    };
    targets.forEach((p) => {
      const t = cat.targets[p];
      row[`${fieldPrefix(p)}OriginalCategory`] = t?.originalCategory || null;
      row[`${fieldPrefix(p)}Sections`] = t?.sections?.length ? t.sections.join(", ") : null;
    });
    return row;
  });
}
