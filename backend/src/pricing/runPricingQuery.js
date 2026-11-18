import prisma from "../prisma.js";
import { STATUS, listingSourceSite } from "./core/constants.js";
import { isEventExpired, nextCheckAfterSuccess, nextCheckAfterError } from "./core/schedule.js";
import { SITE_ADAPTERS } from "./sites/index.js";
import { summarizeRows, isTracked } from "./sites/common.js";
import { recomputeListingDecision } from "./recomputeListingDecision.js";
import { formatSiteBlock, formatErrorLine, formatTime } from "./logFormat.js";

/* ======================================================================
 * Bir pricing işini çalıştırır: (listing, site) (backend-scheduler.md §6, §7, §8, §10)
 *
 * Başarılı check:
 *   - Bu sitede takip edilen her category row için bir snapshot (market listing yoksa fiyat null, sayı 0).
 *   - PricingSiteState: sonraki check = interval + 10–20 dk jitter; hata sayacı sıfır.
 * Hatalı check:
 *   - Snapshot yazılmaz (son başarılı fiyat korunur); hata sayacı artar; retry 15 dk × 2^(n−1).
 * Her iki durumda PricingCheckResult kaydı; ardından listing'in decision'ı yeniden hesaplanır.
 * ====================================================================== */

function errorCategoryOf(message) {
  const m = /^([A-Z_]{3,}):/.exec(message || "");
  if (m) return m[1];
  if (/HTTP (401|403|405|429)|block/i.test(message || "")) return "BLOCK";
  if (/HTTP \d{3}/.test(message || "")) return "HTTP_ERROR";
  return "FETCH_ERROR";
}

/**
 * @param {string} listingId
 * @param {string} site
 * @param {object} [opts]
 * @param {(line: string) => void} [opts.log]
 * @param {boolean} [opts.notify=true]
 * @returns {Promise<{success: boolean, skipped?: string, error?: string, status?: string}>}
 */
export async function runPricingQuery(listingId, site, { log = console.log, notify = true } = {}) {
  const now = new Date();
  const rows = await prisma.pricingListing.findMany({ where: { listingId }, orderBy: [{ createdAt: "asc" }, { category: "asc" }] });
  if (!rows.length) return { success: false, skipped: "listing yok" };

  const listing = rows[0];
  if (listing.status === STATUS.STOPPED || listing.status === STATUS.EXPIRED || isEventExpired(listing.eventDate, now)) {
    return { success: false, skipped: listing.status };
  }

  const adapter = SITE_ADAPTERS[site];
  if (!adapter) return { success: false, skipped: `bilinmeyen site: ${site}` };

  const role = site === listingSourceSite(listing) ? "source" : "target";
  const trackedRows = rows.filter((r) => isTracked(r, site));
  const state = await prisma.pricingSiteState.findUnique({ where: { listingId_site: { listingId, site } } });
  const started = Date.now();

  let raw;
  try {
    raw = await adapter.fetchListingPrices({ listing, rows: trackedRows, role });
  } catch (err) {
    const message = String(err?.message || err).slice(0, 500);
    const consecutiveErrors = (state?.consecutiveErrors || 0) + 1;
    const nextCheckAt = nextCheckAfterError(listing.eventDate, consecutiveErrors, now);
    await prisma.$transaction([
      prisma.pricingCheckResult.create({
        data: { listingId, site, checkedAt: now, success: false, errorMessage: message, errorCategory: errorCategoryOf(message), latencyMs: Date.now() - started },
      }),
      prisma.pricingSiteState.upsert({
        where: { listingId_site: { listingId, site } },
        update: { lastCheckedAt: now, consecutiveErrors, lastError: message, nextCheckAt },
        create: { listingId, site, lastCheckedAt: now, consecutiveErrors, lastError: message, nextCheckAt },
      }),
    ]);
    log(formatErrorLine({ site, listing, message, consecutiveErrors, nextCheckAt }));
    await recomputeListingDecision(listingId, { notify, log, now });
    return { success: false, error: message };
  }

  const latencyMs = Date.now() - started;
  const summary = summarizeRows(raw, role);
  const nextCheckAt = nextCheckAfterSuccess(listing.eventDate, now);

  await prisma.$transaction([
    prisma.pricingCheckResult.create({
      data: { listingId, site, checkedAt: now, success: true, latencyMs, requestCount: raw.requestCount },
    }),
    prisma.pricingPriceSnapshot.createMany({
      data: trackedRows.map((row) => {
        const s = summary[row.id];
        return {
          pricingListingId: row.id,
          listingId,
          site,
          checkedAt: now,
          isSource: role === "source",
          priceDual: s.priceDual,
          priceQuad: s.priceQuad,
          listingCountDual: s.countDual ?? 0,
          listingCountQuad: s.countQuad ?? 0,
          eventTotalListings: raw.eventTotalListings ?? null,
          listingPriceDual: row.listingPriceDual ?? null,
          listingPriceQuad: row.listingPriceQuad ?? null,
          referenceLowDual: row.referenceLowDual ?? null,
          referenceHighDual: row.referenceHighDual ?? null,
          referenceLowQuad: row.referenceLowQuad ?? null,
          referenceHighQuad: row.referenceHighQuad ?? null,
        };
      }),
    }),
    prisma.pricingSiteState.upsert({
      where: { listingId_site: { listingId, site } },
      update: { lastCheckedAt: now, lastSuccessAt: now, consecutiveErrors: 0, lastError: null, nextCheckAt },
      create: { listingId, site, lastCheckedAt: now, lastSuccessAt: now, nextCheckAt },
    }),
  ]);

  const extraLines = [];
  const decision = await recomputeListingDecision(listingId, { notify, log: (l) => extraLines.push(l), now });
  const statusLine =
    decision.previousStatus && decision.status !== decision.previousStatus
      ? `▶ status: ${decision.previousStatus} → ${decision.status} | sonraki check ${formatTime(nextCheckAt)}`
      : `▶ sonraki check ${formatTime(nextCheckAt)}`;
  extraLines.push(statusLine);

  for (const line of formatSiteBlock({ site, role, listing, rows: trackedRows, raw, summary, ms: latencyMs, extraLines })) log(line);
  return { success: true, status: decision.status };
}
