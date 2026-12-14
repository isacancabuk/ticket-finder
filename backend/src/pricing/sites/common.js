import { QUANTITIES } from "../core/constants.js";
import { prepareSectionCodes } from "../core/matching.js";
import { marketReference, siteMinPrice } from "../core/priceCalc.js";

/* ======================================================================
 * Site adaptörlerinin ortak yardımcıları (§6.1 "Ortak adımlar")
 *
 * Her adaptör `fetchListingPrices({ listing, rows, role })` export eder ve şunu döner:
 *   {
 *     requestCount, eventTotalListings,
 *     rows: { [rowId]: { 2: Bucket, 4: Bucket } }
 *   }
 *   Bucket = { section: MarketListing[], category: MarketListing[], count: number|null }
 *   MarketListing = { price (grup toplamı, EUR cent), label (section / açıklama) }
 * Hata durumunda adaptör throw eder (runPricingQuery yakalar).
 * ====================================================================== */

export const REQUEST_GAP_MS = 1200;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Offset'li sayfalama (StubHub `start`): API istenen sayıdan az verebilir (StubHub sayfa başına en fazla 750,
 * 2026-12-07), bu yüzden sonraki sayfa gelen sayı kadar ileriden istenir. Sayfa boşsa, toplam okunduysa ya da
 * güvenlik sınırına gelindiyse durur.
 *
 * @param {(start: number) => Promise<{items: Array, total: number|null}>} fetchPage
 * @param {object} [opts]
 * @param {number} [opts.limit] - En fazla okunacak kayıt (güvenlik sınırı)
 * @returns {Promise<Array>}
 */
export async function collectOffsetPages(fetchPage, { limit = Infinity } = {}) {
  const items = [];
  let total = Infinity;
  for (let start = 0; start < Math.min(total, limit); ) {
    const page = await fetchPage(start);
    total = page.total ?? 0;
    items.push(...page.items);
    if (!page.items.length) break;
    start += page.items.length;
  }
  return items;
}

/**
 * Bir category row'un bu sitedeki eşleştirme bilgileri.
 * @param {object} row - PricingListing satırı
 * @param {string} site
 * @param {string[]} [extraAliasSites] - Takma ad olarak eklenecek diğer sitelerin orijinal category adları
 *   (Ticombo: TixStock adları, §4 Karar 5; Gigsberg: tüm siteler, §4 Karar 7)
 */
export function rowContext(row, site, extraAliasSites = []) {
  const categoryAliases = [
    row[`${site}OriginalCategory`],
    row.category,
    ...extraAliasSites.map((s) => row[`${s}OriginalCategory`]),
  ].filter(Boolean);
  return {
    sectionCodes: prepareSectionCodes(row[`${site}Sections`], categoryAliases),
    categoryAliases: [...new Set(categoryAliases)],
  };
}

/** Category row bu sitede takip ediliyor mu (wizard o site için category / section seçtiyse) */
export function isTracked(row, site) {
  return Boolean(row[`${site}Sections`] || row[`${site}OriginalCategory`]);
}

export function emptyBuckets(rows) {
  const out = {};
  for (const row of rows) {
    out[row.id] = {};
    for (const q of QUANTITIES) out[row.id][q] = { section: [], category: [], count: null };
  }
  return out;
}

/** Sınıflanmış market listing'i bucket'a ekler ("section" / "category"; null ise eklenmez) */
export function addToBucket(bucket, kind, listing) {
  if (kind === "section") bucket.section.push(listing);
  else if (kind === "category") bucket.category.push(listing);
}

/** Sayı adaptörde belirlenmediyse sınıflanmış market listing'lerin sayısı */
function bucketCount(bucket) {
  return bucket.count ?? bucket.section.length + bucket.category.length;
}

/**
 * Adaptör sonucundan snapshot değerleri (§5, §8):
 * source → market reference (fee'li ortalama), target → site min price (fee'siz en ucuz).
 *
 * @returns {{ [rowId]: { priceDual, priceQuad, countDual, countQuad, detail: {2, 4} } }}
 */
export function summarizeRows(result, role) {
  const out = {};
  for (const [rowId, byQty] of Object.entries(result.rows)) {
    const r = { detail: {} };
    for (const q of QUANTITIES) {
      const b = byQty[q];
      const calc = role === "source" ? marketReference(b.section, b.category) : siteMinPrice(b.section, b.category);
      const key = q === 2 ? "Dual" : "Quad";
      r[`price${key}`] = calc.value;
      r[`count${key}`] = bucketCount(b);
      r.detail[q] = {
        sectionCount: b.section.length,
        categoryCount: b.category.length,
        pool: calc.pool ? calc.pool.map((l) => l.price) : undefined,
        cheapest: calc.listing || undefined,
      };
    }
    out[rowId] = r;
  }
  return out;
}

/** Bilet başı fiyat (ondalıklı, ana birim) → grup toplamı cent */
export function perTicketToGroupCents(perTicket, quantity) {
  const n = Number(perTicket);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) * quantity : null;
}
