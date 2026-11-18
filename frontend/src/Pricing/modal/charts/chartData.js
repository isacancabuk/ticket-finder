/* ======================================================================
 * Modal grafiklerinin veri hazırlığı (query-modal.md §5, §7)
 *
 * history: GET /pricing-listings/:id/history
 *   series[rowId][site] = [[t, fiyat2, fiyat4, ilan2, ilan4, etkinlikToplamı, ilanFiyatı2, ilanFiyatı4,
 *                          refAlt2, refÜst2, refAlt4, refÜst4], …]  (cent, each; referans aralığı yüzde, null = eski kayıt)
 * ====================================================================== */

export const SITE_COLORS = {
  viagogo: "#16a34a",
  stubhub: "#7c3aed",
  gigsberg: "#1e40af",
  vivid: "#db2777",
  ticombo: "#d97706",
  tixstock: "#0d9488",
  ticketmaster: "#0284c7",
};

const IDX = {
  2: { price: 1, count: 3, listing: 6, refLow: 8, refHigh: 9 },
  4: { price: 2, count: 4, listing: 7, refLow: 10, refHigh: 11 },
};
export const qtyIdx = (q) => IDX[q];

/** Referans aralığı varsayılanı (source-site.md §6); aralık kaydı olmayan eski kayıtlarda geçerli olan */
export const DEFAULT_RANGE = { low: 75, high: 125 };

/** Kayıt anındaki referans aralığı { low, high } */
export function rangeAt(point, ix) {
  return { low: point[ix.refLow] ?? DEFAULT_RANGE.low, high: point[ix.refHigh] ?? DEFAULT_RANGE.high };
}

/** Kaynak kayıtlarından normal aralık sınırları: [[t, alt, üst], …] (alt = M × (1 + low), üst = M × (1 + high)) */
export function rangeBoundsSeries(raw = [], ix) {
  return raw.map((p) => {
    const m = p[ix.price];
    if (m == null) return [p[0], null, null];
    const r = rangeAt(p, ix);
    return [p[0], (m * (100 + r.low)) / 100, (m * (100 + r.high)) / 100];
  });
}

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

/** Backend'deki kontrol aralığının aynısı (backend-scheduler.md §7): etkinliğe kalan güne göre */
function expectedInterval(t, eventDate) {
  if (!eventDate) return 6 * HOUR;
  const days = Math.floor((new Date(`${eventDate}T00:00:00`) - t) / DAY);
  if (days >= 180) return 24 * HOUR;
  if (days >= 90) return 12 * HOUR;
  if (days >= 30) return 6 * HOUR;
  if (days >= 10) return 3 * HOUR;
  return HOUR;
}

/**
 * [t, y] noktaları; beklenen aralığın 2,5 katından (+1 sa) uzun boşlukta çizgi kırılır, ara uydurulmaz.
 * y null ise (ör. o adette ilan yok) o noktada da çizgi kırılır.
 */
export function withGaps(points, eventDate) {
  const out = [];
  for (let i = 0; i < points.length; i++) {
    const [t, y] = points[i];
    if (i > 0) {
      const prevT = points[i - 1][0];
      if (t - prevT > 2.5 * expectedInterval(prevT, eventDate) + HOUR) out.push([prevT + 1, null]);
    }
    out.push([t, y]);
  }
  return out;
}

/** Sıralı [t, y] serisinde t anındaki (ya da öncesindeki son) değer */
export function valueAt(points, t) {
  let lo = 0;
  let hi = points.length - 1;
  let found = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid][0] <= t) {
      found = points[mid][1];
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/**
 * İpucu için t anındaki değer: o seriden t'den önceki son kayıt; kayıt beklenen aralıktan çok eskiyse (boşluk) yok.
 * Her site kendi zamanlarında kontrol edildiği için ipucu tüm sitelerin o anki değerini böyle gösterir.
 */
export function valueNear(points, t, eventDate) {
  let lo = 0;
  let hi = points.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid][0] <= t) {
      idx = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (idx === -1) return null;
  const [pt, v] = points[idx];
  return t - pt > 2.5 * expectedInterval(pt, eventDate) + HOUR ? null : v;
}

/** Bir sitenin [t, değer] serisi (değer: kayıttaki sütun) */
export function column(raw = [], index) {
  return raw.map((p) => [p[0], p[index] ?? null]);
}

/** Görünür aralıktaki değerlerden eksen sınırları: %8 pay, 1-2-5 adımına yuvarlanmış */
export function niceExtent(values, { zero = false } = {}) {
  const vs = values.filter((v) => v != null && Number.isFinite(v));
  if (!vs.length) return { min: zero ? 0 : undefined, max: undefined, interval: undefined };
  let min = Math.min(...vs);
  let max = Math.max(...vs);
  if (zero) min = Math.min(0, min);
  const span = max - min || Math.abs(max) || 1;
  const pad = span * 0.08;
  const rawMin = zero && min >= 0 ? 0 : min - pad;
  const rawMax = max + pad;
  const step = niceStep((rawMax - rawMin) / 5);
  // interval verilir ki ECharts tick'leri sınırlarla hizalı olsun (alt / üstte sıkışık etiket çıkmasın)
  return { min: zero && min >= 0 ? 0 : Math.floor(rawMin / step) * step, max: Math.ceil(rawMax / step) * step, interval: step };
}

function niceStep(x) {
  const p = 10 ** Math.floor(Math.log10(x || 1));
  const n = x / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

/** Pencere içindeki noktaların y değerleri */
export function visibleValues(points, win) {
  return points.filter(([t]) => !win || (t >= win[0] && t <= win[1])).map((p) => p[1]);
}

/** Gün başına son değer (yerel gün) → [gün başı t, değer] */
export function dailyLast(points) {
  const byDay = new Map();
  for (const [t, y] of points) {
    if (y == null) continue;
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    byDay.set(d.getTime(), y);
  }
  return [...byDay.entries()].sort((a, b) => a[0] - b[0]);
}

/* ── Biçimlendirme ── */

const eur = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 0 });
export const formatEur = (cents) => (cents == null ? "–" : `${eur.format(Math.round(cents / 100))} €`);
export const formatPct = (v) => (v == null ? "–" : `%${Math.round(v)}`);
export const formatCount = (v) => (v == null ? "–" : eur.format(v));

const dayFmt = new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "short" });
const dayTimeFmt = new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
export const formatTooltipTime = (t) => dayTimeFmt.format(new Date(t));

/** X ekseni etiketi: aralık kısaysa saat, uzunsa gün / ay */
export function axisLabelFormatter(win) {
  const span = win ? win[1] - win[0] : Infinity;
  const hourFmt = new Intl.DateTimeFormat("tr-TR", { hour: "2-digit", minute: "2-digit" });
  const monthFmt = new Intl.DateTimeFormat("tr-TR", { month: "short", year: "2-digit" });
  return (value) => {
    const d = new Date(value);
    if (span <= 2 * DAY) return d.getHours() === 0 && d.getMinutes() === 0 ? dayFmt.format(d) : hourFmt.format(d);
    if (span <= 120 * DAY) return dayFmt.format(d);
    return monthFmt.format(d);
  };
}

/** Tema renkleri CSS değişkenlerinden (açık / koyu) */
export function themeColors() {
  const css = getComputedStyle(document.documentElement);
  const v = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  const dark = document.documentElement.getAttribute("data-theme") === "dark";
  return {
    text: v("--text-secondary", "#555"),
    muted: v("--text-muted", "#888"),
    primary: v("--text-primary", "#333"),
    grid: dark ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.06)",
    axis: dark ? "rgba(255,255,255,0.18)" : "rgba(0,0,0,0.18)",
    tooltipBg: dark ? "#27272a" : "#ffffff",
    tooltipBorder: dark ? "#3f3f46" : "#e4e4e7",
    band: dark ? "rgba(74,222,128,0.10)" : "rgba(22,163,74,0.09)",
    bandEdge: dark ? "rgba(74,222,128,0.35)" : "rgba(22,163,74,0.35)",
    dark,
  };
}

/** Tüm grafiklerde ortak: zaman ekseni, ızgara, tooltip */
export function baseOption(c, win, { grid = {} } = {}) {
  return {
    animationDuration: 300,
    grid: { left: 56, right: 20, top: 16, bottom: 30, ...grid },
    tooltip: {
      trigger: "axis",
      backgroundColor: c.tooltipBg,
      borderColor: c.tooltipBorder,
      textStyle: { color: c.primary, fontSize: 12 },
      axisPointer: { type: "line", lineStyle: { color: c.axis } },
      confine: true,
    },
    xAxis: {
      type: "time",
      min: win?.[0],
      max: win?.[1],
      axisLine: { lineStyle: { color: c.axis } },
      axisTick: { show: false },
      axisLabel: { color: c.muted, fontSize: 11, hideOverlap: true, formatter: axisLabelFormatter(win) },
      splitLine: { show: false },
    },
    yAxis: {
      type: "value",
      axisLabel: { color: c.muted, fontSize: 11 },
      splitLine: { lineStyle: { color: c.grid } },
    },
  };
}

/** Odaklanmamış seriler soluk (query-modal.md §4.3) */
export function focusStyle(site, focus, base) {
  const on = !focus.size || focus.has(site);
  return {
    lineStyle: { ...base.lineStyle, opacity: on ? 1 : 0.12 },
    itemStyle: { ...base.itemStyle, opacity: on ? 1 : 0.12 },
    z: on ? base.z ?? 3 : 1,
    silent: !on,
    on,
  };
}
