import {
  getViagogoHeaders,
  updateViagogoCookiesFromResponse,
} from "../shared/viagogoCookieStore.js";

/* ======================================================================
 * Constants & Helpers
 * ====================================================================== */
const STUBHUB_SEARCH_BASE = "https://www.stubhub.com/secure/search";

/** Convert ISO 3166-1 alpha-2 country code to flag emoji */
function countryCodeToFlag(cc) {
  if (!cc || cc.length !== 2) return "🏳️";
  return String.fromCodePoint(
    ...cc
      .toUpperCase()
      .split("")
      .map((c) => c.charCodeAt(0) + 127397)
  );
}

/** Parse "Only 3% of tickets left" -> 3 */
function parseTicketPercentage(msg) {
  if (!msg) return null;
  const m = msg.match(/(\d+)%/);
  return m ? parseInt(m[1], 10) : null;
}

/** Parse Viagogo formatted date string (e.g. "18 Aug", "07 dec.", "6 Dec") into ISO date "YYYY-MM-DD" */
function parseViagogoDate(formattedDate) {
  if (!formattedDate) return null;

  const monthMap = {
    jan: 0, feb: 1, mar: 2, mrt: 2, apr: 3, may: 4, mei: 4, jun: 5,
    jul: 6, aug: 7, sep: 8, oct: 9, okt: 9, nov: 10, dec: 11
  };

  const parts = formattedDate.replace(/\./g, "").trim().split(/\s+/);
  if (parts.length < 2) return null;

  let day, monthStr;
  if (!isNaN(parts[0])) {
    day = parseInt(parts[0], 10);
    monthStr = parts[1].toLowerCase().slice(0, 3);
  } else {
    monthStr = parts[0].toLowerCase().slice(0, 3);
    day = parseInt(parts[1], 10);
  }

  const month = monthMap[monthStr];
  if (month == null || isNaN(day)) return null;

  const now = new Date();
  let year = now.getFullYear();

  // If month is earlier than current month, assume next year
  if (month < now.getMonth()) {
    year += 1;
  }

  const mm = String(month + 1).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${year}-${mm}-${dd}`;
}

/* ======================================================================
 * Fetch Search Events via Direct HTML Search Page (GET)
 * ====================================================================== */
async function viagogoSearchGet(query) {
  const searchUrl = `${STUBHUB_SEARCH_BASE}?q=${encodeURIComponent(query)}`;
  const headers = getViagogoHeaders({
    Accept:
      "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
  });

  const res = await fetch(searchUrl, { headers });
  updateViagogoCookiesFromResponse(res);

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    console.error(`[stubhub-search] Search GET returned ${res.status}:`, text.slice(0, 300));
    throw new Error(`StubHub search returned ${res.status}`);
  }

  const html = await res.text();
  const scriptMatch = html.match(
    /<script\s+id=["']index-data["'][^>]*>([\s\S]*?)<\/script>/i
  );

  if (!scriptMatch || !scriptMatch[1]) {
    console.warn("[stubhub-search] Could not find index-data script in search page HTML.");
    return { items: [], session: null, remaining: 0 };
  }

  try {
    const data = JSON.parse(scriptMatch[1]);

    // Sonraki sayfalar için oturum bilgisi (POST GetSearchEvents bunları ister)
    const csrf = html.match(/name=["']x-csrf-token["']\s+value=["']([^"']+)["']/i)?.[1] || null;
    const session = csrf && data.searchGuid && data.auth
      ? { csrf, searchGuid: data.searchGuid, auth: data.auth }
      : null;

    // 1. Check primary eventGrids ("0")
    const grid = data.eventGrids?.["0"];
    if (grid?.items?.length > 0) {
      // İlk sayfanın "remaining" alanı hep 0 gelir; kalan sayıyı toplamdan hesapla
      const remaining = Math.max(0, (grid.totalCount ?? 0) - grid.items.length);
      return { items: grid.items, session, remaining };
    }

    // 2. Fallback to performerGridSurface items
    const pg = data.performerGridSurface || {};
    const primaryItems = pg.primaryCountryGrid?.items || [];
    const restItems = pg.restGrid?.items || [];
    return { items: [...primaryItems, ...restItems], session, remaining: 0 };
  } catch (err) {
    console.error("[stubhub-search] Failed to parse index-data JSON:", err.message);
    return { items: [], session: null, remaining: 0 };
  }
}

/** "YYYY-MM-DD" ± gün (null korunur) */
function shiftDay(dateStr, days) {
  if (!dateStr) return null;
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Küçük harf + aksan temizliği (Beyoncé → beyonce) */
function foldText(text) {
  return (text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/* ======================================================================
 * Paged search — POST /secure/search?method=GetSearchEvents
 *   Arama sayfası yalnızca ilk 20 sonucu (alaka sırasıyla) içerir; sitenin
 *   "See more" butonu sonraki sayfaları bu uçtan çeker. from/to (YYYY-MM-DD)
 *   verilirse StubHub tarih aralığını sunucu tarafında filtreler.
 * ====================================================================== */
async function viagogoSearchPage(query, session, pageIndex, from, to) {
  const params = new URLSearchParams({
    gridFilterType: "0",
    sortBy: "3",
    dates: "0,null,null",
    genreId: "0",
    eventBooleanFilters: JSON.stringify({ 0: 0, 1: 0, 2: 0, 4: 0, 5: 0 }),
    pageIndex: String(pageIndex),
    method: "GetSearchEvents",
    searchKeyWord: query,
    searchGuid: session.searchGuid,
    auth: session.auth,
    from: from || "null",
    to: to || "null",
    eventCountryType: "0",
  });

  const headers = getViagogoHeaders({
    Accept: "application/json",
    "content-type": "application/json",
    "x-csrf-token": session.csrf,
  });
  const res = await fetch(`${STUBHUB_SEARCH_BASE}?${params}`, { method: "POST", headers });
  updateViagogoCookiesFromResponse(res);

  if (!res.ok) throw new Error(`StubHub paged search returned ${res.status}`);
  const data = await res.json();
  if (data.auth) session.auth = data.auth; // her yanıt bir sonraki sayfa için yeni auth döner
  return { items: data.items || [], remaining: data.remaining ?? 0 };
}

/** Tarih aralığında en fazla 5 sayfa (100 etkinlik), aralıksız aramada ilk 3 sayfa (60) çekilir */
const MAX_PAGES_WITH_DATES = 5;
const MAX_PAGES_NO_DATES = 3;

async function collectSearchItems(query, from, to) {
  const first = await viagogoSearchGet(query);
  if (!first.session) return { items: first.items, serverFiltered: false };

  const hasDates = Boolean(from || to);
  const maxPages = hasDates ? MAX_PAGES_WITH_DATES : MAX_PAGES_NO_DATES;
  // Tarih aralığı varsa ilk HTML sayfası filtresizdir; aralıklı sonuçları 0. sayfadan baştan çek
  const items = hasDates ? [] : [...first.items];
  let remaining = hasDates ? 1 : first.remaining;
  let pageIndex = hasDates ? 0 : 1;

  try {
    while (remaining > 0 && pageIndex < maxPages) {
      const page = await viagogoSearchPage(query, first.session, pageIndex, from, to);
      items.push(...page.items);
      remaining = page.items.length ? page.remaining : 0;
      pageIndex++;
    }
    return { items, serverFiltered: hasDates };
  } catch (err) {
    console.warn(`[stubhub-search] ${err.message} — falling back to first page (${first.items.length} items)`);
    // Çekilebilen sayfalarla devam et; hiçbiri gelmediyse ilk HTML sayfası (filtre aşağıda uygulanır)
    return { items: items.length ? items : first.items, serverFiltered: false };
  }
}

function getEventTimestamp(item) {
  // 1. Check exact timestamp if provided by Viagogo common metadata
  const ts = item.eventMetadata?.common?.eventStartDateTime;
  if (typeof ts === "number" && ts > 0) return ts;
  if (typeof ts === "string" && !isNaN(Number(ts))) return Number(ts);

  // 2. Parse formatted date strings
  const isoDate = parseViagogoDate(
    item.formattedDate || item.formattedDateWithoutYear || item.formattedDateWithDayOfWeek
  );
  if (isoDate) {
    const time =
      item.formattedTime && item.formattedTime.includes(":")
        ? item.formattedTime
        : "00:00";
    const d = new Date(`${isoDate}T${time}:00Z`);
    if (!isNaN(d.getTime())) return d.getTime();
  }

  return Infinity;
}

/* ======================================================================
 * Normalize a Viagogo event item to the common frontend format
 * ====================================================================== */
function normalizeEvent(item) {
  const [day = "", month = ""] = (item.formattedDate || "").split(" ");

  const merchMsg =
    item.highPriorityMerchandisingMessage?.message?.message || null;
  const ticketPercentage = parseTicketPercentage(merchMsg);

  const locParts = (item.formattedVenueLocation || "").split(", ");
  const city = locParts[0] || item.venueCity || "";
  const country = locParts.slice(1).join(", ") || item.countryName || "";
  // 1. Try exact timestamp with venue timezone offset first
  let parsedDate = null;
  const rawTs = item.eventMetadata?.common?.eventStartDateTime;
  const numTs = typeof rawTs === "number" ? rawTs : Number(rawTs);
  if (numTs && numTs > 0) {
    const offsetMs = Number(item.eventMetadata?.common?.venueTimeZoneOffset || 0);
    const localDate = new Date(numTs + offsetMs);
    if (!isNaN(localDate.getTime())) {
      const yyyy = localDate.getUTCFullYear();
      const mm = String(localDate.getUTCMonth() + 1).padStart(2, "0");
      const dd = String(localDate.getUTCDate()).padStart(2, "0");
      parsedDate = `${yyyy}-${mm}-${dd}`;
    }
  }

  // 2. Fallback to parsing formatted date string
  if (!parsedDate) {
    parsedDate = parseViagogoDate(item.formattedDate || item.formattedDateWithoutYear);
  }

  // Use full clean StubHub SEO URL if available, stripping tracking query params
  let cleanUrl = null;
  if (item.url) {
    try {
      const u = new URL(item.url, "https://www.stubhub.com");
      cleanUrl = `${u.origin}${u.pathname}`;
    } catch {
      cleanUrl = item.url;
    }
  } else if (item.eventId) {
    cleanUrl = `https://www.stubhub.com/event/${item.eventId}`;
  }

  return {
    id: item.eventId,
    name: item.name,
    month,
    day,
    dayOfWeek: item.dayOfWeek || "",
    time: item.formattedTime || "TBA",
    countryFlag: countryCodeToFlag(item.countryCode),
    countryCode: item.countryCode || "",
    city,
    country,
    venue: item.venueName || "",
    ticketPercentage,
    ticketMessage: merchMsg,
    eventUrl: cleanUrl,
    isTbd: item.isTbd || false,
    countdown: item.eventCountdownMessage || null,
    eventDate: parsedDate || "",
  };
}

/* ======================================================================
 * Public API — fetchViagogoEvents(query, page, options)
 * ====================================================================== */
const PAGE_SIZE = 30;

export async function fetchViagogoEvents(query, page = 1, options = {}) {
  const { dateFrom = null, dateTo = null } = options;

  const fromStr = dateFrom ? dateFrom.slice(0, 10) : null;
  const toStr = dateTo ? dateTo.slice(0, 10) : null;

  // StubHub'ın "to" filtresi bitiş gününü dışarıda bırakıyor ve saat dilimine göre kayabiliyor:
  // sunucuya ±1 gün geniş aralık gönderilir, kesin aralık aşağıda mekân tarihine göre uygulanır
  const { items } = await collectSearchItems(query, shiftDay(fromStr, -1), shiftDay(toStr, 1));

  // Sayfalar arasında tekrar eden etkinlikleri ayıkla
  const seen = new Set();
  let rawItems = items.filter((item) => {
    const key = item.eventId ?? `${item.name}|${item.formattedDate}|${item.venueName}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // StubHub tek kelime eşleşmesini de sonuç sayar ("harry styles" → Harry Potter etkinlikleri).
  // Aranan kelimelerin hepsi adda geçenleri tut; hiçbiri tutmazsa (yazım farkı) hepsini göster.
  const tokens = foldText(query).split(/[^a-z0-9]+/).filter((t) => t.length > 1);
  const nameMatches = rawItems.filter((item) => {
    const words = new Set(foldText(item.name).split(/[^a-z0-9]+/));
    return tokens.every((t) => words.has(t));
  });
  // Adı birebir aranan isim olanlar varsa (sanatçı konserleri) tribute / benzer adlı etkinlikleri ele
  const wanted = tokens.join(" ");
  const exactMatches = nameMatches.filter((item) => foldText(item.name).split(/[^a-z0-9]+/).filter(Boolean).join(" ") === wanted);
  if (exactMatches.length) rawItems = exactMatches;
  else if (nameMatches.length) rawItems = nameMatches;

  // Sort chronologically by date & time
  rawItems.sort((a, b) => getEventTimestamp(a) - getEventTimestamp(b));

  // Tarih aralığı (sunucu filtreleyemediyse de güvence): mekân saatine göre gün
  let allEvents = rawItems.map(normalizeEvent);
  if (fromStr || toStr) {
    allEvents = allEvents.filter(
      (e) => !e.eventDate || ((!fromStr || e.eventDate >= fromStr) && (!toStr || e.eventDate <= toStr))
    );
  }

  const totalCount = allEvents.length;
  const totalPages = Math.ceil(totalCount / PAGE_SIZE) || 1;

  const startIdx = (page - 1) * PAGE_SIZE;
  const events = allEvents.slice(startIdx, startIdx + PAGE_SIZE);

  const title = events[0]?.name || query;

  return {
    events,
    total: totalCount,
    pageSize: PAGE_SIZE,
    currentPage: page,
    totalPages,
    title,
  };
}
