/* ======================================================================
 * Adım 4 — Blok normalizasyonu ve çapraz platform kategori eşleştirme
 * Spec: header-inputs.md §2.4.5 (konser) ve §2.4.9 (futbol)
 *
 * Her site aynı fiziksel bloğu farklı yazar ("101", "LOWER 101", "Section 101",
 * "Lower Tier - 101", "1-101", "102AP", "Gegengerade R"). Karşılaştırma bu
 * yazımların ortak çekirdeği (core) üzerinden yapılır; kayıt ise her sitenin
 * kendi kodu ile (fetcher'ların beklediği format) tutulur.
 * ====================================================================== */

function fold(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

const GA_RE = /\b(STAND|STND\d*|STANDING|FLOOR|FLRAP|PISTA|STEHPLATZ\w*|STEHPLAETZE|INNENRAUM|FOSSE|DEBOUT|VLOER|STAANPLAATS\w*|PLYTA|PARKETT|GA|GENERAL ADMISSION|SRO)\b/;
// Sahne önü / Golden Circle: "Golden Circle", "GC", "Pit", "Front of Stage", "FOS"
const FRONT_RE = /\b(GOLDEN CIRCLE|GOLDEN|GC|PIT|FRONT OF STAGE|FRONT STAGE|FOS|EARLY ENTRY|CARRE OR)\b/;
const AWAY_RE = /\b(GAST\w*|AWAY|VISITORS?|DEPLASMAN)\b/;
const LOUNGE_RE = /\b(LOUNGE|HANGOUT|CLUB|SUITE|BOX|LOGE|VIP|HOSPITALITY|BUSINESS)\b/;

/**
 * Bir bölüm adını karşılaştırılabilir çekirdeğe indirger.
 *   "LOWER 101" / "Section 101" / "Lower Tier - 101" / "1-101" / "102AP" → "101" | "102"
 *   "Gegengerade R" / "Haupttribüne D" → "R" | "D"
 *   "STAND" / "Floor Standing" / "Stehplatz" → "GA_FLOOR"
 *   "Gastbereich - Away Fans" → "AWAY_FANS"
 *   "Golden Circle" / "GC" / "Pit" → "FRONT_STAGE"
 * @param {string} name
 * @param {string} [categoryName] — bölüm kategorinin kendisiyse (örn. "KAT. 1") çekirdeği yoktur
 */
export function coreBlock(name, categoryName = "") {
  const up = fold(name);
  if (!up) return null;

  if (AWAY_RE.test(up)) return "AWAY_FANS";
  if (FRONT_RE.test(up) && !/\d{2,}/.test(up)) return "FRONT_STAGE";

  // Bölüm kategorinin kendisiyse ("KAT. 1" bölümü "Kat. 1" kategorisinde) blok çekirdeği yoktur;
  // ayakta alanı gibi semantik alanlar ("GENERAL ADMISSION") hariç
  if (categoryName && up === fold(categoryName)) {
    return GA_RE.test(up) && !/\d/.test(up) ? "GA_FLOOR" : null;
  }

  // Kıta Avrupası Ticketmaster kat öneki: "1-101", "U-201", "0-1", "TR-100"
  const stripped = up.replace(/^[0-9A-Z]{1,3}-(?=\S)/, "");

  const tokens = stripped.split(/[\s\-–›/]+/).filter(Boolean);
  const last = tokens[tokens.length - 1] || "";
  const nums = stripped.match(/\d{1,4}/g) || [];

  // 1. Çok haneli blok numarası (son sayı): "KAT. 1 101" → 101, "STEHPLATZ 109 - STANDING" → 109, "102AP" → 102
  const lastBig = [...nums].reverse().find((n) => n.length >= 2);
  if (lastBig) return String(Number(lastBig));

  // 2. Ayakta / saha içi: "STAND", "STND1", "FLRAP", "Floor Standing", "Stehplatz"
  if (GA_RE.test(stripped)) return "GA_FLOOR";

  // 3. Harf+rakam blokları: "D1", "LOWER D2", "C0"
  if (/^[A-Z]{1,2}\d{1,2}$/.test(last)) return last;

  // 4. Futbol harf blokları: "GEGENGERADE R" → "R"
  if (/^[A-Z]{1,2}$/.test(last)) return last;

  // 5. Tek haneli sektör ("0-1" → "1"); "KAT. 1" gibi kategori numaraları hariç
  if (nums.length && !/^(KAT\.?|CAT\.?|CATEGORY|CATEGORIA|CATEGORIE|KATEGORIE)\s*\d+$/.test(stripped)) {
    return String(Number(nums[nums.length - 1]));
  }

  return stripped;
}

/** Kategori adını semantik bir aileye indirger (blok kesişimi yoksa yedek eşleştirme için) */
export function categoryFamily(name) {
  const up = fold(name);
  if (AWAY_RE.test(up)) return "AWAY";
  if (FRONT_RE.test(up)) return "FRONT";
  if (GA_RE.test(up)) return "GA";
  if (LOUNGE_RE.test(up)) return "LOUNGE";
  if (/\b(LOWER|UNTERRANG|1E RING|BAS|BENEDEN|INFERIOR)\b/.test(up)) return "LOWER";
  if (/\b(MIDDLE|MITTELRANG)\b/.test(up)) return "MIDDLE";
  if (/\b(UPPER|OBERRANG|2E RING|HAUT|BOVEN|SUPERIOR|BALKONG)\b/.test(up)) return "UPPER";
  return up;
}

/** Manifest ağacındaki tüm bölümler (kategori adıyla birlikte) */
export function flattenTree(tree) {
  if (!tree) return [];
  const rows = [];
  for (const cat of tree.categories || []) {
    for (const s of cat.sections) rows.push({ ...s, category: cat.name, core: coreBlock(s.name || s.code, cat.name) });
  }
  for (const s of tree.loose || []) rows.push({ ...s, category: null, core: coreBlock(s.name || s.code) });
  return rows;
}

/**
 * Kaynak kategorinin hedef sitedeki karşılığını bulur.
 * @param {{ name: string, sourceName: string|null, cores: string[] }} sourceCat
 * @param {object} targetTree - /api/pricing/manifest yanıtı
 * @returns {{ originalCategory: string|null, sections: string[], overlap: number, method: "blocks"|"name"|"none" }}
 */
export function matchCategoryOnTarget(sourceCat, targetTree) {
  const rows = flattenTree(targetTree);
  // Ayakta / deplasman kategorileri kendi kodlarıyla da aranabilir (TixStock "Floor Standing" yalnızca kategori olarak gelir)
  for (const cat of targetTree?.categories || []) {
    const core = coreBlock(cat.name);
    if (cat.code && ["GA_FLOOR", "AWAY_FANS", "FRONT_STAGE"].includes(core) && !rows.some((r) => r.code === cat.code)) {
      rows.push({ code: cat.code, name: cat.name, category: cat.name, core });
    }
  }
  const sourceCores = new Set(sourceCat.cores.filter(Boolean));

  // 1. Blok kesişimi: kaynak çekirdekleri hedefte hangi bölümlere denk geliyor?
  const matchedRows = rows.filter((r) => r.core && sourceCores.has(r.core));
  const matchedCores = new Set(matchedRows.map((r) => r.core));
  const overlap = sourceCores.size ? matchedCores.size / sourceCores.size : 0;

  // Eşleşen blokların en çok düştüğü hedef kategori
  const votes = new Map();
  matchedRows.forEach((r) => r.category && votes.set(r.category, (votes.get(r.category) || 0) + 1));
  let bestCategory = null;
  votes.forEach((count, cat) => {
    if (!bestCategory || count > votes.get(bestCategory)) bestCategory = cat;
  });

  // 2. İsim eşleşmesi: birebir ad ("Lower Tier" = "Lower Tier") veya semantik aile (LOUNGE, GA, ...)
  const names = [sourceCat.sourceName, sourceCat.name].filter(Boolean);
  const targetCats = targetTree?.categories || [];
  const exactName = targetCats.find((c) => names.some((n) => fold(n) === fold(c.name)));
  const families = new Set(names.map(categoryFamily));
  const familyName = exactName || targetCats.find((c) => families.has(categoryFamily(c.name)));

  if (!matchedRows.length) {
    // Hedefte blok listesi yoksa (örn. Ticombo "Floor Standing") yalnızca isimle eşleşir
    if (!familyName) return { originalCategory: null, sections: [], overlap: 0, method: "none", categoryWide: false };
    const sections = familyName.code ? [familyName.code] : familyName.sections.map((s) => s.code);
    return { originalCategory: familyName.name, sections, overlap: 0, method: "name", categoryWide: Boolean(familyName.code) };
  }

  // Bloklar kategorisiz havuzdan geldiyse (TM UK, TixStock SVG) aile benzerliğiyle kategori eklenmez
  const originalCategory = bestCategory || exactName?.name || null;
  const targetCat = targetCats.find((c) => c.name === originalCategory);
  const sections = matchedRows.map((r) => r.code);

  // Hedef kategori yalnızca satıştaki birkaç bloğu listeliyorsa (Ticombo/TixStock feed),
  // kategori düzeyindeki ilanları da yakalamak için kategorinin kendi kodu eklenir.
  const sparse = targetCat && targetCat.sections.length < Math.max(1, sourceCores.size / 2);
  const categoryWide = Boolean(targetCat?.code && sparse);
  if (categoryWide) sections.unshift(targetCat.code);

  return {
    originalCategory,
    sections: [...new Set(sections)],
    overlap,
    method: "blocks",
    categoryWide,
  };
}
