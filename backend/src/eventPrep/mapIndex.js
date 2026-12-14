/**
 * Haritadan section seçimi (Faz 5, D13): TixStock SVG şekilleri ↔ şablonun section adları.
 *
 * TixStock haritasında her blok `<g data-section="kategori_blok">` (ör. `lower-tier_110`).
 * Eşleme kuralı (docs/event-prep/README.md D13c):
 *   - kategori: slug(TixStock kategori adı) === şekil öneki
 *   - kesin: slug(section adı − kategori öneki − "Section/Block…" kelimesi) === şekil soneki
 *            (ya da slug(section adı) === sonek). Tarihlere göre farklı adlar ("110" / "Lower Tier 110")
 *            aynı şekle düşer; şekle tıklayınca ikisi birlikte seçilir.
 *   - aday: section adının son parçası şekil sonekine eşit (Ernst-Happel: `mittelrang_a` →
 *           "Mittelrang B2 – A", "Mittelrang B3 – A"…). Kesin eşleşmenin dışında da aday varsa
 *           şekil "candidates" olur; kullanıcı listeden seçer (hiçbiri önceden seçili değil).
 *   - none: kategorisi ya da section'ı bulunmayan şekiller (sahne, gri alanlar) → tıklanamaz.
 */

export const slug = (s) =>
  String(s ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const GENERIC_PREFIX = /^\s*(section|sec|block|blok|sektor|sector)\b\.?\s*/i;

/** Section adının şekil soneki biçimi: kategori öneki ve "Section/Block" kelimesi atılır */
export function sectionKey(categoryName, sectionName) {
  let rest = String(sectionName);
  if (rest.toLowerCase().startsWith(String(categoryName).toLowerCase())) rest = rest.slice(categoryName.length);
  rest = rest.replace(GENERIC_PREFIX, "");
  return slug(rest);
}

/** Section adının son parçası ("Mittelrang B2 – A" → "a") */
export const sectionTail = (name) => slug(String(name).trim().split(/[\s–—-]+/).pop());

/** SVG'deki şekil kimlikleri (belge sırasıyla, tekil) */
export function extractShapeIds(svg) {
  return [...new Set([...String(svg).matchAll(/data-section\s*=\s*"([^"]+)"/g)].map((m) => m[1]))];
}

/**
 * @param {string[]} shapeIds
 * @param {{ name: string, sections: string[] }[]} categories şablon tarihlerinin birleşimi
 * @returns {{ shapes: { id: string, category: string|null, kind: "exact"|"candidates"|"none", sections: string[] }[],
 *             noShape: { category: string, sections: string[] }[] }}
 */
export function buildMapIndex(shapeIds, categories) {
  const bySlug = new Map(categories.map((c) => [slug(c.name), c]));
  const used = new Map(categories.map((c) => [c.name, new Set()]));

  const shapes = shapeIds.map((id) => {
    const cut = id.indexOf("_");
    const prefix = cut === -1 ? id : id.slice(0, cut);
    const rest = cut === -1 ? "" : id.slice(cut + 1);
    const cat = bySlug.get(prefix);
    if (!cat || !rest) return { id, category: cat?.name ?? null, kind: "none", sections: [] };

    const exact = cat.sections.filter((n) => sectionKey(cat.name, n) === rest || slug(n) === rest);
    const tails = cat.sections.filter((n) => sectionTail(n) === rest && slug(n) !== slug(cat.name));
    const extra = tails.filter((n) => !exact.includes(n));

    let kind = "none";
    let sections = [];
    if (exact.length && !extra.length) {
      kind = "exact";
      sections = exact;
    } else if (exact.length + extra.length) {
      kind = "candidates";
      sections = [...exact, ...extra];
    }
    // Aday şekilleri "haritada var" saymıyoruz: kesin şekli olmayan section'lar listede de görünür
    if (kind === "exact") sections.forEach((n) => used.get(cat.name).add(n));
    return { id, category: cat.name, kind, sections };
  });

  const noShape = categories
    .map((c) => ({ category: c.name, sections: c.sections.filter((n) => !used.get(c.name).has(n)) }))
    .filter((c) => c.sections.length);

  return { shapes, noShape };
}

/**
 * SVG içindeki <style> kurallarını `.ep-map` altına alır: harita sayfaya gömülünce `.st0`, `.block`
 * gibi sınıflar sayfanın geri kalanına (ve sayfanın stilleri haritaya) taşmasın.
 */
export function scopeSvgStyles(svg, scope = ".ep-map") {
  return String(svg).replace(/<style([^>]*)>([\s\S]*?)<\/style\s*>/gi, (_m, attrs, css) => {
    const scoped = css.replace(/(^|})(\s*)([^{}@]+)\{/g, (_r, close, ws, selectors) => {
      const list = selectors
        .split(",")
        .map((sel) => sel.trim())
        .filter(Boolean)
        .map((sel) => `${scope} ${sel}`)
        .join(", ");
      return `${close}${ws}${list} {`;
    });
    return `<style${attrs}>${scoped}</style>`;
  });
}

/** SVG'yi sayfaya gömmeye hazırlar: XML başlığı atılır, stiller kapsama alınır */
export function prepareInlineSvg(svg) {
  return scopeSvgStyles(String(svg).replace(/<\?xml[\s\S]*?\?>/gi, "").trim());
}
