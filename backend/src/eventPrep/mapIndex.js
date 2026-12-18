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
 *   - çok bloklu şekil: tek şekil birden çok bloğu kapsar (Deutsche Bank Park: `oberrang_13-hi-15-ml`
 *           → 13H, 13I, 15M, 15L). Sadece TixStock'ta var olan adlar aday olur.
 *   - none: kategorisi ya da section'ı bulunmayan şekiller (sahne, gri alanlar) → tıklanamaz.
 * Karşılaştırmada tireler yok sayılır (`unterrang_2-a` ↔ "Unterrang 2A"); kategori adında kelime
 * sırası önemsizdir (`innenraum-stehplatz` ↔ "Stehplatz Innenraum").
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

const bare = (s) => String(s).replace(/-/g, "");
/** Kategori adı karşılaştırması: kelime sırası önemsiz */
const categoryKey = (name) => slug(name).split("-").filter(Boolean).sort().join("-");

/**
 * Çok bloklu şekil soneki → blok anahtarları ("13-hi-15-ml" → 13h 13i 15m 15l, "29-ml-hi-27" → 29m 29l 27h 27i).
 * Harfler önceki numaraya bağlanır; önceki numaranın harfleri zaten varsa ve hemen ardından harfsiz
 * bir numara geliyorsa o numaraya.
 */
export function multiBlockKeys(rest) {
  const tokens = String(rest).split("-").filter(Boolean).map((t) => {
    const m = t.match(/^(\d+)([a-z]*)$/);
    return m ? { num: m[1], letters: m[2] } : /^[a-z]+$/.test(t) ? { letters: t } : null;
  });
  if (tokens.includes(null) || !tokens.some((t) => t.num)) return [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.num) continue;
    let prev = null;
    for (let j = i - 1; j >= 0; j--) if (tokens[j].num) { prev = tokens[j]; break; }
    const next = tokens[i + 1]?.num && !tokens[i + 1].letters ? tokens[i + 1] : null;
    const target = prev && !prev.letters ? prev : next || prev;
    if (!target) return [];
    target.letters += t.letters;
  }
  return tokens.filter((t) => t.num).flatMap((t) => (t.letters ? [...t.letters].map((l) => t.num + l) : [t.num]));
}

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
  const bySlug = new Map(categories.map((c) => [categoryKey(c.name), c]));
  const used = new Map(categories.map((c) => [c.name, new Set()]));

  const shapes = shapeIds.map((id) => {
    const cut = id.indexOf("_");
    const prefix = cut === -1 ? id : id.slice(0, cut);
    const rest = cut === -1 ? "" : id.slice(cut + 1);
    const cat = bySlug.get(categoryKey(prefix));
    if (!cat || !rest) return { id, category: cat?.name ?? null, kind: "none", sections: [] };

    const exact = cat.sections.filter((n) => bare(sectionKey(cat.name, n)) === bare(rest) || bare(slug(n)) === bare(rest) || categoryKey(n) === categoryKey(rest));
    const tails = cat.sections.filter((n) => sectionTail(n) === rest && slug(n) !== slug(cat.name));
    let extra = tails.filter((n) => !exact.includes(n));
    if (!exact.length && !extra.length) {
      const keys = new Set(multiBlockKeys(rest));
      if (keys.size > 1) extra = cat.sections.filter((n) => keys.has(bare(sectionKey(cat.name, n))));
    }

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

/**
 * Haritadan seçilebilen bloklar (kesin ya da aday şekli olanlar) / toplam. Eski ve yeni haritayı
 * karşılaştırmak için.
 */
export function mapCoverage(index, categories) {
  const reachable = new Set();
  for (const s of index.shapes) for (const n of s.sections) reachable.add(`${s.category}\u0000${n}`);
  const total = categories.reduce((a, c) => a + c.sections.length, 0);
  return { selectable: reachable.size, total, shapes: index.shapes.filter((s) => s.kind !== "none").length };
}

/** `.block` hedefleyen kurallar: bloğun görünümü bizim stilimizle belirlenir (yeni TixStock haritaları
 *  `.svg-stadium .block { stroke-width: 14px; fill: none }` getiriyor ve bizim stilimizi eziyor). */
const BLOCK_RULE = /(?<=^|\})\s*[^{}@]*\.block\b[^{}]*\{[^}]*\}/g;

/** SVG'yi sayfaya gömmeye hazırlar: XML başlığı atılır, `.block` kuralları atılır, stiller kapsama alınır */
export function prepareInlineSvg(svg) {
  const s = String(svg).replace(/<\?xml[\s\S]*?\?>/gi, "").trim()
    .replace(/(<style[^>]*>)([\s\S]*?)(<\/style\s*>)/gi, (_m, open, css, close) => open + css.replace(BLOCK_RULE, "") + close);
  return scopeSvgStyles(s);
}
