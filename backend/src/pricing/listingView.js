import prisma from "../prisma.js";
import { ALL_SITES, QUANTITIES, STATUS, statusRank, listingSourceSite, referenceRangeOf } from "./core/constants.js";
import { cellState } from "./core/cells.js";
import { suggestedPrice, opportunitySitesOf } from "./core/decision.js";
import { perTicket } from "./core/priceCalc.js";
import { daysToEvent, checkIntervalMs } from "./core/schedule.js";
import { siteApplies } from "./sites/index.js";
import { isTracked } from "./sites/common.js";
import { latestSnapshots, decisionPrices } from "./snapshots.js";

/* ======================================================================
 * Kart ve modal yanıtları (backend-scheduler.md §12 Karar 1–3, 6)
 *
 * Mevcut kart alanlarına (etkinlik, linkler, category eşleştirme alanları) eklenenler:
 *   kart: status, badges, decision { rowId, quantity, site }, sourceSite, telegramNotify, telegramMutedConditions
 *   category: statusDual / statusQuad, conditionsDual / conditionsQuad, opportunitySitesDual / opportunitySitesQuad,
 *             referenceLow / referenceHigh (Dual / Quad), sites: { [site]: cellState }
 * Detay (modal / edit ekranı) ayrıca: hücre başına sayılar ve zaman, sitesState, önerilen fiyat.
 * Tüm fiyatlar bilet başı (each); snapshot'taki grup toplamı burada bölünür (2026-11-07).
 * ====================================================================== */

const key = (q) => (q === 2 ? "Dual" : "Quad");

/** Kartın rozetleri: satırlardaki koşullar − kartın status'ü − NORMAL, önem sırasıyla (§9 Karar 5) */
function badgesFor(rows, status) {
  const all = new Set(rows.flatMap((r) => [...(r.conditionsDual || []), ...(r.conditionsQuad || [])]));
  all.delete(status);
  all.delete(STATUS.NORMAL);
  return [...all].sort((a, b) => statusRank(a) - statusRank(b));
}

/**
 * @param {object} card - groupRows'tan gelen kart (yerinde zenginleştirilir)
 * @param {Array} rows - Bu listing'in PricingListing satırları
 * @param {Array} states - PricingSiteState satırları
 * @param {Map} snaps - latestSnapshots sonucu
 * @param {boolean} detail
 */
function buildCard(card, rows, states, snaps, detail) {
  const first = rows[0];
  const sourceSite = listingSourceSite(first);
  const stateBySite = new Map(states.map((s) => [s.site, s]));

  card.status = first.status;
  card.badges = badgesFor(rows, first.status);
  card.decision = first.decisionRowId ? { rowId: first.decisionRowId, quantity: first.decisionQuantity, site: first.decisionSite } : null;
  card.sourceSite = sourceSite;
  card.telegramNotify = first.telegramNotify;
  card.telegramMutedConditions = first.telegramMutedConditions || [];

  for (const category of card.categories) {
    const row = rows.find((r) => r.id === category.id);
    category.statusDual = row.statusDual || STATUS.NORMAL;
    category.statusQuad = row.statusQuad || STATUS.NORMAL;
    category.conditionsDual = row.conditionsDual || [];
    category.conditionsQuad = row.conditionsQuad || [];
    // Referans aralığı (kartta sütun; source-site.md §6)
    for (const q of QUANTITIES) {
      const { low, high } = referenceRangeOf(row, q);
      category[`referenceLow${key(q)}`] = low;
      category[`referenceHigh${key(q)}`] = high;
    }
    category.sites = {};

    for (const site of ALL_SITES) {
      const stored = snaps.get(`${row.id}|${site}`) || null;
      const snapshot = stored && { ...stored, priceDual: perTicket(stored.priceDual, 2), priceQuad: perTicket(stored.priceQuad, 4) };
      const cell = cellState({
        linked: siteApplies(first, site),
        tracked: isTracked(row, site),
        siteState: stateBySite.get(site) || null,
        snapshot,
        isSource: site === sourceSite,
      });
      if (detail && snapshot) {
        cell.listingCountDual = snapshot.listingCountDual;
        cell.listingCountQuad = snapshot.listingCountQuad;
        cell.checkedAt = snapshot.checkedAt;
        if (cell.state !== "price") Object.assign(cell, { dual: snapshot.priceDual, quad: snapshot.priceQuad, stale: true });
      }
      category.sites[site] = cell;
    }

    // FIRSAT VAR satırın status'ü olmasa da kartta o sitede gösterilir (§9 Karar 5)
    for (const q of QUANTITIES) {
      const k = key(q);
      const M = snaps.get(`${row.id}|${sourceSite}`)?.[`price${k}`];
      const { targets } = decisionPrices({ row, sites: new Set(stateBySite.keys()), sourceSite, snaps, key: k });
      category[`opportunitySites${k}`] =
        category[`conditions${k}`].includes(STATUS.OPPORTUNITY) && M != null ? opportunitySitesOf(M, targets, referenceRangeOf(row, q)) : [];
    }

    if (detail) {
      // Önerilen fiyat (§10 Karar 9): source'un son başarılı market reference'ı
      const sourceOk = stateBySite.get(sourceSite) && !stateBySite.get(sourceSite).lastError;
      const src = sourceOk ? snaps.get(`${row.id}|${sourceSite}`) : null;
      for (const q of QUANTITIES) {
        const k = key(q);
        const M = src ? perTicket(src[`price${k}`], q) : null;
        const s = suggestedPrice(M, referenceRangeOf(row, q));
        category[`marketReference${k}`] = M ?? null;
        category[`suggested${k}`] = s?.suggested ?? null;
        category[`suggestedRange${k}`] = s?.range ?? null;
      }
    }
  }

  if (detail) {
    card.sitesState = {};
    for (const site of ALL_SITES) {
      const st = stateBySite.get(site);
      if (!st) continue;
      const anySnap = rows.map((r) => snaps.get(`${r.id}|${site}`)).find(Boolean);
      card.sitesState[site] = {
        lastCheckedAt: st.lastCheckedAt,
        lastSuccessAt: st.lastSuccessAt,
        nextCheckAt: st.nextCheckAt,
        lastError: st.lastError,
        consecutiveErrors: st.consecutiveErrors,
        eventTotalListings: anySnap?.eventTotalListings ?? null,
      };
    }
    card.statusChangedAt = first.statusChangedAt;
    card.lastDecisionAt = first.lastDecisionAt;
    // Modal'ın sol paneli: etkinliğe kalan gün ve şu anki kontrol aralığı (§7)
    card.daysToEvent = daysToEvent(first.eventDate);
    card.checkIntervalMs = checkIntervalMs(first.eventDate);
  }
  return card;
}

/**
 * groupRows çıktısını §12 yapısına zenginleştirir.
 * @param {Array} cards - groupRows sonucu
 * @param {Array} rows - Tüm PricingListing satırları
 * @param {object} [opts]
 * @param {boolean} [opts.detail=false]
 * @param {boolean} [opts.sort=true] - Status sırası, sonra etkinlik tarihi (§12 Karar 6)
 */
export async function enrichCards(cards, rows, { detail = false, sort = true } = {}) {
  const listingIds = cards.map((c) => c.listingId);
  const [states, snaps] = await Promise.all([
    prisma.pricingSiteState.findMany({ where: { listingId: { in: listingIds } } }),
    latestSnapshots(listingIds),
  ]);

  const out = cards.map((card) =>
    buildCard(
      card,
      rows.filter((r) => r.listingId === card.listingId),
      states.filter((s) => s.listingId === card.listingId),
      snaps,
      detail
    )
  );

  if (sort) {
    out.sort((a, b) => statusRank(a.status) - statusRank(b.status) || String(a.eventDate).localeCompare(String(b.eventDate)));
  }
  return out;
}
