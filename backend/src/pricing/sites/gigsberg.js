import { fetchListings, extractEventId } from "../../secondary/fetch/fetchGigsbergAvailability.js";
import { convert } from "../../shared/fxService.js";
import { QUANTITIES, ALL_SITES } from "../core/constants.js";
import { classifyMarketListing } from "../core/matching.js";
import { rowContext, isTracked, emptyBuckets, addToBucket, perTicketToGroupCents, sleep, REQUEST_GAP_MS } from "./common.js";

/* ======================================================================
 * Gigsberg — her zaman target (§6.1)
 *
 * 2'li ve 4'lü için `number_of_tickets` ile tüm sayfalar (500'lük); etkinlik toplamı adet filtresiz istekteki
 * market listing sayısı (§3.9). Fiyat `proceeds` (bilet başı, fee'siz).
 * Section'lılar block numarasıyla (category adı ne olursa olsun), category-only'ler tüm sitelerin orijinal
 * category adlarıyla eşleşir (§4 Karar 7).
 * ====================================================================== */

const SITE = "gigsberg";
const MAX_PAGES = 10;
const ALIAS_SITES = ALL_SITES.filter((s) => s !== SITE);

export async function fetchListingPrices({ listing, rows }) {
  const eventId = Number(listing.gigsbergEventId || extractEventId(listing.gigsbergEventUrl));
  if (!eventId) throw new Error("Gigsberg event id bulunamadı");
  const result = { requestCount: 0, eventTotalListings: null, rows: emptyBuckets(rows) };

  const request = async (quantity) => {
    if (result.requestCount > 0) await sleep(REQUEST_GAP_MS);
    const data = await fetchListings(eventId, quantity, { maxPages: MAX_PAGES, includeTotalTickets: false });
    result.requestCount += Math.max(1, Math.ceil(data.items.length / 500));
    return data.items;
  };

  result.eventTotalListings = (await request(null)).length;

  const tracked = rows.filter((r) => isTracked(r, SITE)).map((r) => ({ row: r, ctx: rowContext(r, SITE, ALIAS_SITES) }));
  if (!tracked.length) return result;

  for (const q of QUANTITIES) {
    for (const item of await request(q)) {
      let price = perTicketToGroupCents(item.proceeds, q);
      if (price == null) continue;
      if (item.currency_code && item.currency_code !== "EUR") price = await convert(price, item.currency_code, "EUR");

      for (const { row, ctx } of tracked) {
        const kind = classifyMarketListing({ section: item.block, categoryLabel: item.category_name }, ctx);
        if (kind) {
          addToBucket(result.rows[row.id][q], kind, { price, label: item.block || item.category_name });
          break;
        }
      }
    }
  }
  return result;
}
