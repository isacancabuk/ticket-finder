import { fetchTicomboUrl } from "../../secondary/fetch/fetchTicomboAvailability.js";
import { extractTicomboEventId } from "../../secondary/manifest/fetchTicomboManifestSections.js";
import { TICOMBO_BASE, reloadTicomboCookiesFromDisk } from "../../secondary/shared/ticomboCookieStore.js";
import { QUANTITIES, MARKET_REFERENCE } from "../core/constants.js";
import { classifyMarketListing } from "../core/matching.js";
import { rowContext, isTracked, emptyBuckets, addToBucket, perTicketToGroupCents, sleep, REQUEST_GAP_MS } from "./common.js";

/* ======================================================================
 * Ticombo — target; "Diğer" etkinlikte source olabilir (§6.1, source-site.md §5)
 *
 * Her category × 2'li / 4'lü: `categories` filtresi (row'un Ticombo VE TixStock adları, §4 Karar 5; ayrıca kullanıcının
 * category adı) +
 * `quantity`, fiyata göre sıralı 80'lik sayfalar; ilk section'lı market listing bulunana kadar cursor ile devam.
 * Sayı: filtreli isteğin `meta.total`'ı; etkinlik toplamı filtresiz isteğin `meta.total`'ı (§3.9).
 * Fiyat (bilet başı, fee'siz) = `price.sellingEur / (1 + commissionRate / 100)` (2026-11-02, kullanıcı kararı):
 * `price.originalEur` "external" / "user" kaynaklı market listing'lerde güvenilir değil (48 € / 262 €, 358 € / 238 €).
 * Source: fiyat `price.sellingEur` (alıcı fiyatı, fee'li); sayfalar medyan için 10 section market listing'e kadar.
 * ====================================================================== */

const SITE = "ticombo";
const MAX_PAGES = 5;

/** Fee'siz bilet fiyatı: alıcı fiyatından Ticombo komisyonu çıkarılır; komisyon oranı yoksa originalEur */
export function feeFreePerTicket(price) {
  const selling = Number(price?.sellingEur);
  const rate = Number(price?.commissionRate);
  if (Number.isFinite(selling) && selling > 0 && Number.isFinite(rate) && rate >= 0) return selling / (1 + rate / 100);
  return price?.originalEur ?? null;
}

function listingsUrl(eventId, params) {
  const base = `${TICOMBO_BASE}/prod/discovery/events/${eventId}/listings?limit=80&include=$total&sort=lowestprice&hideUnavailableListings=false&allInPricing=true&platform=tc_de`;
  return base + params;
}

/** Ticombo'nun kendi ve TixStock kaynaklı adlandırması için iki önek (Secondary'deki `1:` / `4:` biçimi) */
function categoriesParam(names) {
  return `&categories=${encodeURIComponent(names.map((n) => `1:${n}|4:${n}`).join("|"))}`;
}

export async function fetchListingPrices({ listing, rows, role }) {
  const eventId = extractTicomboEventId(listing.ticomboEventUrl);
  if (!eventId) throw new Error("Ticombo event id bulunamadı");
  const result = { requestCount: 0, eventTotalListings: null, rows: emptyBuckets(rows) };

  const get = async (url) => {
    if (result.requestCount > 0) await sleep(REQUEST_GAP_MS);
    result.requestCount++;
    let res = await fetchTicomboUrl(url);
    if (res.status === 401 || res.status === 403) {
      reloadTicomboCookiesFromDisk();
      result.requestCount++;
      res = await fetchTicomboUrl(url);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Ticombo listings HTTP ${res.status}: ${text.slice(0, 150)}`);
    }
    return res.json();
  };

  result.eventTotalListings = (await get(listingsUrl(eventId, ""))).meta?.total ?? null;

  for (const row of rows) {
    if (!isTracked(row, SITE)) continue;
    const ctx = rowContext(row, SITE, ["tixstock"]);
    // Ticombo'nun kendi adı, TixStock kaynaklıların adı ve kullanıcının category adı (Ticombo'nun kendi market
    // listing'leri wizard'ın kaydettiğinden farklı adla gelebiliyor: "Upper Tier" / "Upper Ring")
    const names = [row.ticomboOriginalCategory, row.tixstockOriginalCategory, row.category].filter(Boolean);
    if (!names.length) continue;

    for (const q of QUANTITIES) {
      const bucket = result.rows[row.id][q];
      let url = listingsUrl(eventId, `&quantity=${q}${categoriesParam([...new Set(names)])}`);
      for (let page = 1; page <= MAX_PAGES && url; page++) {
        const data = await get(url);
        if (page === 1) bucket.count = data.meta?.total ?? null;

        for (const item of data.payload || []) {
          if (item.status && item.status !== "ACTIVE") continue;
          const ticket = item.ticket || {};
          const kind = classifyMarketListing({ section: ticket.section, categoryLabel: ticket.category }, ctx);
          const perTicket = role === "source" ? Number(item.price?.sellingEur) || null : feeFreePerTicket(item.price);
          const price = perTicketToGroupCents(perTicket, q);
          if (price != null) addToBucket(bucket, kind, { price, label: ticket.section || ticket.category });
        }

        const next = data.meta?.cursor?.next;
        const enough = role === "source" ? bucket.section.length >= MARKET_REFERENCE.medianWindow : bucket.section.length > 0;
        url = !enough && next ? `${listingsUrl(eventId, `&quantity=${q}${categoriesParam([...new Set(names)])}`)}&page=${encodeURIComponent(next)}` : null;
      }
    }
  }
  return result;
}
