import { fetchVividListings } from "../../secondary/fetch/fetchVividAvailability.js";
import { QUANTITIES } from "../core/constants.js";
import { classifyMarketListing } from "../core/matching.js";
import { vividCanBuy } from "../core/quantity.js";
import { rowContext, isTracked, emptyBuckets, addToBucket, perTicketToGroupCents } from "./common.js";

/* ======================================================================
 * Vivid Seats — her zaman target (§6.1)
 *
 * Tek request'te tüm market listing'ler; 2'li / 4'lü `m` (satın alınabilir adetler) ile ayrılır.
 * Category = `groups` içinde `c` id'sinin adı; section = `s`. Fiyat `localPrices.p` (bilet başı EUR, fee'siz).
 * Etkinlik toplamı `global[0].listingCount` (§3.9).
 * ====================================================================== */

const SITE = "vivid";

export async function fetchListingPrices({ listing, rows }) {
  const result = { requestCount: 1, eventTotalListings: null, rows: emptyBuckets(rows) };

  const res = await fetchVividListings(listing.vividEventUrl);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Vivid listings HTTP ${res.status}: ${text.slice(0, 150)}`);
  }
  const data = await res.json();
  const tickets = data.tickets || [];
  const groupName = new Map((data.groups || []).filter((g) => g.i && g.n).map((g) => [String(g.i), g.n]));
  result.eventTotalListings = parseInt(data.global?.[0]?.listingCount || "", 10) || tickets.length;

  const tracked = rows.filter((r) => isTracked(r, SITE)).map((r) => ({ row: r, ctx: rowContext(r, SITE) }));
  for (const t of tickets) {
    const categoryLabel = groupName.get(String(t.c)) || null;
    const section = t.s || t.sectionName || "";
    for (const { row, ctx } of tracked) {
      const kind = classifyMarketListing({ section, categoryLabel }, ctx);
      if (!kind) continue;
      for (const q of QUANTITIES) {
        if (!vividCanBuy(t.m, q)) continue;
        const price = perTicketToGroupCents(t.localPrices?.p, q);
        if (price != null) addToBucket(result.rows[row.id][q], kind, { price, label: section || categoryLabel });
      }
      break;
    }
  }
  return result;
}
