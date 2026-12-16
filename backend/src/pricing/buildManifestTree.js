const cleanLabel = (s) => String(s || "").replace(/\s+/g, " ").trim();
const isAllCaps = (s) => s === s.toUpperCase() && s !== s.toLowerCase();
/** "MIDDLE TIER" → "Middle Tier" (map labels); short codes like "VIP" / "GA" stay as-is */
const titleCase = (s) =>
  s.length <= 4 ? s : s.toLowerCase().replace(/(^|[\s\-/(])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase());

/**
 * Flat manifest list → category tree for the listing-pricing wizard (header-inputs.md §2.4).
 *
 * Manifest services return `{ code, name, category?, isCategory? }` items. Codes are kept
 * exactly as the site's availability fetcher expects them (e.g. Gigsberg "Upper Tier - C2").
 *
 * @param {Array<{code: string, name: string, category?: string|null, isCategory?: boolean}>} sections
 * @returns {{
 *   categories: Array<{ name: string, code: string|null, sections: Array<{code: string, name: string}> }>,
 *   loose: Array<{code: string, name: string}>
 * }}
 *   - `categories[].code`: the category itself as a search code (when the site offers one)
 *   - `loose`: blocks without a known category (e.g. Ticketmaster UK, TixStock SVG blocks)
 */
export function buildManifestTree(sections) {
  const byKey = new Map();
  const loose = [];
  const seenCodes = new Set();

  const ensureCategory = (rawName) => {
    const name = cleanLabel(rawName);
    const key = name.toUpperCase();
    let cat = byKey.get(key);
    if (!cat) {
      cat = { name, code: null, sections: [] };
      byKey.set(key, cat);
    } else if (isAllCaps(cat.name) && !isAllCaps(name)) {
      // Prefer "Lower Tier" over map label "LOWER TIER"
      cat.name = name;
    }
    return cat;
  };

  for (const item of sections || []) {
    // "Section 23 (tüm kategoriler)" (Ticombo): wizard works per category, the category entries are enough
    if (!item?.code || item.isAllCategories) continue;
    const codeKey = item.code.toUpperCase();

    if (item.isCategory) {
      const cat = ensureCategory(item.category || item.name);
      if (!cat.code) cat.code = item.code;
      continue;
    }

    if (seenCodes.has(codeKey)) continue;
    seenCodes.add(codeKey);
    const entry = { code: item.code, name: cleanLabel(item.name || item.code) };

    if (item.category) ensureCategory(item.category).sections.push(entry);
    else loose.push(entry);
  }

  const categories = [...byKey.values()].map((c) => (isAllCaps(c.name) ? { ...c, name: titleCase(c.name) } : c));
  return { categories, loose };
}
