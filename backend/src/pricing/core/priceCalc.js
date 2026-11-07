import { MARKET_REFERENCE } from "./constants.js";

/* ======================================================================
 * Fiyat hesabı (§5 Price calculation kuralları)
 *
 * Girdi fiyatları aynı birimde olmalı (adaptörler grup toplamı EUR cent verir).
 * Market listing'ler { price, ... } nesneleridir; ek alanlar sonuçta korunur.
 * ====================================================================== */

/** Bilet başı fiyat → grup toplamı (2'li × 2, 4'lü × 4) */
export function groupTotal(perTicketCents, quantity) {
  return perTicketCents == null ? null : Math.round(perTicketCents * quantity);
}

/** Grup toplamı → bilet başı (each); kart, mesaj ve ilan fiyatı each'tir (2026-11-07) */
export function perTicket(groupCents, quantity) {
  return groupCents == null ? null : Math.round(groupCents / quantity);
}

const byPrice = (a, b) => a.price - b.price;

function median(sortedPrices) {
  const n = sortedPrices.length;
  if (n === 0) return null;
  const mid = Math.floor(n / 2);
  return n % 2 ? sortedPrices[mid] : (sortedPrices[mid - 1] + sortedPrices[mid]) / 2;
}

/**
 * Fahiş fiyat sınırları: fiyata göre sıralı ilk 10'un medyanı M → [M / 2, 2 × M] (§5 Karar 6).
 * @returns {{min: number, max: number, median: number} | null}
 */
export function outlierBounds(listings) {
  const sorted = listings.map((l) => l.price).sort((a, b) => a - b);
  const m = median(sorted.slice(0, MARKET_REFERENCE.medianWindow));
  return m == null ? null : { min: m / 2, max: m * 2, median: m };
}

/**
 * Market reference (source site, §4 Karar 2 + §5 Karar 1 ve 6).
 * 1. Section market listing'lerin ilk 10'unun medyanına göre M / 2 – 2 × M dışı elenir.
 * 2. Kalanlardan en ucuz 5'i alınır; 3'ten azsa aynı sınırlar içindeki en ucuz category-only'lerle 3'e tamamlanır.
 * 3. Hiç section market listing yoksa aynı işlem category-only'ler üzerinde yapılır.
 * 4. Havuzun ortalaması (yuvarlanmış).
 *
 * @param {Array<{price: number}>} sectionListings
 * @param {Array<{price: number}>} categoryListings
 * @returns {{value: number|null, pool: Array, bounds: object|null}}
 */
export function marketReference(sectionListings, categoryListings) {
  const { maxPool, minPool } = MARKET_REFERENCE;
  const base = sectionListings.length ? sectionListings : categoryListings;
  const bounds = outlierBounds(base);
  if (!bounds) return { value: null, pool: [], bounds: null };

  const within = (l) => l.price >= bounds.min && l.price <= bounds.max;
  const pool = [...base].filter(within).sort(byPrice).slice(0, maxPool);

  if (sectionListings.length && pool.length < minPool) {
    const fill = [...categoryListings].filter(within).sort(byPrice).slice(0, minPool - pool.length);
    pool.push(...fill);
  }

  if (!pool.length) return { value: null, pool: [], bounds };
  const value = Math.round(pool.reduce((sum, l) => sum + l.price, 0) / pool.length);
  return { value, pool, bounds };
}

/**
 * Site min price (target sites, §4 Karar 3): section market listing'lerin en ucuzu, yoksa category-only'lerin en ucuzu.
 * @returns {{value: number|null, listing: object|null}}
 */
export function siteMinPrice(sectionListings, categoryListings) {
  const list = sectionListings.length ? sectionListings : categoryListings;
  if (!list.length) return { value: null, listing: null };
  const cheapest = list.reduce((min, l) => (l.price < min.price ? l : min));
  return { value: cheapest.price, listing: cheapest };
}
