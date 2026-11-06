import { STATUS, THRESHOLDS, ALERT_CONDITIONS, PRIMARY_SITE, statusRank } from "./constants.js";

/* ======================================================================
 * Decision engine (§10)
 *
 * Tanımlar (her category row × adet için; tüm fiyatlar grup toplamı, EUR cent):
 *   L = listing price, M = source site market reference, N = source site category market listing sayısı,
 *   targets = { site: T } target sites'ın site min price'ları (Primary dahil değil, §14);
 *     T = null: site başarıyla kontrol edildi, ilan yok (hücrede "Aranıyor"). Kontrol edilmemiş site anahtar olarak yoktur.
 *   P = Primary fiyatı (yalnızca STOK YAPILABİLİR için, §14).
 * ====================================================================== */

const pct = (value, percent) => (value * percent) / 100;

function sortByRank(statuses) {
  return [...statuses].sort((a, b) => statusRank(a) - statusRank(b));
}

/**
 * FIRSAT VAR'ı tetikleyen target'lar (§10 Karar 1): önce sınırı geçen en pahalı site (varsa), sonra ilanı olmayan siteler.
 * @returns {string[]} Boşsa koşul yok; ilk eleman bildirimin linki
 */
export function opportunitySitesOf(marketReference, targets = {}) {
  const limit = pct(marketReference, THRESHOLDS.opportunityPct);
  let best = null;
  const empty = [];
  for (const [site, T] of Object.entries(targets)) {
    if (T == null) empty.push(site);
    else if (T > limit && (!best || T > best.T)) best = { site, T };
  }
  return best ? [best.site, ...empty] : empty;
}

/**
 * Bir category row × adet satırını değerlendirir (§10 Karar 1 ve 2).
 *
 * @param {object} p
 * @param {number} p.listingPrice - L
 * @param {object|null} p.source - Source site'ın son başarılı check'i: { marketReference: M|null, count: N }.
 *   null = henüz check yok ya da son check hata verdi → NORMAL, koşul yok.
 * @param {Object<string, number|null>} [p.targets] - { site: T }; null = kontrol edildi, ilan yok
 * @param {number|null} [p.primaryPrice] - P; yoksa null
 * @param {string} p.sourceSite
 * @returns {{status: string, conditions: string[], decisionSite: string|null, opportunitySite: string|null}}
 *   opportunitySite: FIRSAT VAR'ı tetikleyen ilk target (satırın status'ü başka olsa da; bildirim linki için)
 */
export function evaluateRow({ listingPrice, source, targets = {}, primaryPrice = null, sourceSite }) {
  if (!source) return { status: STATUS.NORMAL, conditions: [], decisionSite: null, opportunitySite: null };

  const { marketReference: M, count: N } = source;
  const conditions = [];
  let opportunitySite = null;

  if (N < THRESHOLDS.lowStockMin) conditions.push(STATUS.LOW_STOCK);

  // N = 0 → M hesaplanamaz; fiyat koşulları ve FIRSAT VAR hesaplanmaz
  if (M != null && N > 0) {
    if (listingPrice < pct(M, THRESHOLDS.lowerPct)) conditions.push(STATUS.PRICE_UP);
    else if (listingPrice > pct(M, THRESHOLDS.upperPct)) conditions.push(STATUS.PRICE_DOWN);

    // FIRSAT VAR: en az bir target site T > M × 1,75 ya da target'ta ilan yok
    const opportunitySites = opportunitySitesOf(M, targets);
    if (opportunitySites.length) {
      conditions.push(STATUS.OPPORTUNITY);
      opportunitySite = opportunitySites[0];
    }

    // STOK YAPILABİLİR: P × 2 < M
    if (primaryPrice != null && pct(primaryPrice, THRESHOLDS.stockablePct) < M) conditions.push(STATUS.STOCKABLE);
  }

  const ordered = sortByRank(conditions);
  const status = ordered[0] || STATUS.NORMAL;
  const decisionSite =
    status === STATUS.OPPORTUNITY ? opportunitySite : status === STATUS.STOCKABLE ? PRIMARY_SITE : status === STATUS.NORMAL ? null : sourceSite;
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
