import { STATUS, THRESHOLDS, ALERT_CONDITIONS, statusRank } from "./constants.js";

/* ======================================================================
 * Decision engine (§10)
 *
 * Tanımlar (her category row × adet için; tüm fiyatlar grup toplamı, EUR cent):
 *   L = listing price, M = source site market reference, N = source site category market listing sayısı,
 *   targets = { site: T } target sites'ın site min price'ları (Primary dahil değil, §14).
 * ====================================================================== */

const pct = (value, percent) => (value * percent) / 100;

function sortByRank(statuses) {
  return [...statuses].sort((a, b) => statusRank(a) - statusRank(b));
}

/**
 * Bir category row × adet satırını değerlendirir (§10 Karar 1 ve 2).
 *
 * @param {object} p
 * @param {number} p.listingPrice - L
 * @param {object|null} p.source - Source site'ın son başarılı check'i: { marketReference: M|null, count: N }.
 *   null = henüz check yok ya da son check hata verdi → NORMAL, koşul yok.
 * @param {Object<string, number|null>} [p.targets] - { site: T }; fiyatı olmayan site null
 * @param {string} p.sourceSite
 * @returns {{status: string, conditions: string[], decisionSite: string|null, opportunitySite: string|null}}
 *   opportunitySite: FIRSAT VAR koşulunu sağlayan en pahalı target (satırın status'ü başka olsa da; bildirim linki için)
 */
export function evaluateRow({ listingPrice, source, targets = {}, sourceSite }) {
  if (!source) return { status: STATUS.NORMAL, conditions: [], decisionSite: null, opportunitySite: null };

  const { marketReference: M, count: N } = source;
  const conditions = [];
  let opportunitySite = null;

  if (N < THRESHOLDS.lowStockMin) conditions.push(STATUS.LOW_STOCK);

  // N = 0 → M hesaplanamaz; fiyat koşulları ve FIRSAT VAR hesaplanmaz
  if (M != null && N > 0) {
    if (listingPrice < pct(M, THRESHOLDS.lowerPct)) conditions.push(STATUS.PRICE_UP);
    else if (listingPrice > pct(M, THRESHOLDS.upperPct)) conditions.push(STATUS.PRICE_DOWN);

    // FIRSAT VAR: en az bir target site T > M × 1,75; birden fazlaysa en pahalısı vurgulanır
    let best = null;
    for (const [site, T] of Object.entries(targets)) {
      if (T == null || T <= pct(M, THRESHOLDS.opportunityPct)) continue;
      if (!best || T > best.T) best = { site, T };
    }
    if (best) {
      conditions.push(STATUS.OPPORTUNITY);
      opportunitySite = best.site;
    }
  }

  const ordered = sortByRank(conditions);
  const status = ordered[0] || STATUS.NORMAL;
  const decisionSite = status === STATUS.OPPORTUNITY ? opportunitySite : status === STATUS.NORMAL ? null : sourceSite;
  return { status, conditions: ordered, decisionSite, opportunitySite };
}

/**
 * Listing (kart) düzeyinde birleştirme (§10 Karar 5–7, §9 Karar 5).
 * Kartın status'ü tüm satırların status'leri arasında sırası en yüksek olandır.
 * Eşitlikte category'lerin listing'deki sırası, aynı category'de 2'li önce.
 *
 * @param {Array<{rowId: string, order: number, quantity: 2|4, status: string, conditions: string[], decisionSite: string|null}>} rows
 * @returns {{status: string, badges: string[], decision: {rowId: string, quantity: number, site: string|null} | null}}
 */
export function aggregateListing(rows) {
  if (!rows.length) return { status: STATUS.NORMAL, badges: [], decision: null };

  const sorted = [...rows].sort(
    (a, b) => statusRank(a.status) - statusRank(b.status) || a.order - b.order || a.quantity - b.quantity
  );
  const top = sorted[0];
  const status = top.status;

  const all = new Set(rows.flatMap((r) => r.conditions));
  all.delete(status);
  all.delete(STATUS.NORMAL);
  const badges = sortByRank(all);

  const decision = status === STATUS.NORMAL ? null : { rowId: top.rowId, quantity: top.quantity, site: top.decisionSite };
  return { status, badges, decision };
}

/** Önceki hesapta olmayan, bildirim üreten koşullar (§10 Karar 8) */
export function newAlertConditions(previous = [], next = []) {
  const prev = new Set(previous);
  return next.filter((c) => ALERT_CONDITIONS.includes(c) && !prev.has(c));
}

/** Bu koşul için Telegram'a mesaj gider mi: zil açık ve koşul kartta kapatılmamış (§13 Karar 2) */
export function isConditionNotified(listing, condition) {
  return Boolean(listing.telegramNotify) && !(listing.telegramMutedConditions || []).includes(condition);
}

/** En pahalı target; satırda FIRSAT VAR varken kartta vurgulanacak site (§9 Karar 5) */
export function highestTargetSite(targets = {}) {
  let best = null;
  for (const [site, T] of Object.entries(targets)) {
    if (T != null && (!best || T > best.T)) best = { site, T };
  }
  return best?.site ?? null;
}

/**
 * Edit ekranındaki önerilen fiyat (§10 Karar 9, §12 Karar 3): M × 2, aralık M × 1,75 – M × 2,25.
 * @returns {{suggested: number, range: [number, number]} | null}
 */
export function suggestedPrice(marketReference) {
  if (marketReference == null) return null;
  return {
    suggested: Math.round(pct(marketReference, THRESHOLDS.suggestedPct)),
    range: [Math.round(pct(marketReference, THRESHOLDS.lowerPct)), Math.round(pct(marketReference, THRESHOLDS.upperPct))],
  };
}
