import prisma from "../prisma.js";
import { ALL_SITES } from "./core/constants.js";
import { SITE_URL_FIELD, siteApplies } from "./sites/index.js";

/* ======================================================================
 * PricingSiteState satırlarının listing'in linkleriyle senkronize tutulması
 * (backend-scheduler.md §7 Karar 6 ve 8, §8 Karar 1, §11 Karar 5)
 *
 * - Linki olan (ve Primary'de desteklenen) her site için bir satır; yeni satır hemen check edilir.
 * - Link kaldırılırsa satır ve o sitenin snapshot'ları silinir.
 * - Link değişirse o sitenin eski snapshot'ları silinir, satır sıfırlanır (nextCheckAt = şimdi).
 * - recheckAll: category / section değiştiyse tüm siteler için nextCheckAt = şimdi.
 * ====================================================================== */

/**
 * @param {string} listingId
 * @param {object} [opts]
 * @param {object} [opts.previous] - Değişiklik öncesi kart düzeyi alanlar (link karşılaştırması için)
 * @param {boolean} [opts.recheckAll=false]
 * @returns {Promise<{created: string[], removed: string[], reset: string[]}>}
 */
export async function syncSiteStates(listingId, { previous = null, recheckAll = false, now = new Date() } = {}) {
  const listing = await prisma.pricingListing.findFirst({ where: { listingId } });
  if (!listing) return { created: [], removed: [], reset: [] };

  const states = await prisma.pricingSiteState.findMany({ where: { listingId } });
  const existing = new Set(states.map((s) => s.site));
  const created = [];
  const removed = [];
  const reset = [];
  const ops = [];

  for (const site of ALL_SITES) {
    const applies = siteApplies(listing, site);
    const field = SITE_URL_FIELD[site];
    const urlChanged = previous && (previous[field] || null) !== (listing[field] || null);

    if (!applies) {
      if (existing.has(site)) {
        removed.push(site);
        ops.push(prisma.pricingSiteState.delete({ where: { listingId_site: { listingId, site } } }));
        ops.push(prisma.pricingPriceSnapshot.deleteMany({ where: { listingId, site } }));
      }
      continue;
    }

    if (!existing.has(site)) {
      created.push(site);
      if (urlChanged) ops.push(prisma.pricingPriceSnapshot.deleteMany({ where: { listingId, site } }));
      ops.push(prisma.pricingSiteState.create({ data: { listingId, site, nextCheckAt: now } }));
    } else if (urlChanged) {
      reset.push(site);
      ops.push(prisma.pricingPriceSnapshot.deleteMany({ where: { listingId, site } }));
      ops.push(
        prisma.pricingSiteState.update({
          where: { listingId_site: { listingId, site } },
          data: { nextCheckAt: now, consecutiveErrors: 0, lastError: null, lastSuccessAt: null },
        })
      );
    }
  }

  if (recheckAll) {
    ops.push(prisma.pricingSiteState.updateMany({ where: { listingId }, data: { nextCheckAt: now } }));
  }
  if (ops.length) await prisma.$transaction(ops);
  return { created, removed, reset };
}
