import prisma from "../../prisma.js";
import { STATUS } from "../core/constants.js";
import { localDateString } from "../core/schedule.js";
import { runPricingQuery } from "../runPricingQuery.js";
import { syncSiteStates } from "../siteStates.js";

/* ======================================================================
 * Pricing işlerinin site / lane process'lerine bağlanması (backend-scheduler.md §6 Karar 2, §7, §11, §15, §16)
 *
 * - Secondary site process'leri ve Primary Ticketmaster lane'leri her tick'te ÖNCE zamanı gelmiş pricing
 *   işine bakar (P1); yoksa bugünkü sorgularını çalıştırır. Seçim mantıkları değişmez.
 * - PRICING_ENABLED=true değilse hiçbir process pricing işi almaz.
 * - Saatte bir (ve açılışta): tarihi geçen listing'ler EXPIRED; saatlik özet satırı.
 * ====================================================================== */

const HOUR_MS = 60 * 60 * 1000;
const UNEXPECTED_ERROR_RETRY_MS = 15 * 60 * 1000;
const DELAY_WARN_MS = 30 * 60 * 1000;

/** Primary lane → Ticketmaster domain'leri (primaryEventUrl ile eşleşir) */
const LANE_DOMAINS = {
  de: ["de"],
  es: ["es"],
  nl: ["nl"],
  "non-uk": ["pl", "be", "se", "ch", "at", "dk", "cz", "ae", "fi"],
  uk: ["co\\.uk"],
  mx: ["com\\.mx", "com\\.au"],
  fr: ["fr"],
  italy: ["it"],
};

export function isPricingEnabled() {
  return String(process.env.PRICING_ENABLED || "").toLowerCase() === "true";
}

/** Bu Primary lane pricing işi alır mı */
export function laneTakesPricing(lane) {
  return Boolean(LANE_DOMAINS[lane]);
}

function domainFilterSql(lane) {
  const domains = LANE_DOMAINS[lane];
  return domains ? `AND l."primaryEventUrl" ~* 'ticketmaster\\.(${domains.join("|")})/'` : "";
}

/**
 * Bu site (ve Primary'de lane) için zamanı gelmiş, uygun (§7 Karar 5) en eski pricing işi.
 * Uygun: listing durdurulmamış, tarihi geçmemiş.
 */
async function nextDueJob(site, lane, now) {
  const rows = await prisma.$queryRawUnsafe(
    `SELECT s."listingId", s.site, s."nextCheckAt"
       FROM "PricingSiteState" s
      WHERE s.site = $1 AND s."nextCheckAt" <= $2
        AND EXISTS (
          SELECT 1 FROM "PricingListing" l
           WHERE l."listingId" = s."listingId"
             AND l.status NOT IN ('${STATUS.STOPPED}', '${STATUS.EXPIRED}')
             AND l."eventDate" >= $3
             ${site === "ticketmaster" ? domainFilterSql(lane) : ""}
        )
      ORDER BY s."nextCheckAt" ASC
      LIMIT 1`,
    site,
    now,
    localDateString(now)
  );
  return rows[0] || null;
}

/** Saatlik özet sayaçları (process başına) */
const stats = new Map();
const statsFor = (key) => {
  if (!stats.has(key)) stats.set(key, { jobs: 0, ok: 0, failed: 0 });
  return stats.get(key);
};

/**
 * Zamanı gelmiş bir pricing işi varsa çalıştırır.
 * @param {string} site - "viagogo" … "tixstock" ya da "ticketmaster"
 * @param {object} [opts]
 * @param {string} [opts.lane] - Primary lane ("de", "non-uk", "uk" …)
 * @returns {Promise<boolean>} true = bu tick bir pricing işi çalıştı (Secondary / Primary sorgusu çalışmaz)
 */
export async function runNextPricingJob(site, { lane } = {}) {
  if (!isPricingEnabled()) return false;
  if (site === "ticketmaster" && !laneTakesPricing(lane)) return false;

  const now = new Date();
  const job = await nextDueJob(site, lane, now);
  if (!job) return false;

  const s = statsFor(site === "ticketmaster" ? `ticketmaster:${lane}` : site);
  s.jobs++;
  try {
    const result = await runPricingQuery(job.listingId, site);
    if (result.success) s.ok++;
    else s.failed++;
  } catch (err) {
    // Beklenmeyen hata (ör. veritabanı): iş 15 dk ertelenir ki aynı iş her tick'te tekrar seçilmesin
    s.failed++;
    console.error(`❌ [pricing:${site}] Beklenmeyen hata (${job.listingId.slice(0, 8)}): ${err.message}`);
    await prisma.pricingSiteState
      .update({
        where: { listingId_site: { listingId: job.listingId, site } },
        data: { nextCheckAt: new Date(Date.now() + UNEXPECTED_ERROR_RETRY_MS), lastError: String(err.message).slice(0, 500) },
      })
      .catch(() => {});
  }
  return true;
}

/** Tarihi geçen listing'leri EXPIRED yapar (§11 Karar 4); durdurulmuş olanlar dahil */
export async function markExpiredListings(now = new Date()) {
  const { count } = await prisma.pricingListing.updateMany({
    where: { eventDate: { lt: localDateString(now) }, status: { not: STATUS.EXPIRED } },
    data: { status: STATUS.EXPIRED, statusChangedAt: now },
  });
  return count;
}

async function logHourlySummary(site, lane) {
  const key = site === "ticketmaster" ? `ticketmaster:${lane}` : site;
  const s = statsFor(key);
  const now = new Date();
  const pending = await prisma.$queryRawUnsafe(
    `SELECT COUNT(*)::int AS n, MIN(s."nextCheckAt") AS oldest
       FROM "PricingSiteState" s
      WHERE s.site = $1 AND s."nextCheckAt" <= $2
        AND EXISTS (SELECT 1 FROM "PricingListing" l WHERE l."listingId" = s."listingId"
                     AND l.status NOT IN ('${STATUS.STOPPED}', '${STATUS.EXPIRED}') AND l."eventDate" >= $3
                     ${site === "ticketmaster" ? domainFilterSql(lane) : ""})`,
    site,
    now,
    localDateString(now)
  );
  const { n, oldest } = pending[0] || { n: 0, oldest: null };
  if (!s.jobs && !n) return;

  const delayMs = oldest ? now - new Date(oldest) : 0;
  const warn = delayMs > DELAY_WARN_MS ? "⚠️ " : "";
  console.log(
    `${warn}[pricing:${key}] ⏱ son 1 saat: ${s.jobs} iş (${s.ok} başarılı, ${s.failed} hata) | bekleyen: ${n} | en eski gecikme: ${Math.round(delayMs / 60000)} dk`
  );
  stats.set(key, { jobs: 0, ok: 0, failed: 0 });
}

/**
 * Process başına bir kez çağrılır: açılışta ve saatte bir tarih geçme işaretleme + saatlik özet.
 * PRICING_ENABLED değilse hiçbir şey yapmaz.
 */
/**
 * Bu lane'in domain'inde Primary linki olup iş satırı olmayan listing'lere satır ekler. Destek sonradan
 * gelen domain'lerde (FR / IT, 2026-11-14) mevcut listing'ler düzenlenmeden check almaya başlasın diye.
 */
async function addMissingPrimaryStates(lane) {
  const rows = await prisma.$queryRawUnsafe(
    `SELECT DISTINCT l."listingId" FROM "PricingListing" l
      WHERE l.status NOT IN ('${STATUS.STOPPED}', '${STATUS.EXPIRED}') ${domainFilterSql(lane)}
        AND NOT EXISTS (SELECT 1 FROM "PricingSiteState" s WHERE s."listingId" = l."listingId" AND s.site = 'ticketmaster')`
  );
  let added = 0;
  for (const { listingId } of rows) {
    const { created } = await syncSiteStates(listingId);
    if (created.includes("ticketmaster")) added++;
  }
  return added;
}

export function startPricingHousekeeping(site, { lane } = {}) {
  if (!isPricingEnabled()) return;
  if (site === "ticketmaster" && !laneTakesPricing(lane)) return;
  const label = site === "ticketmaster" ? `ticketmaster:${lane}` : site;
  console.log(`[pricing:${label}] Listing pricing açık (PRICING_ENABLED=true) — zamanı gelen pricing işleri önce çalışır`);

  const expire = () =>
    markExpiredListings()
      .then((n) => n && console.log(`[pricing:${label}] ⏰ ${n} category row'u TARİH GEÇTİ yapıldı`))
      .catch((err) => console.error(`[pricing:${label}] Tarih geçme işaretleme hatası: ${err.message}`));

  expire();
  if (site === "ticketmaster") {
    addMissingPrimaryStates(lane)
      .then((n) => n && console.log(`[pricing:${label}] ➕ ${n} listing için Primary iş satırı eklendi`))
      .catch((err) => console.error(`[pricing:${label}] Primary iş satırı ekleme hatası: ${err.message}`));
  }
  const timer = setInterval(() => {
    expire();
    logHourlySummary(site, lane).catch((err) => console.error(`[pricing:${label}] Saatlik özet hatası: ${err.message}`));
  }, HOUR_MS);
  timer.unref?.();
}
