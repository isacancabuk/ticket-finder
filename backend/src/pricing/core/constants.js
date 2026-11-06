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

/** Source site (§2): konserde Viagogo, futbolda StubHub */
export function sourceSiteFor(eventType) {
  return eventType === "FOOTBALL" ? "stubhub" : "viagogo";
}

/**
 * Decision katsayıları (§10). Karşılaştırmalar grup toplamı üzerinden yapılır.
 * Tam sayı aritmetiği için yüzde olarak tutulur (1,75 → 175).
 */
export const THRESHOLDS = {
  lowerPct: 175, // L < M × 1,75 → FİYAT ARTTIR
  upperPct: 225, // L > M × 2,25 → FİYAT AZALT
  opportunityPct: 175, // T > M × 1,75 → FIRSAT VAR
  stockablePct: 200, // P × 2 < M → STOK YAPILABİLİR
  suggestedPct: 200, // önerilen fiyat = M × 2
  lowStockMin: 3, // N < 3 → AZ BİLET VAR
};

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
