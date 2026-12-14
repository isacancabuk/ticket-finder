import { fetchQuantityPageWithRefresh, resolveSectionsFromVenueConfig } from "../../secondary/fetch/fetchViagogoAvailability.js";
import { convert } from "../../shared/fxService.js";
import { QUANTITIES, MARKET_REFERENCE } from "../core/constants.js";
import { classifyMarketListing, normalizeLabel } from "../core/matching.js";
import { rowContext, isTracked, emptyBuckets, addToBucket, perTicketToGroupCents, sleep } from "./common.js";

/* ======================================================================
 * Viagogo (stubhub.com) — konserde source, futbolda target (§6.1)
 *
 * 1. Filtresiz `quantity=0` isteği: etkinlik toplamı (`totalCount`), venue config ve ticket class adları.
 * 2. Her category row için ticket class'lar: section kodlarından (venue config) + category adından.
 * 3. Her category × 2'li / 4'lü: `ticketClasses` filtreli, fiyata göre sıralı 10'luk sayfalar.
 *    Source: medyan için 10 section market listing'e kadar (en fazla 3 sayfa); target: ilk section'lı bulunana kadar.
 *    Sayfa numarası URL'de de gönderilir (`pageInUrl`): site gövdedeki `CurrentPage`'i yok sayıp hep ilk sayfayı
 *    veriyordu (2026-12-07).
 * Fiyat `rawPrice` (bilet başı): source `EstimatedFees=true` (fee'li), target `false` (fee'siz).
 * Sayı: filtreli isteğin `totalCount`'u (§3.9).
 *
 * Haritasız etkinlikler (ör. bazı futbol maçları: `ticketClass = 0`, venue config yok, section yalnızca metin):
 * category ticket class'tan çözülemezse filtresiz, fiyata göre sıralı sayfalar okunur ve market listing'ler
 * section metniyle sınıflanır ("134" → section kodu, "Longside Upper" → category adı). Sayı bu durumda
 * sınıflanan market listing sayısıdır.
 * ====================================================================== */

const SITE = "viagogo";
const MAX_PAGES = 3;
const UNMAPPED_MAX_PAGES = 5;
const PAGE_SIZE = 10;
const GAP_MS = 1500; // Secondary ile aynı

/** Row'un ticket class id'leri: section kodları venue config'ten + category adı ticket class adlarından */
function resolveTicketClasses(row, ctx, venueConfig, ticketClassPairs) {
  const ids = new Set();
  const aliasSet = new Set(ctx.categoryAliases.map(normalizeLabel));

  const rawCodes = String(row.viagogoSections || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s && !aliasSet.has(normalizeLabel(s)))
    .map((s) => s.toUpperCase());
  if (rawCodes.length && venueConfig) {
    for (const id of resolveSectionsFromVenueConfig(rawCodes, venueConfig).ticketClassIds) ids.add(Number(id));
  }

  for (const [id, name] of Object.entries(ticketClassPairs || {})) {
    if (aliasSet.has(normalizeLabel(name))) ids.add(Number(id));
  }
  return [...ids];
}

async function toEurGroupCents(item, quantity) {
  const cents = perTicketToGroupCents(item.rawPrice, quantity);
  if (cents == null) return null;
  const currency = item.buyerCurrencyCode || "EUR";
  return currency === "EUR" ? cents : convert(cents, currency, "EUR");
}

export async function fetchListingPrices({ listing, rows, role }) {
  const eventUrl = listing.viagogoEventUrl;
  const TAG = `[pricing:viagogo]`;
  const estimatedFees = role === "source";
  const result = { requestCount: 0, eventTotalListings: null, rows: emptyBuckets(rows) };

  const fetchPage = async (quantity, ticketClassIds, page) => {
    if (result.requestCount > 0) await sleep(GAP_MS);
    result.requestCount++;
    return fetchQuantityPageWithRefresh(TAG, eventUrl, quantity, [], ticketClassIds, page, { estimatedFees, pageInUrl: true });
  };

  const first = await fetchPage(0, [], 1);
  result.eventTotalListings = first.totalCount ?? null;

  const unmappedRows = [];
  for (const row of rows) {
    if (!isTracked(row, SITE)) continue;
    const ctx = rowContext(row, SITE);
    const classIds = resolveTicketClasses(row, ctx, first.venueConfig, first.ticketClassPairs);
    if (!classIds.length) {
      unmappedRows.push({ row, ctx });
      continue;
    }

    for (const q of QUANTITIES) {
      const bucket = result.rows[row.id][q];
      const seen = new Set();
      for (let page = 1; page <= MAX_PAGES; page++) {
        const data = await fetchPage(q, classIds, page);
        if (page === 1) bucket.count = data.totalCount ?? 0;

        const fresh = (data.items || []).filter((item) => !seen.has(item.id));
        fresh.forEach((item) => seen.add(item.id));
        for (const item of fresh) {
          const kind = classifyMarketListing(
            { section: item.section, categoryLabel: item.ticketClassName, inCategory: classIds.includes(Number(item.ticketClass)) },
            ctx
          );
          const price = await toEurGroupCents(item, q);
          if (price != null) addToBucket(bucket, kind, { price, label: item.section });
        }

        // Sayfa yine de tekrar gelirse (aynı market listing'ler) → yeni market listing yoksa dur
        const exhausted = !fresh.length || (data.items || []).length < PAGE_SIZE || page * PAGE_SIZE >= (data.totalCount ?? 0);
        const enough = role === "source" ? bucket.section.length >= MARKET_REFERENCE.medianWindow : bucket.section.length > 0;
        if (exhausted || enough) break;
      }
    }
  }

  if (unmappedRows.length) await fetchUnmapped(unmappedRows, role, result, fetchPage);
  return result;
}

/** Haritasız etkinlik: filtresiz sayfalar, section metniyle sınıflama (tüm haritasız row'lar aynı sayfaları paylaşır) */
async function fetchUnmapped(unmappedRows, role, result, fetchPage) {
  for (const q of QUANTITIES) {
    for (const { row } of unmappedRows) result.rows[row.id][q].count = 0;
    const seen = new Set();

    for (let page = 1; page <= UNMAPPED_MAX_PAGES; page++) {
      const data = await fetchPage(q, [], page);
      const fresh = (data.items || []).filter((item) => !seen.has(item.id));
      fresh.forEach((item) => seen.add(item.id));
      for (const item of fresh) {
        const label = item.ticketClassName || item.section;
        for (const { row, ctx } of unmappedRows) {
          const kind = classifyMarketListing({ section: item.section, categoryLabel: label }, ctx);
          if (!kind) continue;
          const price = await toEurGroupCents(item, q);
          const bucket = result.rows[row.id][q];
          if (price != null) addToBucket(bucket, kind, { price, label: item.section });
          bucket.count++;
          break;
        }
      }

      const exhausted = !fresh.length || (data.items || []).length < PAGE_SIZE || page * PAGE_SIZE >= (data.totalCount ?? 0);
      const enough = unmappedRows.every(({ row }) => {
        const b = result.rows[row.id][q];
        return role === "source" ? b.section.length >= MARKET_REFERENCE.medianWindow : b.section.length > 0;
      });
      if (exhausted || enough) break;
    }
  }
}
