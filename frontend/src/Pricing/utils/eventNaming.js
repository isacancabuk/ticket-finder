/* ======================================================================
 * Adım 2 — arama sonucundan master etkinlik verisi türetme
 * Spec: docs/listing-pricing/header-inputs.md §2.2.A ve §2.2.B
 * ====================================================================== */

/** Karşılaştırma için: küçük harf + aksan temizliği ("Düsseldorf" ≈ "dusseldorf") */
function fold(str) {
  return (str || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLocaleLowerCase("en");
}

/** Tamamı büyük harf gelen şehirleri düzeltir: "NANTERRE" → "Nanterre", "LOS ANGELES" → "Los Angeles" */
export function normalizeCity(city) {
  const c = (city || "").trim();
  if (!c || c !== c.toLocaleUpperCase("en") || c === c.toLocaleLowerCase("en")) return c;
  return c.toLocaleLowerCase("en").replace(/(^|[\s\-'])(\p{L})/gu, (_, sep, ch) => sep + ch.toLocaleUpperCase("en"));
}

/**
 * Konser tam adı: şehir etkinlik adında geçmiyorsa sona eklenir.
 * "Muse" + "Düsseldorf" → "Muse Düsseldorf"; "Coldplay London" + "London" → "Coldplay London"
 */
export function buildConcertFullName(eventName, city) {
  const name = (eventName || "").trim();
  const loc = (city || "").trim();
  if (!loc || fold(name).includes(fold(loc))) return name;
  return `${name} ${loc}`;
}

/**
 * Futbol sezonu — 15 Temmuz eşik kuralı.
 * "2026-10-10" → "2026-2027", "2027-03-06" → "2026-2027"
 */
export function getFootballSeason(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr || "");
  if (!m) return "";
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const isAfterCutoff = month > 7 || (month === 7 && day >= 15);
  const startYear = isAfterCutoff ? year : year - 1;
  return `${startYear}-${startYear + 1}`;
}

/**
 * StubHub IE maç adından temiz karşılaşma adı ve lig çıkarımı.
 *  - "Viking FK vs FC Bayern Munich - Champions League 2026-2027" → isim + "Champions League"
 *  - "FC Augsburg vs FC Bayern Munich" (+ grouping "Bundesliga") → isim + "Bundesliga"
 */
export function parseFootballEvent({ name, league, eventDate }) {
  const rawName = (name || "").trim();
  let eventName = rawName;
  let eventFootballLeague = "";

  if (rawName.includes(" - ")) {
    const parts = rawName.split(" - ");
    eventName = parts[0].trim();
    eventFootballLeague = parts
      .slice(1)
      .join(" - ")
      .replace(/\b\d{4}[-/](\d{4}|\d{2})\b/, "")
      .trim();
  } else if (league) {
    eventFootballLeague = league.trim();
  }

  const eventFootballSeason = getFootballSeason(eventDate);
  const eventFullName = [
    eventName,
    [eventFootballLeague, eventFootballSeason].filter(Boolean).join(" "),
  ]
    .filter(Boolean)
    .join(" - ");

  return { eventName, eventFootballLeague, eventFootballSeason, eventFullName };
}

/**
 * Kaynak sitenin link / id alanları (source-site.md §5): kaynak hangi siteyse onun alanları dolar.
 * Ticketmaster'da FR seansı aramadan gelirse alınır; TixStock'ta stadyum haritası (Adım 4 manifesti).
 */
function sourceFields(source, ev) {
  const url = ev.eventUrl || null;
  const id = ev.id != null ? String(ev.id) : null;
  switch (source) {
    case "ticketmaster":
      return { primaryEventUrl: url, primarySeanceId: ev.seanceId || null };
    case "viagogo":
      return { viagogoEventUrl: url, viagogoEventId: id };
    case "stubhub":
      return { stubhubEventUrl: url, stubhubEventId: id };
    case "gigsberg":
      return { gigsbergEventUrl: url, gigsbergEventId: /show-(\d+)/i.exec(url || "")?.[1] || id };
    case "vivid":
      return { vividEventUrl: url };
    case "ticombo":
      return { ticomboEventUrl: url ? url.split("?")[0] : null };
    case "tixstock":
      return { tixstockEventUrl: url, tixstockEventId: /\/events\/([0-9a-z]{10,})/i.exec(url || "")?.[1] || id, tixstockMapUrl: ev.mapUrl || null };
    default:
      return {};
  }
}

/** Arama sonucunu (normalize edilmiş backend event) wizard master etkinliğine çevirir */
export function buildMasterEvent(eventType, ev, source = eventType === "FOOTBALL" ? "stubhub" : "viagogo") {
  const city = normalizeCity(ev.city);
  const base = {
    eventDate: ev.eventDate || "",
    eventLocation: city,
    eventCountry: ev.countryCode || "",
    // Onay kartında gösterim için (DB'ye yazılmaz)
    display: {
      venue: ev.venue || "",
      time: ev.time || "",
      countryFlag: ev.countryFlag || "",
      country: ev.country || "",
      sourceId: ev.id != null ? String(ev.id) : null,
    },
  };

  if (eventType === "FOOTBALL") {
    const parsed = parseFootballEvent({ name: ev.name, league: ev.league, eventDate: ev.eventDate });
    return { ...base, ...parsed, ...sourceFields(source, ev) };
  }

  // Konser ve "Diğer": ad olduğu gibi (+ şehir); futbol ad ayrıştırması yok
  return {
    ...base,
    eventName: ev.name || "",
    eventFullName: buildConcertFullName(ev.name, city),
    eventFootballLeague: null,
    eventFootballSeason: null,
    ...sourceFields(source, ev),
  };
}
