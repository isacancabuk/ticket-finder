/* ======================================================================
 * Listing pricing sabitleri (docs/listing-pricing/backend-scheduler.md)
 * ====================================================================== */

/** Secondary siteler (sıra kartın sütun sırasıyla aynı) */
export const SECONDARY_SITES = ["viagogo", "stubhub", "gigsberg", "vivid", "ticombo", "tixstock"];

/** Primary (yalnızca konserler, §14) */
export const PRIMARY_SITE = "ticketmaster";

export const ALL_SITES = [PRIMARY_SITE, ...SECONDARY_SITES];

/** 2'li / 4'lü */
export const QUANTITIES = [2, 4];

/** Etkinlik tipleri; "Diğer"de kaynak site seçilir (source-site.md §5) */
export const EVENT_TYPES = ["CONCERT", "FOOTBALL", "OTHER"];

/** Varsayılan source site (§2): konserde Viagogo, futbolda StubHub. "Diğer"de kullanıcı seçer. */
export function sourceSiteFor(eventType) {
  return eventType === "FOOTBALL" ? "stubhub" : "viagogo";
}

/** İlanın kayıtlı source site'ı (eski satırlar için etkinlik tipinden) */
export function listingSourceSite(listing) {
  return listing.sourceSite || sourceSiteFor(listing.eventType);
}

/**
 * Decision katsayıları (§10). Karşılaştırmalar grup toplamı üzerinden yapılır.
 * Tam sayı aritmetiği için yüzde olarak tutulur (2 → 200).
 * FİYAT ARTTIR / AZALT ve FIRSAT VAR sınırları satırın referans aralığından gelir (REFERENCE_RANGE).
 */
export const THRESHOLDS = {
  stockablePct: 200, // P × 2 < M → STOK YAPILABİLİR (sabit, 2026-11-18)
  lowStockMin: 3, // N < 3 → AZ BİLET VAR
};

/**
 * Referans aralığı (source-site.md §6): kaynak ortalamasının yüzde kaç FAZLASI normal sayılır.
 * 75–125 → M × 1,75 – M × 2,25. L alt sınırın altında FİYAT ARTTIR, üst sınırın üstünde FİYAT AZALT;
 * FIRSAT VAR sınırı alt ucu izler; önerilen fiyat aralığın ortası.
 */
export const REFERENCE_RANGE = { low: 75, high: 125, min: 0, max: 1000 };

/** Category row × adet için referans aralığı { low, high } (yüzde fazlası) */
export function referenceRangeOf(row, quantity) {
  const k = quantity === 2 ? "Dual" : "Quad";
  return {
    low: row?.[`referenceLow${k}`] ?? REFERENCE_RANGE.low,
    high: row?.[`referenceHigh${k}`] ?? REFERENCE_RANGE.high,
  };
}

/** Market reference havuzu (§4, §5) */
export const MARKET_REFERENCE = {
  medianWindow: 10, // medyan ilk 10 section market listing'den
  maxPool: 5, // en ucuz en fazla 5
  minPool: 3, // 3'ten azsa category-only ile 3'e tamamlanır
};

/**
 * Status kodları ve sırası (§9). Sıra hem önem hem sayfadaki kart sırasıdır.
 * Decision engine'in ürettiği status'ler 1–6; STOPPED / EXPIRED kullanıcı / sistem.
 */
export const STATUS = {
  PRICE_UP: "PRICE_UP",
  LOW_STOCK: "LOW_STOCK",
  OPPORTUNITY: "OPPORTUNITY",
  STOCKABLE: "STOCKABLE",
  PRICE_DOWN: "PRICE_DOWN",
  NORMAL: "NORMAL",
  STOPPED: "STOPPED",
  EXPIRED: "EXPIRED",
};

export const STATUS_ORDER = [
  STATUS.PRICE_UP,
  STATUS.LOW_STOCK,
  STATUS.OPPORTUNITY,
  STATUS.STOCKABLE,
  STATUS.PRICE_DOWN,
  STATUS.NORMAL,
  STATUS.STOPPED,
  STATUS.EXPIRED,
];

/** Bildirim üreten koşullar (§10, Karar 8) */
export const ALERT_CONDITIONS = [STATUS.PRICE_UP, STATUS.LOW_STOCK, STATUS.OPPORTUNITY, STATUS.STOCKABLE, STATUS.PRICE_DOWN];

/** Küçük sayı = daha önemli */
export function statusRank(status) {
  const i = STATUS_ORDER.indexOf(status);
  return i === -1 ? STATUS_ORDER.length : i;
}
