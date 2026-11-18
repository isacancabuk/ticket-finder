import prisma from "../prisma.js";
import { QUANTITIES, PRIMARY_SITE, STATUS, listingSourceSite, referenceRangeOf } from "./core/constants.js";
import { evaluateRow, aggregateListing, newAlertConditions, isConditionNotified } from "./core/decision.js";
import { groupTotal, perTicket } from "./core/priceCalc.js";
import { isEventExpired } from "./core/schedule.js";
import { SITE_URL_FIELD } from "./sites/index.js";
import { buildPricingTelegramMessage, brokerMentionEntities } from "./notify/buildPricingTelegramMessage.js";
import { sendPricingTelegramMessage } from "./notify/sendPricingTelegramMessage.js";
import { latestSnapshots, decisionPrices } from "./snapshots.js";

/* ======================================================================
 * Listing decision'ını son snapshot'larla yeniden hesaplar ve yazar (backend-scheduler.md §10)
 *
 * - Her category row × 2'li / 4'lü: source site son başarılı snapshot (son check hata verdiyse yok sayılır →
 *   satır NORMAL); target sites son başarılı snapshot'ları — son check'i hata veren target da son fiyatıyla
 *   hesaba katılır (2026-11-03, geçici hata yüzünden FIRSAT VAR tekrar tekrar bildirilmesin); Primary yalnızca
 *   STOK YAPILABİLİR için, target gibi son başarılı fiyatıyla (§14).
 * - İlan fiyatı veritabanında bilet başı (each), snapshot'lar grup toplamı. Decision ilan fiyatını grup toplamına
 *   çevirip karşılaştırır (oran each ile aynı); kart ve mesajlar each gösterir (2026-11-07).
 * - Satır alanları + kart alanları tek transaction'da yazılır.
 * - Önceki hesapta olmayan koşullar için bildirim (zil ve koşul açıksa Telegram; değilse / chat id yoksa yalnızca log).
 * STOPPED / EXPIRED listing'lerde hesaplanmaz (§10 Karar 3).
 * ====================================================================== */

const NOTIFY_GAP_MS = 1000; // Telegram grup sınırı (§13 Karar 3)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const key = (q) => (q === 2 ? "Dual" : "Quad");

// Category row sırası kartla aynı (liste endpoint'i kart içinde category adına göre sıralıyor); eşitlik kuralı ve vurgu buna bağlı (§10 Karar 6)

/**
 * @param {string} listingId
 * @param {object} [opts]
 * @param {boolean} [opts.notify=true] - Yeni koşullar için bildirim üret
 * @param {(line: string) => void} [opts.log=console.log]
 * @returns {Promise<{skipped?: string, status?: string, previousStatus?: string, alerts?: Array}>}
 */
export async function recomputeListingDecision(listingId, { notify = true, log = console.log, now = new Date() } = {}) {
  const rows = await prisma.pricingListing.findMany({ where: { listingId }, orderBy: [{ createdAt: "asc" }, { category: "asc" }] });
  if (!rows.length) return { skipped: "listing yok" };
  const listing = rows[0];
  if (listing.status === STATUS.STOPPED || listing.status === STATUS.EXPIRED || isEventExpired(listing.eventDate, now)) {
    return { skipped: listing.status };
  }

  const sourceSite = listingSourceSite(listing);
  const states = await prisma.pricingSiteState.findMany({ where: { listingId } });
  const okSites = new Set(states.filter((s) => !s.lastError).map((s) => s.site));
  const sites = new Set(states.map((s) => s.site));
  const snaps = await latestSnapshots([listingId]);

  const evaluated = [];
  rows.forEach((row, order) => {
    for (const q of QUANTITIES) {
      const k = key(q);
      const srcSnap = okSites.has(sourceSite) ? snaps.get(`${row.id}|${sourceSite}`) : null;
      const source = srcSnap ? { marketReference: srcSnap[`price${k}`], count: srcSnap[`listingCount${k}`] } : null;
      const { targets, primaryPrice } = decisionPrices({ row, sites, sourceSite, snaps, key: k });
      const listingPrice = row[`listingPrice${k}`];
      const range = referenceRangeOf(row, q);
      const result = evaluateRow({ listingPrice: groupTotal(listingPrice, q), source, targets, primaryPrice, sourceSite, range });
      const alerts = newAlertConditions(row[`conditions${k}`] || [], result.conditions);
      evaluated.push({ row, rowId: row.id, order, quantity: q, listingPrice, source, targets, primaryPrice, range, alerts, ...result });
    }
  });

  const card = aggregateListing(evaluated);
  const statusChanged = card.status !== listing.status;

  await prisma.$transaction([
    ...rows.map((row) => {
      const dual = evaluated.find((e) => e.rowId === row.id && e.quantity === 2);
      const quad = evaluated.find((e) => e.rowId === row.id && e.quantity === 4);
      return prisma.pricingListing.update({
        where: { id: row.id },
        data: {
          statusDual: dual.status,
          statusQuad: quad.status,
          conditionsDual: dual.conditions,
          conditionsQuad: quad.conditions,
          decisionSiteDual: dual.decisionSite,
          decisionSiteQuad: quad.decisionSite,
        },
      });
    }),
    prisma.pricingListing.updateMany({
      where: { listingId },
      data: {
        status: card.status,
        decisionRowId: card.decision?.rowId ?? null,
        decisionQuantity: card.decision?.quantity ?? null,
        decisionSite: card.decision?.site ?? null,
        lastDecisionAt: now,
        ...(statusChanged ? { statusChangedAt: now } : {}),
      },
    }),
  ]);

  // Bildirim linki: FIRSAT VAR'da tetikleyen target, STOK YAPILABİLİR'de Primary, diğerlerinde source site (§13 Karar 4)
  const alertSite = (e, condition) =>
    condition === STATUS.OPPORTUNITY ? e.opportunitySite : condition === STATUS.STOCKABLE ? PRIMARY_SITE : sourceSite;
  const alerts = evaluated.flatMap((e) => e.alerts.map((condition) => ({ e, condition, site: alertSite(e, condition) })));
  if (notify && alerts.length) await sendAlerts(listing, alerts, log);

  return { status: card.status, previousStatus: listing.status, alerts: alerts.map((a) => ({ rowId: a.e.rowId, quantity: a.e.quantity, condition: a.condition })) };
}

/** Her yeni koşul ayrı mesaj, aralarında ~1 sn (§13 Karar 3); her biri için log satırı (§15 Karar 6) */
async function sendAlerts(listing, alerts, log) {
  for (const [i, { e, condition, site }] of alerts.entries()) {
    // Mesajda tüm fiyatlar bilet başı (each)
    const each = (v) => perTicket(v, e.quantity);
    const text = buildPricingTelegramMessage({
      listing,
      row: e.row,
      quantity: e.quantity,
      condition,
      listingPrice: e.listingPrice,
      source: e.source && { ...e.source, marketReference: each(e.source.marketReference) },
      targets: Object.fromEntries(Object.entries(e.targets).map(([s, T]) => [s, each(T)])),
      primaryPrice: each(e.primaryPrice),
      range: e.range,
      sourceSite: listingSourceSite(listing),
      site,
      siteUrl: listing[SITE_URL_FIELD[site]] || null,
    });
    const label = `${condition} · ${listing.eventFullName} · ${e.row.category} ${e.quantity === 2 ? "2'li" : "4'lü"}`;

    if (!isConditionNotified(listing, condition)) {
      log(`🔕 [pricing] Telegram: ${label} → ${listing.telegramNotify ? "koşul kapalı" : "zil kapalı"}, gönderilmedi`);
      continue;
    }
    if (i > 0) await sleep(NOTIFY_GAP_MS);
    const r = await sendPricingTelegramMessage(text, { entities: brokerMentionEntities(text, listing.brooker) });
    log(r.sent ? `📩 [pricing] Telegram: ${label} → gönderildi` : `📝 [pricing] Telegram: ${label} → gönderilmedi (${r.reason})`);
  }
}
