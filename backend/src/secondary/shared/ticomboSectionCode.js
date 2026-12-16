/**
 * Ticombo'da aynı section numarası iki ayrı tribünde bulunabiliyor (ör. Bruno Mars Lisbon:
 * hem Lower Tier 23 hem Upper Tier 23). Böyle section'ların code'u category'yi de taşır:
 * "Upper Tier › 23". Manifest bu formatı üretir, availability fetcher birebir eşleştirir.
 */
const SEPARATOR = " › ";

export function buildTicomboSectionCode(category, section) {
  return `${category}${SEPARATOR}${section}`;
}

/** "Upper Tier › 23" ya da "Upper Tier › Section 23" → { category, section }; category'siz code'da null */
export function parseTicomboSectionCode(code) {
  const str = String(code || "");
  const idx = str.lastIndexOf("›");
  if (idx === -1) return null;
  const category = str.slice(0, idx).trim();
  const section = str.slice(idx + 1).trim().replace(/^section\s+/i, "");
  return category && section ? { category, section } : null;
}
