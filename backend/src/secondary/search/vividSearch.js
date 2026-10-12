import { VIVID_BASE } from "../shared/vividCookieStore.js";
import { vividBrowserGet } from "../shared/vividBrowserFetch.js";

/** Convert ISO 3166-1 alpha-2 country code to flag emoji */
function countryCodeToFlag(cc) {
  if (!cc || cc.length !== 2) return "🏳️";
  return String.fromCodePoint
    ? String.fromCodePoint(
        ...cc
          .toUpperCase()
          .split("")
          .map((c) => c.charCodeAt(0) + 127397)
      )
    : "🏳️";
}

/* ======================================================================
 * Step 1 — Search performer
 *
 * search-suggestions da artık Akamai arkasında: önbellekte olmayan sorgularda
 * Node isteklerine sahte 404 dönüyor (ve dönen bot çerezleri oturumu bozuyor).
 * İstek /productions gibi gerçek Chrome'un içinden atılıyor.
 * ====================================================================== */
async function vividSuggestSearch(query) {
  const url = `${VIVID_BASE}/hermes/api/v1/search-suggestions?query=${encodeURIComponent(
    query
  )}&includeIpAddress=false&radius=8045000`;

  const res = await vividBrowserGet(url);

  if (res.status !== 200 || !res.contentType.includes("json")) {
    console.warn(`[vivid] Search returned ${res.status}: ${res.body.slice(0, 150)}`);
    throw new Error(`Vivid search returned ${res.status}`);
  }

  const data = JSON.parse(res.body);
  // İlk öneri her zaman doğru sanatçı değil ("coldplay" → "Candlelight - Coldplay ...");
  // adı birebir uyan sanatçıyı, yoksa adı sorgu ile başlayanı, yoksa ilk öneriyi seç
  const fold = (t) => (t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  const q = fold(query);
  const performers = data.performers || [];
  const performer =
    performers.find((p) => fold(p.name) === q) ||
    performers.find((p) => fold(p.name).startsWith(q)) ||
    performers[0];

  if (!performer) {
    return null;
  }

  return {
    performerId: performer.id,
    performerName: performer.name,
    performerPath: performer.webPath || performer.organicUrl || "",
    // Öneri yanıtı /productions ile aynı formatta en fazla 15 etkinlik içerir (yedek kaynak)
    suggestedProductions: (data.productions || []).filter((p) =>
      (p.performers || []).some((pf) => pf.id === performer.id)
    ),
  };
}

/* ======================================================================
 * Step 2 — Productions (Events) API
 *
 * /productions Akamai Bot Manager arkasında: Node'dan atılan istekler (başlıklar
 * birebir kopyalansa bile) sahte 404 ("Error from child") alıyor. İstek
 * vividBrowserFetch ile gerçek Chrome'un içinden atılıyor.
 * ====================================================================== */
async function vividEvents(performerId, dateFrom = null, dateTo = null) {
  let url = `${VIVID_BASE}/hermes/api/v1/productions?page=1&pageSize=100&performerId=${performerId}&currency=EUR&countryCode=TR`;

  if (dateFrom && dateTo) {
    const startDate = dateFrom.slice(0, 10);
    const endDate = dateTo.slice(0, 10);
    url += `&startDate=${startDate}&endDate=${endDate}`;
  }

  const res = await vividBrowserGet(url);

  if (res.status !== 200 || !res.contentType.includes("json")) {
    console.warn(`[vivid] Events returned ${res.status}: ${res.body.slice(0, 150)}`);
    throw new Error(`Vivid events returned ${res.status}`);
  }

  const data = JSON.parse(res.body);
  return data.items || [];
}

/* ======================================================================
 * Normalize a Vivid event item to the common frontend format
 * ====================================================================== */
function normalizeEvent(item) {
  let month = "";
  let day = "";
  let dayOfWeek = "";
  let time = "TBA";

  if (item.localDate) {
    try {
      const datePart = item.localDate.slice(0, 19);
      const d = new Date(datePart);
      if (!isNaN(d.getTime())) {
        month = d.toLocaleString("en", { month: "short" }).toUpperCase();
        day = String(d.getDate());
        dayOfWeek = d.toLocaleString("en", { weekday: "short" });
        time = datePart.slice(11, 16);
      }
    } catch {
      // Use fallback
    }
  }

  const venue = item.venue || {};
  const cc = venue.countryCode || "";

  let ticketMessage = null;
  const eurMinPrice = item.localPrices?.minPrice || item.localPrices?.minAipPrice;
  if (eurMinPrice != null) {
    ticketMessage = `From €${Math.round(eurMinPrice)}`;
  } else if (item.minPrice != null) {
    ticketMessage = `From $${item.minPrice}`;
  } else if (item.listingCount) {
    ticketMessage = `${item.listingCount} listings`;
  }

  const webPath = item.webPath || item.organicUrl || "";
  const eventUrl = webPath ? `${VIVID_BASE}${webPath}` : null;

  return {
    id: item.id,
    name: item.name || "",
    month,
    day,
    dayOfWeek,
    time,
    countryFlag: countryCodeToFlag(cc),
    countryCode: cc,
    city: venue.city || "",
    country: venue.state ? `${venue.city}, ${venue.state}` : (venue.countryCode || ""),
    venue: venue.name || "",
    ticketPercentage: null,
    ticketMessage,
    eventUrl,
    isTbd: Boolean(item.dateTbd || item.timeTbd),
    countdown: null,
    eventDate: item.localDate ? item.localDate.slice(0, 10) : "",
  };
}

/* ======================================================================
 * Public API — fetchVividEvents(query, page, options)
 * ====================================================================== */
const PAGE_SIZE = 30;

export async function fetchVividEvents(query, page = 1, options = {}) {
  const { dateFrom = null, dateTo = null } = options;

  const performerInfo = await vividSuggestSearch(query);
  if (!performerInfo) {
    return {
      events: [],
      total: 0,
      pageSize: PAGE_SIZE,
      currentPage: page,
      totalPages: 0,
      title: null,
    };
  }

  let items;
  try {
    items = await vividEvents(performerInfo.performerId, dateFrom, dateTo);
  } catch (err) {
    // Tarayıcı açılamazsa veya istek başarısız olursa öneri yanıtındaki etkinliklere düş
    // (sanatçı başına en fazla 15 etkinlik)
    if (!performerInfo.suggestedProductions.length) throw err;
    console.warn(`[vivid] ${err.message} — falling back to ${performerInfo.suggestedProductions.length} suggested productions`);
    const from = dateFrom ? dateFrom.slice(0, 10) : null;
    const to = dateTo ? dateTo.slice(0, 10) : null;
    items = performerInfo.suggestedProductions.filter((p) => {
      const d = (p.localDate || "").slice(0, 10);
      return (!from || d >= from) && (!to || d <= to);
    });
  }

  const totalCount = items.length;
  const totalPages = Math.ceil(totalCount / PAGE_SIZE);

  const startIdx = (page - 1) * PAGE_SIZE;
  const pageRows = items.slice(startIdx, startIdx + PAGE_SIZE);

  const events = pageRows.map(normalizeEvent);

  return {
    events,
    total: totalCount,
    pageSize: PAGE_SIZE,
    currentPage: page,
    totalPages,
    title: performerInfo.performerName,
  };
}
