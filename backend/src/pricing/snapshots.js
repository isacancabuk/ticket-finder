import prisma from "../prisma.js";
import { PRIMARY_SITE, SECONDARY_SITES } from "./core/constants.js";
import { isTracked } from "./sites/common.js";

/**
 * Her (category row, site) için en son snapshot (backend-scheduler.md §8 Karar 3, §12).
 * `DISTINCT ON` + (pricingListingId, site, checkedAt DESC) index'i; tüm geçmiş taranmaz.
 *
 * @param {string[]} listingIds
 * @returns {Promise<Map<string, object>>} key: `${pricingListingId}|${site}`
 */
export async function latestSnapshots(listingIds) {
  const map = new Map();
  if (!listingIds.length) return map;
  const rows = await prisma.$queryRawUnsafe(
    `SELECT DISTINCT ON ("pricingListingId", site) *
       FROM "PricingPriceSnapshot"
      WHERE "listingId" = ANY($1::text[])
      ORDER BY "pricingListingId", site, "checkedAt" DESC`,
    listingIds
  );
  for (const s of rows) map.set(`${s.pricingListingId}|${s.site}`, s);
  return map;
}

/**
 * Bir category row × adet için decision'a giren son fiyatlar (§10, §14). Son check'i hata veren site son başarılı
 * fiyatıyla katılır; snapshot'ı olmayan ya da takip edilmeyen site `targets`'a girmez (henüz kontrol edilmedi).
 *
 * @param {object} p
 * @param {object} p.row - PricingListing satırı
 * @param {Set<string>} p.sites - Listing'in iş satırı olan siteleri
 * @param {string} p.sourceSite
 * @param {Map} p.snaps - latestSnapshots sonucu
 * @param {"Dual"|"Quad"} p.key
 * @returns {{targets: Object<string, number|null>, primaryPrice: number|null}}
 */
export function decisionPrices({ row, sites, sourceSite, snaps, key }) {
  const priceOf = (site) => snaps.get(`${row.id}|${site}`)?.[`price${key}`];
  const available = (site) => sites.has(site) && isTracked(row, site) && snaps.has(`${row.id}|${site}`);
  const targets = {};
  for (const site of SECONDARY_SITES) {
    if (site !== sourceSite && available(site)) targets[site] = priceOf(site) ?? null;
  }
  // Source Primary ise STOK YAPILABİLİR yok (Primary kendisiyle karşılaştırılmaz)
  const primaryOn = sourceSite !== PRIMARY_SITE && available(PRIMARY_SITE);
  return { targets, primaryPrice: primaryOn ? (priceOf(PRIMARY_SITE) ?? null) : null };
}
