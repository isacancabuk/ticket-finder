import axios from "axios";
import { parseTicketmasterUrl } from "../../primary/utils/parseTicketmasterUrl.js";
import { DOMAIN_CURRENCY } from "../../primary/utils/currencyConfig.js";
import { EU_DOMAIN_CONFIG, EU_MAP_DOMAINS } from "../../primary/services/runQuery.js";
import { getTmCookie } from "../../primary/utils/tmCookieStore.js";
import { calculatePlacesCount } from "../../primary/services/evaluateAvailability.js";
import { getEventPriceData } from "../../primary/services/priceMapFetcher.js";
import { fetchUK } from "../../primary/fetchers/fetch-uk.js";
import { fetchMX } from "../../primary/fetchers/fetch-mx.js";
import { fetchAU } from "../../primary/fetchers/fetch-au.js";
import { fetchFR } from "../../primary/fetchers/fetch-fr.js";
import { fetchIT } from "../../primary/fetchers/fetch-it.js";
import { convert } from "../../shared/fxService.js";
import { QUANTITIES } from "../core/constants.js";
import { normalizeLabel } from "../core/matching.js";
import { seatsInAdjacentRuns } from "../core/quantity.js";
import { emptyBuckets, isTracked, sleep, REQUEST_GAP_MS } from "./common.js";

/* ======================================================================
 * Ticketmaster (Primary sütunu, yalnızca gösterilir; §14). "Diğer" etkinlikte source olabilir (source-site.md §5):
 * fiyatlar zaten fee'li; ortalama aynı market reference kuralıyla, sayı koltuk sayısı. STOK YAPILABİLİR o zaman yok.
 *
 * Kıta Avrupası (DE, ES, NL, BE, CH, SE, PL):
 *   Müsaitlik yanıtı (tüm satıştaki koltuklar) + etkinlik sayfası (`getEventPriceData`, her check'te).
 *   Primary (`standard`) ve Ticketmaster resale offer'ları birlikte; tüm ticket type'ların en ucuzu, fee'li.
 *   2'li / 4'lü: seated'da aynı satırda yan yana koltuk; ayakta alanda `placeCount`; resale'de `quantities`.
 *   Sayı: yan yana 2 (4) koltuk alınabilen koltuk sayısı; etkinlik toplamı salondaki boş koltuk sayısı.
 * UK / MX: mevcut fetcher'lar (`qty` / `minSeats` = 2 / 4), fetcher'ın yapabildiği kadar.
 * FR: `fetchFR` (FR Harvester proxy'si üzerinden; séance = `primarySeanceId`). Fiyatı grid'de olmayan koltuklar
 *   (ör. engelli kontenjanı) fiyat üretmez. Koltuk planı 30 sn cache'lendiği için bir check ~3–6 istek.
 * IT: `fetchIT` (yalnızca www.ticketmaster.it; ayakta alan dahil). Etkinliğin tek sipariş sınırı (`maxTickets`)
 *   adetten küçükse o adet fiyat almaz. Shop IT desteklenmez.
 * Ayrıntı: docs/listing-pricing/primary-fr-it.md
 * ====================================================================== */

const SITE = "ticketmaster";

/** Row'un kat kodu ve section kodları (büyük harf) */
function rowTarget(row) {
  return {
    level: String(row.ticketmasterOriginalCategory || "").toUpperCase().trim(),
    codes: new Set(
      String(row.ticketmasterSections || "")
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean)
    ),
  };
}

/** Müsaitlik anahtarı "<kat>-<section>" (ör. "E1-U1", "IG-GC") row'a ait mi */
function keyMatches(key, { level, codes }) {
  const full = String(key).toUpperCase();
  const dash = full.indexOf("-");
  const keyLevel = dash === -1 ? full : full.slice(0, dash);
  const keySection = dash === -1 ? "" : full.slice(dash + 1);
  if (codes.size) return codes.has(full) || (codes.has(keySection) && (!level || keyLevel === level));
  return Boolean(level) && keyLevel === level;
}

function offerPricePerTicket(offer, priceMap) {
  if (offer.type === "resale") return offer.price?.total ?? null;
  return priceMap?.[offer.priceType]?.[offer.priceLevel] ?? null;
}

async function fetchEu(domain, eventId, rows, result) {
  const config = EU_DOMAIN_CONFIG[domain];
  const cookie = getTmCookie(domain);
  const headers = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    Accept: "application/json, text/plain, */*",
    Referer: config.referer,
    Origin: config.origin,
    Cookie: cookie,
  };

  result.requestCount++;
  const res = await axios.get(`${config.baseUrl}/${eventId}?subChannelId=1`, { headers, timeout: 10000, validateStatus: (s) => s < 500 });
  const data = res.data;
  if (res.status === 403 || data?.response === "block") throw new Error(`BLOCK: Ticketmaster ${domain} ${res.status}`);
  if (!data || !Array.isArray(data.groups)) throw new Error(`PARSING_ERROR: Ticketmaster ${domain} yanıtında groups yok`);

  result.eventTotalListings = calculatePlacesCount(data);
  if (!data.groups.length) return;

  await sleep(REQUEST_GAP_MS);
  result.requestCount++;
  // Fiyat sayfası okunamazsa (ör. satış kuyruğu açıkken sayfa kuyruk sayfası döner) resale offer'ları fiyatlarını
  // yanıtta taşıdığı için yine değerlendirilir; fiyatı bilinmeyen primary offer'lar bu check'te atlanır.
  const priceData = (await getEventPriceData(eventId, config.priceDomain, cookie)) || { priceMap: {}, ticketTypes: [] };
  if (!priceData.priceLevels) result.note = `Ticketmaster ${domain} fiyat sayfası okunamadı (kuyruk?); yalnızca resale fiyatları`;

  const offers = new Map((data.offers || []).map((o) => [o.id, o]));
  const currency = DOMAIN_CURRENCY[domain] || "EUR";
  const targets = rows.filter((r) => isTracked(r, SITE)).map((r) => ({ row: r, target: rowTarget(r) }));

  for (const { row, target } of targets) {
    for (const q of QUANTITIES) {
      let minLocal = null;
      let cheapest = null;
      let seats = 0;

      for (const g of data.groups) {
        // Bu grupta row'a ait ve q adet alınabilen koltuk sayısı
        let groupSeats = 0;
        for (const [key, byRow] of Object.entries(g.places || {})) {
          if (!keyMatches(key, target)) continue;
          for (const rowSeats of Object.values(byRow || {})) groupSeats += seatsInAdjacentRuns(rowSeats || [], q);
        }
        for (const [key, info] of Object.entries(g.sections || {})) {
          if (keyMatches(key, target) && (info?.placeCount || 0) >= q) groupSeats += info.placeCount;
        }
        if (!groupSeats) continue;
        seats += groupSeats;

        for (const id of g.offerIds || []) {
          const offer = offers.get(id);
          if (!offer) continue;
          if (Array.isArray(offer.quantities) && offer.quantities.length && !offer.quantities.includes(q)) continue;
          const perTicket = offerPricePerTicket(offer, priceData.priceMap);
          if (perTicket == null) continue;
          if (minLocal == null || perTicket < minLocal) {
            minLocal = perTicket;
            const type = priceData.ticketTypes.find((t) => String(t.id) === String(offer.priceType));
            cheapest = { kind: offer.type, ticketType: offer.offerTypeDescription || type?.title || null };
          }
        }
      }

      const bucket = result.rows[row.id][q];
      bucket.count = seats;
      if (minLocal != null) {
        const local = minLocal * q;
        const price = currency === "EUR" ? local : await convert(local, currency, "EUR");
        bucket.section.push({ price, label: cheapest.ticketType, kind: cheapest.kind });
      }
    }
  }
}

async function fetchUkMx(domain, eventId, rows, result) {
  const currency = DOMAIN_CURRENCY[domain];
  for (const row of rows) {
    if (!isTracked(row, SITE)) continue;
    const { codes } = rowTarget(row);
    const sections = codes.size ? [...codes] : [normalizeLabel(row.ticketmasterOriginalCategory || row.category).toUpperCase()];
    for (const q of QUANTITIES) {
      result.requestCount++;
      const r =
        domain === "UK"
          ? await fetchUK({ eventId, sectionsToCheck: sections, maxPrice: null, qty: q })
          : await (domain === "AU" ? fetchAU : fetchMX)({ eventId, sectionsToCheck: sections, minSeats: q, maxPrice: null });
      if (!r.success) throw new Error(r.errorMessage || `Ticketmaster ${domain} hata`);
      if (result.eventTotalListings == null) result.eventTotalListings = r.placesCount ?? null;
      if (r.foundPrice != null) {
        const local = r.foundPrice * q;
        const price = currency === "EUR" ? local : await convert(local, currency, "EUR");
        result.rows[row.id][q].section.push({ price, label: (r.foundSections || []).join(", ") });
      }
    }
  }
}

/** FR / IT fetcher'larına verilecek section filtresi: seçilen kodlar, yoksa kategori kodu / adı */
function rowSectionFilter(row) {
  const { level, codes } = rowTarget(row);
  if (codes.size) return [...codes].join(",");
  return level || normalizeLabel(row.category).toUpperCase();
}

async function fetchFrIt(domain, eventId, listing, rows, result) {
  for (const row of rows) {
    if (!isTracked(row, SITE)) continue;
    const section = rowSectionFilter(row);
    for (const q of QUANTITIES) {
      result.requestCount++;
      const r =
        domain === "FR"
          ? await fetchFR({
              eventId,
              seanceId: listing.primarySeanceId || null,
              section,
              minSeats: q,
              maxPrice: null,
              eventUrl: listing.primaryEventUrl,
              dbEventName: listing.eventFullName,
            })
          : await fetchIT({ eventId, section, minSeats: q, maxPrice: null, eventUrl: listing.primaryEventUrl });
      if (!r.success) throw new Error(r.errorMessage || `Ticketmaster ${domain} hata`);
      if (result.eventTotalListings == null) result.eventTotalListings = r.placesCount ?? null;
      if (r.maxTickets && q > r.maxTickets) continue;
      if (r.isAvailable && r.foundPrice != null) {
        result.rows[row.id][q].section.push({ price: r.foundPrice * q, label: r.foundSection || null });
      }
    }
  }
}

export async function fetchListingPrices({ listing, rows }) {
  const { domain, eventId } = parseTicketmasterUrl(listing.primaryEventUrl);
  const result = { requestCount: 0, eventTotalListings: null, rows: emptyBuckets(rows) };

  if (EU_MAP_DOMAINS.includes(domain)) await fetchEu(domain, eventId, rows, result);
  else if (domain === "UK" || domain === "MX" || domain === "AU") await fetchUkMx(domain, eventId, rows, result);
  else if (isSupportedPrimaryUrl(listing.primaryEventUrl)) await fetchFrIt(domain, eventId, listing, rows, result);
  else throw new Error(`Ticketmaster ${domain} listing pricing'de desteklenmiyor (§14)`);

  return result;
}

/** Desteklenen domain'ler (§14 Karar 2; FR ve IT 2026-11-14, primary-fr-it.md). IT'de yalnızca www, Shop IT değil. */
export function isSupportedPrimaryUrl(url) {
  try {
    const { domain, site, eventId } = parseTicketmasterUrl(url);
    if (site !== "TICKETMASTER") return false;
    if (domain === "FR") return true;
    if (domain === "IT") return new URL(url).hostname.replace(/^www\./, "") === "ticketmaster.it" && !/^\d+$/.test(eventId);
    return EU_MAP_DOMAINS.includes(domain) || domain === "UK" || domain === "MX" || domain === "AU";
  } catch {
    return false;
  }
}
