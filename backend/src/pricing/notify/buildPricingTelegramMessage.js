import { STATUS, THRESHOLDS, REFERENCE_RANGE, listingSourceSite } from "../core/constants.js";
import { suggestedPrice, opportunityLimit } from "../core/decision.js";

/* ======================================================================
 * Telegram mesaj metni (backend-scheduler.md §13 Karar 4)
 * Her yeni koşul ayrı mesaj; her mesajda Not satırı ve status'ü tetikleyen sitenin linki.
 * ====================================================================== */

export const SITE_LABELS = {
  ticketmaster: "Ticketmaster",
  viagogo: "Viagogo",
  stubhub: "StubHub",
  gigsberg: "Gigsberg",
  vivid: "Vivid",
  ticombo: "Ticombo",
  tixstock: "TixStock",
};

const HEADERS = {
  [STATUS.PRICE_UP]: "🔴 FİYAT ARTTIR",
  [STATUS.PRICE_DOWN]: "🟣 FİYAT AZALT",
  [STATUS.LOW_STOCK]: "🟠 AZ BİLET VAR",
  [STATUS.OPPORTUNITY]: "🔵 FIRSAT VAR",
  [STATUS.STOCKABLE]: "🟢 STOK YAPILABİLİR",
};

/** EUR cent → "1.900 €" (binlik ayraçlı tam euro) */
export function formatEuro(cents) {
  if (cents == null) return "–";
  return `${Math.round(cents / 100).toLocaleString("tr-TR")} €`;
}

const pct = (v, p) => (v * p) / 100;

function formatDate(iso) {
  return iso ? iso.split("-").reverse().join(".") : "–";
}

function countryFlag(code) {
  const cc = String(code || "").toUpperCase() === "UK" ? "GB" : String(code || "").toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) return "";
  return String.fromCodePoint(...[...cc].map((c) => c.charCodeAt(0) + 127397));
}

/**
 * PRICING_TELEGRAM_USERNAMES="Cafer:@cafer,Kadir:5092712062" → broker'ın Telegram karşılığı.
 * Kullanıcı adı ("@cafer" ya da "cafer") ya da kullanıcı adı olmayanlar için sayısal Telegram kullanıcı id'si.
 * @returns {{ username: string } | { userId: number } | null}
 */
function brokerTelegram(broker, env = process.env.PRICING_TELEGRAM_USERNAMES || "") {
  for (const pair of env.split(",")) {
    const [name, user] = pair.split(":").map((s) => s?.trim());
    if (!name || !user || name.toLowerCase() !== String(broker || "").toLowerCase()) continue;
    if (/^\d+$/.test(user)) return { userId: Number(user) };
    return { username: user.startsWith("@") ? user : `@${user}` };
  }
  return null;
}

/** Mesajdaki broker metni: kullanıcı adı varsa "@…", yoksa broker'ın adı (id'li etiket entity ile eklenir) */
export function brokerMention(broker, env) {
  const t = brokerTelegram(broker, env);
  return t?.username || broker || "–";
}

/**
 * Kullanıcı adı olmayan broker için Telegram "text_mention" entity'si: mesajdaki "👤 <ad>" kısmı o kişiye bağlanır
 * ve bildirimi alır. Offset / uzunluk UTF-16 birimiyle (JS string index'i ile aynı).
 * @returns {Array} sendMessage `entities` dizisi (boş olabilir)
 */
export function brokerMentionEntities(text, broker, env) {
  const t = brokerTelegram(broker, env);
  if (!t?.userId || !broker) return [];
  const marker = `👤 ${broker}`;
  const at = text.indexOf(marker);
  if (at === -1) return [];
  return [{ type: "text_mention", offset: at + "👤 ".length, length: broker.length, user: { id: t.userId } }];
}

const qtyLabel = (q) => (q === 2 ? "2'li" : "4'lü");

/** Not satırı; PRICING_TELEGRAM_TEST=true (yalnızca local) iken başına "TEST" eklenir ki canlı bildirimlerle karışmasın */
function noteText(description, test = process.env.PRICING_TELEGRAM_TEST === "true") {
  const note = description?.trim() || "";
  if (test) return note ? `TEST — ${note}` : "TEST";
  return note || "—";
}

/**
 * @param {object} p
 * @param {object} p.listing - PricingListing satırı (kart düzeyi alanlar)
 * @param {object} p.row - Category row
 * @param {2|4} p.quantity
 * @param {string} p.condition - PRICE_UP | PRICE_DOWN | LOW_STOCK | OPPORTUNITY
 * Tüm fiyatlar bilet başı (each), cent; çağıran çevirir.
 * @param {number} p.listingPrice - L
 * @param {{marketReference: number|null, count: number}} p.source - M ve N
 * @param {Object<string, number|null>} p.targets - { site: T }; null = o sitede ilan yok
 * @param {number|null} [p.primaryPrice] - P (STOK YAPILABİLİR)
 * @param {{low: number, high: number}} [p.range] - Satırın referans aralığı (varsayılan 75–125)
 * @param {string} [p.sourceSite] - Verilmezse listing'in kayıtlı kaynağı
 * @param {string|null} p.site - Tetikleyen site (link için)
 * @param {string|null} p.siteUrl
 * @returns {string}
 */
export function buildPricingTelegramMessage({
  listing,
  row,
  quantity,
  condition,
  listingPrice,
  source,
  targets = {},
  primaryPrice = null,
  range = { low: REFERENCE_RANGE.low, high: REFERENCE_RANGE.high },
  sourceSite = listingSourceSite(listing),
  site,
  siteUrl,
}) {
  const sourceLabel = SITE_LABELS[sourceSite];
  const place = [countryFlag(listing.eventCountry), listing.eventLocation].filter(Boolean).join(" ");
  const M = source?.marketReference ?? null;
  const N = source?.count ?? 0;

  const lines = [
    `${HEADERS[condition]} — ${listing.eventFullName || listing.eventName}`,
    `📅 ${formatDate(listing.eventDate)}${place ? ` · ${place}` : ""} · 👤 ${brokerMention(listing.brooker)}`,
    `📝 Not: ${noteText(listing.description)}`,
    ``,
    `🎫 ${row.category} · ${qtyLabel(quantity)}`,
  ];

  if (condition === STATUS.PRICE_UP || condition === STATUS.PRICE_DOWN) {
    const s = suggestedPrice(M, range);
    lines.push(
      `   İlan fiyatımız: ${formatEuro(listingPrice)}`,
      `   ${sourceLabel} ortalaması: ${formatEuro(M)} → normal aralık ${formatEuro(s?.range[0])} – ${formatEuro(s?.range[1])}`,
      `   💡 Önerilen fiyat: ${formatEuro(s?.suggested)}`
    );
  } else if (condition === STATUS.LOW_STOCK) {
    lines.push(N === 0 ? `   ${sourceLabel}'da ilan yok` : `   ${sourceLabel}'da yalnızca ${N} ilan var (sınır ${THRESHOLDS.lowStockMin})`);
    if (M != null) lines.push(`   ${sourceLabel} ortalaması: ${formatEuro(M)} · İlan fiyatımız: ${formatEuro(listingPrice)}`);
  } else if (condition === STATUS.OPPORTUNITY) {
    lines.push(
      `   ${sourceLabel} ortalaması: ${formatEuro(M)} → sınır ${formatEuro(M == null ? null : opportunityLimit(M, range))}`,
      targets[site] == null ? `   ${SITE_LABELS[site] || site}: ilan yok` : `   ${SITE_LABELS[site] || site} en ucuz: ${formatEuro(targets[site])}`
    );
    const others = Object.entries(targets)
      .filter(([s]) => s !== site)
      .sort((a, b) => (b[1] ?? -1) - (a[1] ?? -1))
      .map(([s, T]) => `${SITE_LABELS[s] || s} ${T == null ? "ilan yok" : formatEuro(T)}`);
    if (others.length) lines.push(`   (${others.join(", ")})`);
  } else if (condition === STATUS.STOCKABLE) {
    lines.push(
      `   Primary fiyatı: ${formatEuro(primaryPrice)} → 2 katı ${formatEuro(pct(primaryPrice, THRESHOLDS.stockablePct))}`,
      `   ${sourceLabel} ortalaması: ${formatEuro(M)}`
    );
  }

  if (siteUrl) lines.push(`🔗 ${SITE_LABELS[site] || site}: ${siteUrl}`);
  return lines.join("\n");
}
