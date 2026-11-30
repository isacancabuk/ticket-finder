import axios from "axios";

/**
 * Andre Rieu kısa link / etkinlik sayfası çözücüsü.
 *
 * andrerieu.com'daki "Buy tickets" / "Waiting list" butonları doğrudan Paylogic mağazasına değil,
 * sabit kısa linklere gider: `https://tix.andrerieu.com/<Mekan>_<gg-aa-yyyy>`. Bu sayfa
 * (`meta refresh`) o anki satışa yönlendirir:
 *   - satışta         → https://officialtickets.andrerieu.com/<32 hex>   (Paylogic satış id'si)
 *   - waiting list    → https://tickets.andrerieu.com/<32 hex>           (ayrı bir Paylogic satışı, requires_approval)
 *   - sold out        → andrerieu.com ana sayfası
 *   - başka satıcı    → eventim.de vb.
 * Satış açılınca kısa link yeni bir satış id'sine döner; waiting-list id'si ile yeni satışın id'si
 * arasında Paylogic tarafında bağ yoktur. Bu yüzden kısa link / etkinlik sayfası ile eklenen
 * sorgularda `eventId` sabit anahtardır (`tix:<kod>` veya `tour:<dil>/<slug>`) ve satış id'si her
 * çalışmada buradan çözülür (önbellekli). Cookie / telemetri gerekmez.
 */

export const ANDRE_SALE_ID_RE = /^[a-f0-9]{32}$/i;
const TIX_CODE_RE = /^[A-Za-z0-9_.-]+$/;
const TOUR_SLUG_RE = /^[a-z]{2}\/[A-Za-z0-9_.%-]+$/;

const SHOP_URL_RE = /^https?:\/\/(?:officialtickets|tickets)\.andrerieu\.com\/([a-f0-9]{32})(?=[/?#]|$)/i;
const SHOP_IN_HTML_RE = /https?:\/\/(?:officialtickets|tickets)\.andrerieu\.com\/([a-f0-9]{32})/gi;
const TIX_IN_HTML_RE = /https?:\/\/tix\.andrerieu\.com\/([A-Za-z0-9_.-]+)/gi;
const META_REFRESH_RE = /<meta[^>]+http-equiv=["']?refresh["']?[^>]*content=["'][^"']*?url=([^"'>\s]+)/i;
// Etkinlik kısa linkleri tarih içerir (Vrijthof_08-07-2027); banner linkleri içermez (NM_Vrijthof2027)
const DATED_CODE_RE = /\d{2}-\d{2}-\d{4}/;

const RESOLVE_TTL_MS = Number(process.env.ANDRE_SHORTLINK_TTL_MS) || 10 * 60 * 1000;
const HTTP_TIMEOUT_MS = 10000;
const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml",
  "Accept-Language": "en-GB,en;q=0.9",
};

const cache = new Map(); // eventId -> { value, expiresAt }
const lastSaleIds = new Map(); // eventId -> son çözülen satış id'si (değişim logu için)

/** Kısa link / etkinlik sayfası anahtarı mı (doğrudan satış id'si değil)? */
export function isAndreIndirectId(eventId) {
  return typeof eventId === "string" && (eventId.startsWith("tix:") || eventId.startsWith("tour:"));
}

/**
 * andrerieu.com linkini sorgu anahtarına çevirir.
 * @returns {{ eventId: string, kind: "SALE"|"TIX"|"TOUR", label: string|null } | null}
 */
export function parseAndreUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  if (host !== "andrerieu.com" && !host.endsWith(".andrerieu.com")) return null;
  const seg = u.pathname.split("/").filter(Boolean);

  if (host === "tix.andrerieu.com") {
    const code = seg[0];
    if (!code || !TIX_CODE_RE.test(code)) return null;
    return { eventId: `tix:${code}`, kind: "TIX", label: code.replace(/_/g, " ") };
  }

  if (host === "andrerieu.com" && seg.length >= 3 && seg[1] === "tour") {
    const key = `${seg[0].toLowerCase()}/${seg[2]}`;
    if (!TOUR_SLUG_RE.test(key)) return null;
    const label = decodeURIComponent(seg[2])
      .split("-")
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ");
    return { eventId: `tour:${key}`, kind: "TOUR", label };
  }

  // officialtickets / tickets alt alan adları: /<32 hex>/tickets, /<32 hex>/waiting-list
  if (seg[0] && ANDRE_SALE_ID_RE.test(seg[0])) {
    return { eventId: seg[0], kind: "SALE", label: null };
  }
  return null;
}

/** `tix:` / `tour:` anahtarının kullanıcıya açılan URL'si */
export function andreIndirectUrl(eventId) {
  if (eventId.startsWith("tix:")) return `https://tix.andrerieu.com/${eventId.slice(4)}`;
  if (eventId.startsWith("tour:")) {
    const [lang, ...rest] = eventId.slice(5).split("/");
    return `https://www.andrerieu.com/${lang}/tour/${rest.join("/")}`;
  }
  return null;
}

async function fetchHtml(url) {
  const res = await axios.get(url, {
    headers: HEADERS,
    timeout: HTTP_TIMEOUT_MS,
    maxRedirects: 5,
    responseType: "text",
    transformResponse: [(d) => d],
  });
  const finalUrl = res.request?.res?.responseUrl || url;
  return { html: typeof res.data === "string" ? res.data : "", finalUrl };
}

function saleIdFromUrl(url) {
  const m = url && url.match(SHOP_URL_RE);
  return m ? m[1].toLowerCase() : null;
}

/** HTML'deki tix kısa linklerinden etkinliğinkini seç: tarihli olanlar önce, sonra en sık geçen */
export function pickTixCode(html) {
  const counts = new Map();
  for (const m of html.matchAll(TIX_IN_HTML_RE)) counts.set(m[1], (counts.get(m[1]) || 0) + 1);
  if (counts.size === 0) return null;
  const ranked = [...counts.entries()].sort((a, b) => {
    const da = DATED_CODE_RE.test(a[0]) ? 1 : 0;
    const db = DATED_CODE_RE.test(b[0]) ? 1 : 0;
    return db - da || b[1] - a[1];
  });
  return ranked[0][0];
}

/** Kısa link sayfasının hedefini çözer */
export async function resolveTixCode(code) {
  const { html, finalUrl } = await fetchHtml(`https://tix.andrerieu.com/${code}`);
  // 1) HTTP yönlendirmesi doğrudan mağazaya
  let saleId = saleIdFromUrl(finalUrl);
  if (saleId) return { saleId, target: finalUrl, tixCode: code };
  // 2) meta refresh
  const meta = html.match(META_REFRESH_RE);
  const target = meta ? meta[1].replace(/&amp;/g, "&") : finalUrl;
  saleId = saleIdFromUrl(target);
  if (saleId) return { saleId, target, tixCode: code };
  // 3) Gövdede mağaza linki (yalnızca meta hedefi yoksa)
  if (!meta) {
    const m = [...html.matchAll(SHOP_IN_HTML_RE)][0];
    if (m) return { saleId: m[1].toLowerCase(), target: m[0], tixCode: code };
  }
  return { saleId: null, target, tixCode: code };
}

async function resolveTourKey(key) {
  const pageUrl = andreIndirectUrl(`tour:${key}`);
  const { html } = await fetchHtml(pageUrl);
  const code = pickTixCode(html);
  if (code) return resolveTixCode(code);
  const m = [...html.matchAll(SHOP_IN_HTML_RE)][0];
  if (m) return { saleId: m[1].toLowerCase(), target: m[0], tixCode: null };
  return { saleId: null, target: null, tixCode: null };
}

/**
 * `tix:` / `tour:` anahtarını o anki Paylogic satış id'sine çözer.
 * Hata olursa (ağ vb.) süresi geçmiş önbellek değeri varsa onu döndürür, yoksa hatayı fırlatır.
 *
 * @param {string} eventId
 * @param {{ force?: boolean }} [opts]
 * @returns {Promise<{ saleId: string|null, target: string|null, tixCode: string|null, cached: boolean }>}
 *   saleId null → şu an Paylogic satışı yok (sold out / satış öncesi / başka satıcı)
 */
export async function resolveAndreSale(eventId, { force = false } = {}) {
  if (!isAndreIndirectId(eventId)) {
    return { saleId: eventId, target: null, tixCode: null, cached: true };
  }
  const now = Date.now();
  const hit = cache.get(eventId);
  if (!force && hit && hit.expiresAt > now) return { ...hit.value, cached: true };

  let value;
  try {
    value = eventId.startsWith("tix:")
      ? await resolveTixCode(eventId.slice(4))
      : await resolveTourKey(eventId.slice(5));
  } catch (err) {
    if (hit) {
      console.warn(`[ANDRE-LINK] ⚠️ ${eventId} çözülemedi (${err.message}) — önceki sonuç kullanılıyor`);
      return { ...hit.value, cached: true };
    }
    throw new Error(`Andre kısa link çözülemedi (${eventId}): ${err.message}`);
  }

  cache.set(eventId, { value, expiresAt: now + RESOLVE_TTL_MS });
  const prev = lastSaleIds.get(eventId);
  if (prev !== value.saleId) {
    if (value.saleId) {
      console.log(
        `[ANDRE-LINK] 🔀 ${eventId} → satış ${value.saleId}${prev ? ` (önceki: ${prev})` : ""} [${value.target}]`,
      );
    } else {
      console.log(
        `[ANDRE-LINK] ⏸️ ${eventId} → şu an Paylogic satışı yok${value.target ? ` (hedef: ${value.target})` : ""}`,
      );
    }
    lastSaleIds.set(eventId, value.saleId);
  }
  return { ...value, cached: false };
}

/** Testler için */
export function _resetAndreShortLinkCache() {
  cache.clear();
  lastSaleIds.clear();
}
