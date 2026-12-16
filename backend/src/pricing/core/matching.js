/* ======================================================================
 * Market listing sınıflama (§4 Matching kuralları)
 *
 * Her market listing, bir category row için şunlardan biridir:
 *   "section"  → row'un o site için kaydedilmiş section kodlarından biriyle eşleşiyor
 *   "category" → category-only (section boş ya da category adının kendisi)
 *   null       → sayılmaz (başka bir category'nin ya da seçilmemiş bir section'ın market listing'i)
 * ====================================================================== */

const SECTION_PREFIX = /^(section|sektor|sector|sec|block|blok|bloque|vak|tribune)\s+/;

/** Büyük / küçük harf, aksan ve fazla boşluklar yok sayılır ("STEHPLÄTZE" = "Stehplätze" = "stehplatze") */
export function normalizeLabel(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function stripSectionPrefix(value) {
  return value.replace(SECTION_PREFIX, "").trim();
}

function lastToken(value) {
  const parts = value.split(" ");
  return parts[parts.length - 1];
}

/**
 * Wizard'ın kaydettiği section listesini eşleştirmeye hazırlar.
 * - ", " ile birleştirilmiş metin ya da dizi kabul eder.
 * - Category adının kendisi section kodu sayılmaz (Ticombo / TixStock'ta wizard listeye ekliyor, §4 Karar 6.4).
 * - "Lower Tier - C0" (Gigsberg) biçiminde " - ", "Upper Tier › 23" (Ticombo) biçiminde " › " sonrası kısım kod
 *   olarak alınır.
 *
 * @param {string|string[]|null} rawCodes
 * @param {string[]} categoryAliases
 * @returns {string[]} normalize edilmiş kodlar
 */
export function prepareSectionCodes(rawCodes, categoryAliases = []) {
  const list = Array.isArray(rawCodes) ? rawCodes : String(rawCodes ?? "").split(",");
  const aliases = new Set(categoryAliases.map(normalizeLabel).filter(Boolean));
  const out = new Set();
  for (const raw of list) {
    let code = normalizeLabel(raw);
    if (!code || aliases.has(code)) continue;
    const separator = code.includes(" › ") ? " › " : " - ";
    const at = code.lastIndexOf(separator);
    if (at !== -1) code = code.slice(at + 3).trim();
    code = stripSectionPrefix(code);
    if (code && !aliases.has(code)) out.add(code);
  }
  return [...out];
}

/**
 * Market listing'in section'ı kodlardan biriyle eşleşiyor mu?
 * - Tam eşitlik (ön ekler atılarak: "Section 320" = "320").
 * - Tek kelimelik taraf, çok kelimelik tarafın son kelimesine eşitse ("C0" ↔ "lower ring c0").
 *   İki taraf da çok kelimeliyse yalnızca tam eşitlik ("upper ring c0" ≠ "lower ring c0").
 * - "104" ile "1045" karışmaz (kelime bazında karşılaştırma).
 */
export function sectionMatches(listingSection, preparedCodes) {
  const ls = stripSectionPrefix(normalizeLabel(listingSection));
  if (!ls) return false;
  const lsMulti = ls.includes(" ");
  for (const code of preparedCodes) {
    if (ls === code) return true;
    const codeMulti = code.includes(" ");
    if (!lsMulti && codeMulti && lastToken(code) === ls) return true;
    if (lsMulti && !codeMulti && lastToken(ls) === code) return true;
  }
  return false;
}

/** Section boş ya da category adına eşit / category adının içinde geçiyorsa category-only (§4 Karar 6.2) */
export function isCategoryOnlySection(listingSection, categoryLabels) {
  const ls = normalizeLabel(listingSection);
  if (!ls) return true;
  return categoryLabels.some((label) => {
    const l = normalizeLabel(label);
    return l && (l === ls || l.includes(ls));
  });
}

/** Market listing'in category adı row'un takma adlarından birine (normalize edilmiş) birebir eşit mi */
export function categoryMatches(categoryLabel, categoryAliases) {
  const c = normalizeLabel(categoryLabel);
  return Boolean(c) && categoryAliases.some((a) => normalizeLabel(a) === c);
}

/**
 * Bir market listing'i bir category row'a göre sınıflar (§4 Karar 6).
 *
 * @param {object} listing
 * @param {string|null} listing.section - Market listing'in section'ı
 * @param {string|null} [listing.categoryLabel] - Market listing'in sitedeki category adı
 * @param {boolean} [listing.inCategory] - Category üyeliği adaptörde belirlendiyse (ör. sunucuda category
 *   filtresiyle istendi). Verilmezse categoryLabel takma adlarla karşılaştırılır.
 * @param {object} row
 * @param {string[]} row.sectionCodes - prepareSectionCodes çıktısı
 * @param {string[]} row.categoryAliases - Row'un bu sitedeki (ve gerekiyorsa diğer sitelerdeki) category adları
 * @returns {"section"|"category"|null}
 */
export function classifyMarketListing({ section, categoryLabel = null, inCategory }, { sectionCodes, categoryAliases }) {
  if (section && sectionMatches(section, sectionCodes)) return "section";

  const member = inCategory ?? categoryMatches(categoryLabel, categoryAliases);
  if (!member) return null;

  const labels = categoryLabel ? [categoryLabel, ...categoryAliases] : categoryAliases;
  return isCategoryOnlySection(section, labels) ? "category" : null;
}
