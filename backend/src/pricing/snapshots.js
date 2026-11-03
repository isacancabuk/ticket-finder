import prisma from "../prisma.js";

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
