/* ======================================================================
 * İlan kartı ve query modal'ının ortak sabitleri (backend-scheduler.md §9, §12)
 * ====================================================================== */

export const STATUS = {
  PRICE_UP: { label: "FİYAT ARTTIR", tone: "priceUp" },
  LOW_STOCK: { label: "AZ BİLET VAR", tone: "lowStock" },
  OPPORTUNITY: { label: "FIRSAT VAR", tone: "opportunity" },
  STOCKABLE: { label: "STOK YAPILABİLİR", tone: "stockable" },
  PRICE_DOWN: { label: "FİYAT AZALT", tone: "priceDown" },
  NORMAL: { label: "NORMAL", tone: "normal" },
  STOPPED: { label: "DURDURULDU", tone: "stopped" },
  EXPIRED: { label: "TARİH GEÇTİ", tone: "expired" },
};

/** Siteler (kart sütun sırası); ilanda olmayan site "—" olur */
export const SITE_COLUMNS = [
  { key: "ticketmaster", label: "Primary", urlField: "primaryEventUrl" },
  { key: "viagogo", label: "Viagogo", urlField: "viagogoEventUrl" },
  { key: "stubhub", label: "StubHub", urlField: "stubhubEventUrl" },
  { key: "gigsberg", label: "Gigsberg", urlField: "gigsbergEventUrl" },
  { key: "vivid", label: "Vivid", urlField: "vividEventUrl" },
  { key: "ticombo", label: "Ticombo", urlField: "ticomboEventUrl" },
  { key: "tixstock", label: "TixStock", urlField: "tixstockEventUrl" },
];

/** Her koşulun hücredeki ve rozetteki işareti (§9 Karar 5) */
export const CONDITION_GLYPH = { PRICE_UP: "▲", PRICE_DOWN: "▼", LOW_STOCK: "!", OPPORTUNITY: "★", STOCKABLE: "◆" };

export const FLAG_CODE_MAP = { uk: "gb" };

export const formatDate = (iso) => (iso ? iso.split("-").reverse().join(".") : "");

/** Etkinlik tarihi geçtiyse kayıtlı durumdan bağımsız olarak "Tarih Geçti" */
export function displayStatus(listing) {
  const today = new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD, yerel saat
  if (listing.eventDate && listing.eventDate < today) return "EXPIRED";
  return STATUS[listing.status] ? listing.status : "NORMAL";
}

/** Source site (§2): konserde Viagogo, futbolda StubHub */
/** Varsayılan kaynak (eski kayıtlar için); kayıtlı kaynak `listing.sourceSite` (source-site.md §5) */
export const sourceSiteFor = (eventType) => (eventType === "FOOTBALL" ? "stubhub" : "viagogo");
