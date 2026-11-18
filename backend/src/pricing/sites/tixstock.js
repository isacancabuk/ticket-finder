import { fetchTixstockFeedPage, extractTixstockEventId } from "../../secondary/fetch/fetchTixstockAvailability.js";
import { convert } from "../../shared/fxService.js";
import { QUANTITIES } from "../core/constants.js";
import { classifyMarketListing } from "../core/matching.js";
import { tixstockCanBuyExactly } from "../core/quantity.js";
import { rowContext, isTracked, emptyBuckets, addToBucket, perTicketToGroupCents, sleep, REQUEST_GAP_MS } from "./common.js";

/* ======================================================================
 * TixStock — target; "Diğer" etkinlikte source olabilir (§6.1, source-site.md §5). Fee'li fiyat yok: source'ta da
 * `proceed_price` kullanılır (kullanıcı kararı 2026-11-18).
 *
 * `min_quantity=1`, `per_page=500` ile tüm sayfalar (Secondary'deki 4 sayfa sınırı yok, §5 Karar 5);
 * 2'li / 4'lü bizde ayrılır: market listing ancak TAM 2 / 4 bilet alınabiliyorsa sayılır.
 * Etkinlik toplamı ilk sayfanın `meta.total`'ı (ek request yok, §3.9). Fiyat `proceed_price` (bilet başı, fee'siz;
 * Secondary'deki %3 eklenmez).
 * ====================================================================== */

const SITE = "tixstock";
const PER_PAGE = 500;
const MAX_PAGES = 10;

export async function fetchListingPrices({ listing, rows }) {
  const eventId = listing.tixstockEventId || extractTixstockEventId(listing.tixstockEventUrl);
  if (!eventId) throw new Error("TixStock event id bulunamadı");
  const result = { requestCount: 0, eventTotalListings: null, rows: emptyBuckets(rows) };

  const items = [];
  let lastPage = 1;
  for (let page = 1; page <= Math.min(lastPage, MAX_PAGES); page++) {
    if (page > 1) await sleep(REQUEST_GAP_MS);
    result.requestCount++;
    const res = await fetchTixstockFeedPage(eventId, page, { perPage: PER_PAGE, minQuantity: 1 });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`TixStock feed HTTP ${res.status}: ${text.slice(0, 150)}`);
    }
    const data = await res.json();
    if (page === 1) {
      result.eventTotalListings = data.meta?.total ?? null;
      lastPage = data.meta?.last_page || 1;
    }
    items.push(...(data.data || []));
  }

  const tracked = rows.filter((r) => isTracked(r, SITE)).map((r) => ({ row: r, ctx: rowContext(r, SITE) }));
  for (const item of items) {
    const seat = item.seat_details || {};
    const sale = item.number_of_tickets_for_sale || {};
    const amount = item.proceed_price?.amount;
    const currency = item.proceed_price?.currency || "EUR";

    for (const { row, ctx } of tracked) {
      const kind = classifyMarketListing({ section: seat.section, categoryLabel: seat.category }, ctx);
      if (!kind) continue;
      for (const q of QUANTITIES) {
        const canBuy = tixstockCanBuyExactly(
          { available: sale.quantity_available, display: sale.display_quantity, splitType: item.ticket?.split_type, splitQuantity: sale.split_quantity },
          q
        );
        if (!canBuy) continue;
        let price = perTicketToGroupCents(amount, q);
        if (price == null) continue;
        if (currency !== "EUR") price = await convert(price, currency, "EUR");
        addToBucket(result.rows[row.id][q], kind, { price, label: seat.section || seat.category });
      }
      break;
    }
  }
  return result;
}
