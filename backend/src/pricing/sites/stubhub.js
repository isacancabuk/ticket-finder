import { fetchInventoryAPI, extractEventId } from "../../secondary/fetch/fetchStubhubAvailability.js";
import { convert } from "../../shared/fxService.js";
import { QUANTITIES } from "../core/constants.js";
import { classifyMarketListing } from "../core/matching.js";
import { rowContext, isTracked, emptyBuckets, addToBucket, perTicketToGroupCents, sleep, REQUEST_GAP_MS } from "./common.js";

/* ======================================================================
 * StubHub (stubhub.ie) — futbolda source, konserde target (§6.1)
 *
 * 2'li ve 4'lü için `quantity` + `rows=1000` ile tüm market listing'ler (1.000'i aşarsa `start` ile sayfalama);
 * category'ler bizde ayrılır. Etkinlik toplamı `quantity` boş isteğin `totalListings`'i (§3.9).
 * Fiyat `price.amount` (bilet başı): source `priceType=bundledPrice` (fee'li), target `listingPrice` (fee'siz).
 * Category = `zoneName`; section = `sectionName` ("Lower Ring C0").
 * ====================================================================== */

const SITE = "stubhub";
const ROWS = 1000;
const MAX_LISTINGS = 5000; // güvenlik sınırı (5 sayfa)

export async function fetchListingPrices({ listing, rows, role }) {
  const eventId = listing.stubhubEventId || extractEventId(listing.stubhubEventUrl);
  if (!eventId) throw new Error("StubHub event id bulunamadı");
  const priceType = role === "source" ? "bundledPrice" : "listingPrice";
  const result = { requestCount: 0, eventTotalListings: null, rows: emptyBuckets(rows) };

  const request = async (opts) => {
    if (result.requestCount > 0) await sleep(REQUEST_GAP_MS);
    result.requestCount++;
    return fetchInventoryAPI(eventId, { priceType, ...opts });
  };

  const total = await request({ quantity: "", rows: "1" });
  result.eventTotalListings = total.totalListings ?? null;

  const tracked = rows.filter((r) => isTracked(r, SITE)).map((r) => ({ row: r, ctx: rowContext(r, SITE) }));
  if (!tracked.length) return result;

  for (const q of QUANTITIES) {
    const listings = [];
    let totalListings = Infinity;
    for (let start = 0; start < Math.min(totalListings, MAX_LISTINGS); start += ROWS) {
      const data = await request({ quantity: q, rows: String(ROWS), start: String(start) });
      totalListings = data.totalListings ?? 0;
      const page = data.listing || [];
      listings.push(...page);
      if (page.length < ROWS) break;
    }

    for (const item of listings) {
      const perTicket = item.price?.amount;
      let price = perTicketToGroupCents(perTicket, q);
      if (price == null) continue;
      const currency = item.price?.currency || "EUR";
      if (currency !== "EUR") price = await convert(price, currency, "EUR");

      for (const { row, ctx } of tracked) {
        const kind = classifyMarketListing({ section: item.sectionName, categoryLabel: item.zoneName }, ctx);
        if (kind) {
          addToBucket(result.rows[row.id][q], kind, { price, label: item.sectionName?.trim() });
          break;
        }
      }
    }
  }
  return result;
}
