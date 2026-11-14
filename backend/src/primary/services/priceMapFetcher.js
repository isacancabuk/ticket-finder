import axios from "axios";

// Map to store eventId -> price map
const priceCache = new Map();

/**
 * __NEXT_DATA__ içinden ticket type listesini bulur.
 * Ticketmaster farklı event/domain'lerde farklı state yapıları kullanıyor; 3 olası yol denenir:
 *   1. initialState.event.offerTypes (eski yapı)
 *   2. initialReduxState.ticketSelection.ticketTypes (doğrudan erişim)
 *   3. initialReduxState.api.queries["ticketSelection(...)"].data.ticketTypes (RTK Query cache; DE, ES, NL vb.)
 */
function extractTicketTypes(nextData) {
  let offerTypes =
    nextData?.props?.pageProps?.initialState?.event?.offerTypes ||
    nextData?.props?.pageProps?.initialReduxState?.ticketSelection?.ticketTypes;

  if (!offerTypes || !Array.isArray(offerTypes)) {
    const data = findTicketSelectionQuery(nextData);
    if (data) offerTypes = data.ticketTypes;
  }
  return offerTypes;
}

/** RTK Query cache'indeki "ticketSelection({...})" kaydının data'sı (priceLevels, ticketTypes, eventTicketLimit…) */
function findTicketSelectionQuery(nextData) {
  const queries = nextData?.props?.pageProps?.initialReduxState?.api?.queries;
  if (!queries) return null;
  const tsKey = Object.keys(queries).find((k) => k.startsWith("ticketSelection("));
  return tsKey ? queries[tsKey]?.data || null : null;
}

/** ticketTypes → { priceType: { priceLevel: fee'li bilet fiyatı (cent) } } */
function buildPriceMap(offerTypes) {
  const priceMap = {};

  for (const offer of offerTypes) {
    const priceType = offer.id;
    if (!priceMap[priceType]) {
      priceMap[priceType] = {};
    }

    if (Array.isArray(offer.prices)) {
      for (const price of offer.prices) {
        const priceLevel = price.id;
        const faceValue = parseFloat(price.faceValue || 0);
        const serviceFee = parseFloat(price.serviceFeeChargesValue || 0);

        // Calculate total price in cents
        const totalCents = Math.round((faceValue + serviceFee) * 100);

        priceMap[priceType][priceLevel] = totalCents;
      }
    }
  }
  return priceMap;
}

/**
 * Fetches the event page HTML, extracts __NEXT_DATA__, and parses the price map plus the
 * ticket selection sale state.
 *
 * salesClosed: sayfa okunabildi ve TM satış bloğu açıkça `hasEnabledTicketTypes: false` diyor
 * (satışa açık bilet tipi yok; ör. ön satış başlamadı / stok satışa kapalı). Sayfa okunamazsa
 * (Queue-it, blok, timeout) false döner — satış durumu bilinmiyor demektir.
 * Fiyat haritası bulunduğunda önbelleğe alınır; bulunamazsa her çağrıda sayfa yeniden çekilir,
 * böylece satış açıldığı an fark edilir.
 *
 * @returns {Promise<{priceMap: object|null, salesClosed: boolean}>}
 */
export async function getPriceContext(eventId, domain, cookie) {
  if (priceCache.has(eventId)) {
    return { priceMap: priceCache.get(eventId), salesClosed: false };
  }

  const url = `https://www.ticketmaster.${domain}/event/${eventId}`;

  try {
    const res = await axios.get(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        Cookie: cookie || "",
      },
      timeout: 10000,
    });

    const html = res.data;
    const nextDataMatch = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s);

    if (!nextDataMatch || !nextDataMatch[1]) {
      console.warn(`[priceMapFetcher] Could not find __NEXT_DATA__ for event ${eventId}`);
      return { priceMap: null, salesClosed: false };
    }

    const nextData = JSON.parse(nextDataMatch[1]);
    const salesClosed = findTicketSelectionQuery(nextData)?.hasEnabledTicketTypes === false;
    const offerTypes = extractTicketTypes(nextData);

    if (!offerTypes || !Array.isArray(offerTypes)) {
      console.warn(
        salesClosed
          ? `[priceMapFetcher] 🚫 Satış kapalı (hasEnabledTicketTypes=false) — event ${eventId}`
          : `[priceMapFetcher] ⚠️ offerTypes/ticketTypes bulunamadı — event ${eventId}`,
      );
      return { priceMap: null, salesClosed };
    }

    const priceMap = buildPriceMap(offerTypes);

    // Boş harita (satış kapalı / henüz bilet tipi yok) önbelleğe alınmaz: alınırsa satış
    // açıldığında fiyatlar process yeniden başlayana kadar görünmez ve salesClosed kaybolur.
    if (salesClosed || Object.keys(priceMap).length === 0) {
      console.warn(
        `[priceMapFetcher] ${salesClosed ? "🚫 Satış kapalı (hasEnabledTicketTypes=false)" : "⚠️ Fiyat haritası boş"} — event ${eventId}`,
      );
      return { priceMap: null, salesClosed };
    }

    priceCache.set(eventId, priceMap);
    console.log(`[priceMapFetcher] Cached price map for event ${eventId}`);
    return { priceMap, salesClosed };

  } catch (err) {
    console.warn(`[priceMapFetcher] Failed to fetch or parse HTML for event ${eventId}: ${err.message}`);
    return { priceMap: null, salesClosed: false };
  }
}

/**
 * Returns a dictionary mapping priceType -> priceLevel -> priceInCents (or null).
 */
export async function getPriceMap(eventId, domain, cookie) {
  return (await getPriceContext(eventId, domain, cookie)).priceMap;
}

/**
 * Listing pricing için (backend-scheduler.md §14): etkinlik sayfasını HER çağrıda yeniden çeker
 * (önbellek yok; dinamik fiyatlı ticket type'lar güncel kalsın). getPriceMap'in önbelleğine dokunmaz.
 *
 * @returns {Promise<{priceMap: object, ticketTypes: Array, priceLevels: Array, ticketLimit: number|null} | null>}
 */
export async function getEventPriceData(eventId, domain, cookie) {
  const url = `https://www.ticketmaster.${domain}/event/${eventId}`;
  try {
    const res = await axios.get(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        Cookie: cookie || "",
      },
      timeout: 10000,
    });

    const nextDataMatch = res.data.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s);
    if (!nextDataMatch || !nextDataMatch[1]) return null;

    const nextData = JSON.parse(nextDataMatch[1]);
    const ticketTypes = extractTicketTypes(nextData);
    if (!Array.isArray(ticketTypes)) return null;

    const selection = findTicketSelectionQuery(nextData) || {};
    return {
      priceMap: buildPriceMap(ticketTypes),
      ticketTypes,
      priceLevels: Array.isArray(selection.priceLevels) ? selection.priceLevels : [],
      ticketLimit: selection.eventTicketLimit ?? null,
    };
  } catch (err) {
    console.warn(`[priceMapFetcher] getEventPriceData failed for event ${eventId}: ${err.message}`);
    return null;
  }
}
