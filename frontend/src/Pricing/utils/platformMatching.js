import { apiFetch } from "../../api";
import TicketmasterLogo from "../../assets/TicketMaster.png";
import ViagogoLogo from "../../assets/ViaGogo.png";
import StubHubLogo from "../../assets/StubHub.png";
import GigsbergLogo from "../../assets/Gigsberg.jpg";
import VividLogo from "../../assets/Vivid.png";
import TicomboLogo from "../../assets/Ticombo.png";
import TixStockLogo from "../../assets/TixStock.png";

/* ======================================================================
 * Adım 3 — Platform eşleştirme (spec: header-inputs.md §2.3)
 *   Kaynak etkinliğin diğer pazaryerlerindeki karşılığını bulur, puanlar
 *   ve her platform için tek bir geçerli URL (+ gerekirse ID) üretir.
 * ====================================================================== */

export const PLATFORM_META = {
  ticketmaster: {
    label: "Ticketmaster",
    kind: "Primary",
    logo: TicketmasterLogo,
    urlField: "primaryEventUrl",
    urlRe: /ticketmaster\.[a-z.]+\/.+/i,
    placeholder: "https://www.ticketmaster.co.uk/.../event/...",
  },
  viagogo: {
    label: "Viagogo",
    kind: "Secondary",
    logo: ViagogoLogo,
    urlField: "viagogoEventUrl",
    idField: "viagogoEventId",
    urlRe: /(stubhub\.com|viagogo\.[a-z.]+)\/.*(\/event\/\d+|E-\d+)/i,
    idRe: /\/event\/(\d+)|E-(\d+)/i,
    placeholder: "https://www.stubhub.com/.../event/...",
  },
  stubhub: {
    label: "StubHub",
    kind: "Secondary",
    logo: StubHubLogo,
    urlField: "stubhubEventUrl",
    idField: "stubhubEventId",
    urlRe: /stubhub\.ie\/.*\/event\/\d+/i,
    idRe: /\/event\/(\d+)/i,
    placeholder: "https://www.stubhub.ie/.../event/...",
  },
  gigsberg: {
    label: "Gigsberg",
    kind: "Secondary",
    logo: GigsbergLogo,
    urlField: "gigsbergEventUrl",
    idField: "gigsbergEventId",
    urlRe: /gigsberg\.com\/.*show-\d+/i,
    idRe: /show-(\d+)/i,
    placeholder: "https://www.gigsberg.com/.../show-...",
  },
  vivid: {
    label: "Vivid Seats",
    kind: "Secondary",
    logo: VividLogo,
    urlField: "vividEventUrl",
    urlRe: /vividseats\.com\/.*(\/production\/\d+|[?&]id=\d+)/i,
    placeholder: "https://www.vividseats.com/.../production/...",
  },
  ticombo: {
    label: "Ticombo",
    kind: "Secondary",
    logo: TicomboLogo,
    urlField: "ticomboEventUrl",
    // Event id: eski etkinliklerde UUID, yenilerde 10 karakterlik kısa ID (ör. LK3rccaDTB)
    urlRe: /ticombo\.com\/.*\/([a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}|[a-z0-9]{10})\/?([?#]|$)/i,
    placeholder: "https://www.ticombo.com/.../<event-id>",
  },
  tixstock: {
    label: "TixStock",
    kind: "Secondary",
    logo: TixStockLogo,
    urlField: "tixstockEventUrl",
    idField: "tixstockEventId",
    urlRe: /(tixstock\.com|tx-trade\.com)\/events\/[0-9a-z]{10,}/i,
    idRe: /\/events\/([0-9a-z]{10,})/i,
    placeholder: "https://tx-trade.com/events/...",
  },
};

/** Tüm platformlar, doğrulama sırasıyla (§2.4.2-B) */
export const ALL_PLATFORMS = ["ticketmaster", "viagogo", "stubhub", "gigsberg", "vivid", "ticombo", "tixstock"];

/** Etkinlik tipine göre varsayılan kaynak (source-site.md §5): konser → Viagogo, futbol → StubHub; "Diğer"de seçilir */
export const DEFAULT_SOURCE = { CONCERT: "viagogo", FOOTBALL: "stubhub" };

/** Wizard'daki kaynak site */
export function sourceOf(state) {
  return state.sourceSite || DEFAULT_SOURCE[state.eventType] || null;
}

/** Kaynak dışındaki platformlar (doğrulama sırasıyla). Futbolda Ticketmaster KESİNLİKLE yok. */
export function platformOrder(state) {
  const source = sourceOf(state);
  return ALL_PLATFORMS.filter((p) => p !== source && !(state.eventType === "FOOTBALL" && p === "ticketmaster"));
}

/** Ülke kodu → Ticketmaster arama domaini (servis bulamazsa co.uk/de'ye düşer) */
export const TM_DOMAIN_BY_COUNTRY = {
  GB: "co.uk", IE: "ie", DE: "de", AT: "at", NL: "nl", BE: "be", ES: "es", FR: "fr",
  CH: "ch", PL: "pl", SE: "se", DK: "dk", NO: "no", FI: "fi", IT: "it", MX: "com.mx",
};

/* ── Yardımcılar ───────────────────────────────────────────────────── */

function fold(str) {
  return (str || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ß/g, "ss")
    .toLocaleLowerCase("en")
    .trim();
}

// Sitelerin farklı yazdığı şehirler (yerel ad ↔ İngilizce ad)
const CITY_ALIASES = {
  munchen: "munich", koln: "cologne", wien: "vienna", milano: "milan", roma: "rome",
  napoli: "naples", torino: "turin", firenze: "florence", lisboa: "lisbon", praha: "prague",
  warszawa: "warsaw", bruxelles: "brussels", brussel: "brussels", "den haag": "the hague",
  geneve: "geneva", goteborg: "gothenburg", kobenhavn: "copenhagen", sevilla: "seville",
  nanterre: "paris", "saint-denis": "paris", "la defense": "paris", puteaux: "paris",
};

function canonicalCity(city) {
  const c = fold(city).split(",")[0].trim();
  return CITY_ALIASES[c] || c;
}

/** "Paris" ↔ "Paris La Defense" gibi önek farklarını da aynı şehir sayar */
function sameCity(a, b) {
  const ca = canonicalCity(a);
  const cb = canonicalCity(b);
  if (!ca || !cb) return false;
  return ca === cb || ca.startsWith(`${cb} `) || cb.startsWith(`${ca} `);
}

const NAME_STOPWORDS = new Set([
  "fc", "cf", "ac", "sc", "afc", "vs", "v", "the", "and", "tickets", "ticket", "live", "tour",
  "world", "concert", "de", "der", "la", "le", "el", "of", "in", "at",
]);

function nameTokens(name) {
  return new Set(
    fold(name)
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2 && !NAME_STOPWORDS.has(t) && !/^\d+$/.test(t))
  );
}

// Bilet dışı ek ürünler (VIP paket, otopark vb.) — asıl etkinliğin önüne geçmesin
const ADDON_RE = /\b(backstage|vip|package|packages|hospitality|parking|park(ing)? pass|lounge|upgrade|meet\s*&?\s*greet|soundcheck|experience|prestation)\b/i;

function dayDiff(a, b) {
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return Infinity;
  return Math.round(Math.abs(ta - tb) / 86400000);
}

function shiftDate(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Aday etkinliği master etkinliğe göre 0–100 arası puanlar.
 *   Tarih: aynı gün 50, ±1 gün 25 (saat dilimi farkları) — farklıysa 0 (aday elenir)
 *   Şehir: 25 | İsim: kelime örtüşmesi × 25 | Ek ürün (VIP/backstage/otopark): −30
 */
export function scoreCandidate(master, cand) {
  const diff = dayDiff(master.eventDate, cand.eventDate);
  if (diff > 1) return 0;

  const dateScore = diff === 0 ? 50 : 25;
  const cityMatch = sameCity(master.eventLocation, cand.city);

  const masterTokens = nameTokens(master.eventName);
  const candTokens = nameTokens(cand.name);
  let common = 0;
  masterTokens.forEach((t) => candTokens.has(t) && common++);
  const nameRatio = masterTokens.size ? common / masterTokens.size : 0;

  // İsim de şehir de tutmuyorsa sadece aynı gün olması yeterli değil
  if (!cityMatch && nameRatio < 0.5) return 0;

  const addonPenalty = ADDON_RE.test(cand.name || "") && !ADDON_RE.test(master.eventName || "") ? 30 : 0;

  return Math.max(1, Math.round(dateScore + (cityMatch ? 25 : 0) + nameRatio * 25 - addonPenalty));
}

/** Otomatik eşleşme kabul eşiği */
export const AUTO_MATCH_MIN_SCORE = 60;

/**
 * Otomatik seçilecek aday (yoksa null). Ticketmaster'da en yüksek puanı paylaşan birden fazla farklı link varsa
 * (ör. aynı FR konserinin birden fazla idmanif'i) seçim kullanıcıya bırakılır.
 */
export function pickAutoMatch(platform, candidates) {
  const [best, second] = candidates;
  if (!best || best.score < AUTO_MATCH_MIN_SCORE) return null;
  if (platform === "ticketmaster" && second && second.score === best.score && second.url !== best.url) return null;
  return best;
}

/** Arama sonucunda etkinlik linki yerine gelen bekleme odası / kuyruk adresleri */
const QUEUE_URL_RE = /(^https?:\/\/wait\.ticketmaster\.|queue-it\.net)/i;

/** TM IT'de aynı etkinliğin kanal sonekli linki (…/event/<id>/mastercard-preferred) → etkinlik linki */
function ticketmasterEventKey(url) {
  return /^(.*\/event\/[A-Za-z0-9]+)(\/|$)/.exec(url)?.[1] || url;
}

/** Ticketmaster adayları: kuyruk adresleri çıkarılır, aynı etkinliğin kanal linkleri tek adaya iner (kısa link) */
function cleanTicketmasterCandidates(candidates) {
  const byKey = new Map();
  for (const c of candidates) {
    if (QUEUE_URL_RE.test(c.url)) continue;
    const key = ticketmasterEventKey(c.url);
    const prev = byKey.get(key);
    if (!prev || c.url.length < prev.url.length) byKey.set(key, c);
  }
  return [...byKey.values()];
}

/** URL'yi platform için temizler (Ticombo'nun ?quantity=0 gibi ekleri) */
export function cleanPlatformUrl(platform, url) {
  if (!url) return "";
  const trimmed = url.trim();
  if (platform === "ticombo") return trimmed.split("?")[0];
  return trimmed;
}

export function isValidPlatformUrl(platform, url) {
  return Boolean(url) && PLATFORM_META[platform].urlRe.test(url);
}

export function extractPlatformId(platform, url) {
  const { idRe } = PLATFORM_META[platform];
  const m = idRe && url ? idRe.exec(url) : null;
  return m ? m.slice(1).find(Boolean) || null : null;
}

export function isFrenchTicketmaster(url) {
  return /ticketmaster\.fr\//i.test(url || "");
}

/* ── Arama ─────────────────────────────────────────────────────────── */

/**
 * Bir platformda master etkinliğin karşılığını arar.
 * Tarih penceresi ±1 gün (sitelerin saat dilimi farklarına tolerans).
 * Dönüş: puana göre sıralı aday listesi.
 */
export async function searchPlatform(platform, { query, master }) {
  const from = shiftDate(master.eventDate, -1);
  const to = shiftDate(master.eventDate, 1);

  let url;
  if (platform === "ticketmaster") {
    const domain = TM_DOMAIN_BY_COUNTRY[master.eventCountry] || "co.uk";
    url = `/queries/search-events?query=${encodeURIComponent(query)}&dateFrom=${from}&dateTo=${to}&domain=${domain}`;
  } else {
    url =
      `/secondary/search?query=${encodeURIComponent(query)}&site=${platform}&page=1` +
      `&dateFrom=${encodeURIComponent(`${from}T00:00:00.000Z`)}&dateTo=${encodeURIComponent(`${to}T23:59:59.999Z`)}`;
  }

  const res = await apiFetch(url);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `HTTP ${res.status}`);
  }
  const data = await res.json();

  const candidates = (data.events || [])
    .map((ev) => ({
      id: String(ev.id ?? ev.eventUrl),
      name: ev.name || "",
      eventDate: (ev.eventDate || "").slice(0, 10),
      time: ev.time || "",
      city: ev.city || "",
      venue: ev.venue || "",
      countryCode: ev.countryCode || "",
      countryFlag: ev.countryFlag || "",
      url: cleanPlatformUrl(platform, ev.eventUrl),
      seanceId: ev.seanceId || null,
      mapUrl: ev.mapUrl || null, // TixStock SVG stadyum haritası (Adım 4 manifesti için)
      score: scoreCandidate(master, { name: ev.name, eventDate: (ev.eventDate || "").slice(0, 10), city: ev.city }),
    }))
    .filter((c) => c.url && c.score > 0);
  return (platform === "ticketmaster" ? cleanTicketmasterCandidates(candidates) : candidates).sort((a, b) => b.score - a.score);
}

/** Platform state'inin başlangıç hali */
export function initialPlatformState() {
  return {
    status: "loading", // loading | found | notfound | error
    candidates: [],
    selectedId: null,
    url: "",
    mapUrl: null,
    enabled: false,
    manual: false,
    error: null,
    // Sadece Ticketmaster FR
    seances: null,
    seanceStatus: "idle", // idle | loading | ready | error
    seanceError: null,
    seanceId: null,
  };
}

/** Seçili etkinlik + tarih + kaynak URL → aramayı yeniden tetikleyecek anahtar */
export function platformSearchKey(state) {
  const { event, eventType } = state;
  if (!event) return null;
  const source = sourceOf(state);
  return [eventType, source, event.eventDate, event[PLATFORM_META[source]?.urlField], event.eventName].join("|");
}

/* ── FR seans yardımcıları ─────────────────────────────────────────── */

/** dateSeance → "YYYY-MM-DD" (ISO veya "DD/MM/YYYY" kabul eder) */
export function seanceDate(seance) {
  const raw = String(seance?.dateSeance || "");
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
  if (iso) return iso[1];
  const tr = /(\d{2})\/(\d{2})\/(\d{4})/.exec(raw);
  return tr ? `${tr[3]}-${tr[2]}-${tr[1]}` : "";
}

/** §2.3.4: tek seans → otomatik; tarihi tutan tek seans → otomatik; aksi halde kullanıcı seçer */
export function pickSeance(seances, eventDate) {
  if (!seances?.length) return null;
  if (seances.length === 1) return String(seances[0].idseanc);
  const sameDay = seances.filter((s) => seanceDate(s) === eventDate);
  return sameDay.length === 1 ? String(sameDay[0].idseanc) : null;
}

/* ── Adım geçerliliği ve çıktı ─────────────────────────────────────── */

export function isPlatformStepComplete(state) {
  if (!state.platformsKey || state.platformsKey !== platformSearchKey(state)) return false;
  return Object.entries(state.platforms).every(([key, p]) => {
    if (p.status === "loading") return false;
    if (!p.enabled) return true;
    if (!isValidPlatformUrl(key, p.url)) return false;
    if (key === "ticketmaster" && isFrenchTicketmaster(p.url)) {
      if (p.seanceStatus === "loading") return false;
      if (p.seances?.length > 0 && !p.seanceId) return false;
    }
    return true;
  });
}

/** §2.3.6 — Adım 4'e aktarılan temiz state */
export function buildPlatformOutput(state) {
  const { event, eventType, platforms } = state;
  const linkOf = (key) => {
    const p = platforms[key];
    return p?.enabled && isValidPlatformUrl(key, p.url) ? cleanPlatformUrl(key, p.url) : null;
  };

  const tm = platforms.ticketmaster;
  const sourceIsTm = sourceOf(state) === "ticketmaster";
  // Kaynak Ticketmaster ise link ve FR seansı Adım 2'den gelir
  const primaryEventUrl = eventType === "FOOTBALL" ? null : sourceIsTm ? event.primaryEventUrl || null : linkOf("ticketmaster");
  const primarySeanceId = sourceIsTm ? event.primarySeanceId || null : tm?.seanceId || null;

  const secondarySites = {};
  ["viagogo", "stubhub", "gigsberg", "vivid", "ticombo", "tixstock"].forEach((key) => {
    const { urlField, idField } = PLATFORM_META[key];
    // Kaynak site URL'si Adım 2'den gelir
    const url = (event[urlField] && cleanPlatformUrl(key, event[urlField])) || linkOf(key);
    secondarySites[urlField] = url;
    if (key === "gigsberg" || key === "tixstock") secondarySites[idField] = extractPlatformId(key, url);
  });

  return {
    masterEvent: {
      eventType,
      eventName: event.eventName,
      eventFullName: event.eventFullName,
      eventDate: event.eventDate,
      eventLocation: event.eventLocation,
      eventCountry: event.eventCountry,
      eventFootballLeague: event.eventFootballLeague,
      eventFootballSeason: event.eventFootballSeason,
    },
    primarySite: {
      enabled: Boolean(primaryEventUrl),
      primaryEventUrl,
      primarySeanceId: primaryEventUrl && isFrenchTicketmaster(primaryEventUrl) ? primarySeanceId : null,
    },
    secondarySites,
  };
}
