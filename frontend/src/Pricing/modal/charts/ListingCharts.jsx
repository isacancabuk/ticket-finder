import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch } from "../../../api";
import { SITE_COLUMNS } from "../../card/listingMeta";
import { useEChart, useThemeKey } from "./useEChart";
import {
  SITE_COLORS,
  qtyIdx,
  withGaps,
  valueAt,
  valueNear,
  column,
  niceExtent,
  visibleValues,
  dailyLast,
  formatEur,
  formatPct,
  formatCount,
  formatTooltipTime,
  themeColors,
  rangeAt,
  rangeBoundsSeries,
  DEFAULT_RANGE,
  baseOption,
  focusStyle,
} from "./chartData";
import styles from "./ListingCharts.module.css";

/** Satırın güncel referans aralığı (history.rows) */
function rangeOf(row, q) {
  const k = q === 2 ? "Dual" : "Quad";
  return { low: row?.[`referenceLow${k}`] ?? DEFAULT_RANGE.low, high: row?.[`referenceHigh${k}`] ?? DEFAULT_RANGE.high };
}

const rangeText = (row, q) => {
  const r = rangeOf(row, q);
  return `%${r.low} – %${r.high}`;
};

const factorText = (pct) => `× ${((100 + pct) / 100).toLocaleString("tr-TR", { maximumFractionDigits: 2 })}`;

/**
 * Seçili kategori × adet için referans aralığı (source-site.md §6): yüzde ve kaynağın son ortalamasına göre normal
 * aralık (euro); katsayı, FIRSAT VAR sınırı ve ortalama üzerine gelince. Varsayılandan (75–125) farklıysa vurgulu.
 */
function RangeSummary({ row, q, sourceRaw = [], sourceLabel }) {
  const r = rangeOf(row, q);
  const ix = qtyIdx(q);
  const last = [...sourceRaw].reverse().find((p) => p[ix.price] != null);
  const m = last?.[ix.price] ?? null;
  const at = (pct) => (m == null ? null : (m * (100 + pct)) / 100);
  const custom = r.low !== DEFAULT_RANGE.low || r.high !== DEFAULT_RANGE.high;
  const title = [
    `Referans aralığı %${r.low} – %${r.high} (${factorText(r.low)} – ${factorText(r.high)}): kaynak ortalamasının bu kadar fazlası normal.`,
    m != null ? `${sourceLabel} ort. ${formatEur(m)} → normal ${formatEur(at(r.low))} – ${formatEur(at(r.high))}, FIRSAT VAR sınırı ${formatEur(at(r.low))}.` : null,
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <div className={styles.rangeSummary} data-custom={custom} title={title}>
      <span className={styles.rangeLabel}>Referans aralığı</span>
      <b className={styles.rangeValue}>
        %{r.low} – %{r.high}
      </b>
      {m != null && (
        <span className={styles.rangeItem}>
          · <b>{formatEur(at(r.low))} – {formatEur(at(r.high))}</b>
        </span>
      )}
    </div>
  );
}

/* ======================================================================
 * İlan modal'ının grafikleri (query-modal.md §4, §5, §7)
 *
 * Fiyat · Toplam bilet sayısı · Kategori ilan sayısı · Fırsat makası · Primary'ye göre prim · Stok erime hızı · Kategori primi
 * Ortak: kategori, 2'li / 4'lü, site odağı (tıklanan site öne çıkar, sonrakiler eklenir), zaman penceresi.
 * Zaman penceresi fiyat grafiğindeki kaydırıcıyla ya da 7 gün / 30 gün / tümü ile değişir; tüm grafikler izler.
 * ====================================================================== */

const REFRESH_MS = 60 * 1000;
const DAY = 24 * 3600 * 1000;
const LABEL = Object.fromEntries(SITE_COLUMNS.map((s) => [s.key, s.label]));

export default function ListingCharts({ listingId, expired }) {
  const [history, setHistory] = useState(null);
  const [error, setError] = useState(null);
  const [rowId, setRowId] = useState(null); // null = ilk kategori
  const [quantity, setQuantity] = useState(2);
  const [focus, setFocus] = useState(() => new Set());
  const [range, setRange] = useState("all"); // 7d | 30d | all | custom
  const [customWin, setCustomWin] = useState(null);
  const themeKey = useThemeKey();

  const load = useCallback(async () => {
    try {
      const res = await apiFetch(`/pricing-listings/${encodeURIComponent(listingId)}/history`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setHistory(body);
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, [listingId]);

  useEffect(() => {
    load();
    if (expired) return undefined;
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load, expired]);

  // Verinin tamamının zaman aralığı; aktif ilanda sağ uç "şimdi"
  const extent = useMemo(() => {
    if (!history) return null;
    let min = Infinity;
    let max = -Infinity;
    for (const bySite of Object.values(history.series)) {
      for (const pts of Object.values(bySite)) {
        if (!pts.length) continue;
        min = Math.min(min, pts[0][0]);
        max = Math.max(max, pts[pts.length - 1][0]);
      }
    }
    if (!Number.isFinite(min)) return null;
    // Aktif ilanda sağ uç tam "şimdi"; sağa pay bırakılmaz ki eksende henüz gelmemiş gün görünmesin
    if (!expired) max = Math.max(max, Date.now());
    const pad = Math.min(Math.max((max - min) * 0.01, 30 * 60 * 1000), 6 * 3600 * 1000);
    return [min - pad, expired ? max + pad : max];
  }, [history, expired]);

  const win = useMemo(() => {
    if (!extent) return null;
    if (range === "custom" && customWin) return customWin;
    if (range === "7d" || range === "30d") {
      const days = range === "7d" ? 7 : 30;
      return [Math.max(extent[0], extent[1] - days * DAY), extent[1]];
    }
    return extent;
  }, [extent, range, customWin]);

  const toggleSite = (site) =>
    setFocus((prev) => {
      const next = new Set(prev);
      if (next.has(site)) next.delete(site);
      else next.add(site);
      return next;
    });

  if (error && !history) return <p className={styles.empty}>Grafik verisi alınamadı: {error}</p>;
  if (!history) return <p className={styles.empty}>Grafikler yükleniyor…</p>;

  const row = history.rows.find((r) => r.id === rowId) || history.rows[0];
  const bySite = history.series[row?.id] || {};
  const sites = SITE_COLUMNS.map((s) => s.key).filter((k) => bySite[k]?.length);
  const ctx = { history, row, bySite, sites, q: quantity, focus, win, extent, themeKey, source: history.sourceSite };

  return (
    <div className={styles.root}>
      <div className={styles.controls}>
        <div className={styles.toolbar}>
          <div className={styles.chips} role="group" aria-label="Kategori">
            {history.rows.map((r) => (
              <button key={r.id} type="button" className={styles.chip} aria-pressed={r.id === row?.id} onClick={() => setRowId(r.id)}>
                {r.category}
              </button>
            ))}
          </div>
          <RangeSummary row={row} q={quantity} sourceRaw={bySite[history.sourceSite]} sourceLabel={LABEL[history.sourceSite]} />
          <div className={styles.segmented} role="group" aria-label="Adet">
            {[2, 4].map((q) => (
              <button key={q} type="button" aria-pressed={quantity === q} onClick={() => setQuantity(q)}>
                {q === 2 ? "2'li" : "4'lü"}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.toolbar}>
          <div className={styles.chips} role="group" aria-label="Site odağı">
            <button type="button" className={styles.chip} aria-pressed={focus.size === 0} onClick={() => setFocus(new Set())}>
              Tüm siteler
            </button>
            {sites.map((s) => (
              <button
                key={s}
                type="button"
                className={styles.siteChip}
                style={{ "--site": SITE_COLORS[s] }}
                aria-pressed={focus.has(s)}
                data-dim={focus.size > 0 && !focus.has(s)}
                onClick={() => toggleSite(s)}
              >
                <span className={styles.swatch} aria-hidden="true" />
                {LABEL[s]}
                {s === history.sourceSite && <span className={styles.sourceMark}>kaynak</span>}
              </button>
            ))}
          </div>
          <div className={styles.segmented} role="group" aria-label="Zaman aralığı">
            {[
              ["7d", "7 gün"],
              ["30d", "30 gün"],
              ["all", "Tümü"],
            ].map(([key, label]) => (
              <button key={key} type="button" aria-pressed={range === key} onClick={() => setRange(key)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <Section
        title="Fiyat"
        scope={`${row?.category} · ${quantity === 2 ? "2'li" : "4'lü"}`}
        hint={`Bilet başı fiyat. Kalın çizgi kaynak sitenin ortalaması, yeşil bant normal aralık (referans aralığı ${rangeText(row, quantity)}: ortalamanın bu kadar fazlası), kesikli çizgi ilan fiyatımız.`}
      >
        <PriceChart
          ctx={ctx}
          onZoom={(w) => {
            setCustomWin(w);
            setRange("custom");
          }}
        />
      </Section>

      <Section title="Toplam bilet sayısı" scope="Tüm etkinlik" hint="Her sitede etkinliğin tamamındaki ilan sayısı (Primary'de satıştaki koltuk). Kategori ve adet seçiminden etkilenmez.">
        <TotalCountChart ctx={ctx} />
      </Section>

      <Section
        title="Kategori ilan sayısı"
        scope={`${row?.category} · ${quantity === 2 ? "2'li" : "4'lü"}`}
        hint="Seçili kategoride 2'li / 4'lü alınabilen ilan sayısı, site başına. Kaynak sitede 3'ün altı AZ BİLET VAR."
      >
        <CategoryCountChart ctx={ctx} />
      </Section>

      <div className={styles.grid2}>
        <Section title="Fırsat makası" scope={`${row?.category} · ${quantity === 2 ? "2'li" : "4'lü"}`} hint={`Her sitenin en ucuz fiyatı, kaynak sitenin ortalamasının yüzde kaçı. %${100 + rangeOf(row, quantity).low}'in üstü FIRSAT VAR (referans aralığının alt sınırı).`}>
          <SpreadChart ctx={ctx} />
        </Section>
        {history.sourceSite !== "ticketmaster" && (
          <Section title="Primary'ye göre prim" scope={`${row?.category} · ${quantity === 2 ? "2'li" : "4'lü"}`} hint="Kaynak sitenin ortalaması, Primary fiyatının yüzde kaçı. %200'ün üstü STOK YAPILABİLİR.">
            <PrimaryPremiumChart ctx={ctx} />
          </Section>
        )}
        <Section title="Stok erime hızı" scope={LABEL[history.sourceSite]} hint="Kaynak sitede bir günden ötekine ilan sayısındaki değişim. Kırmızı sütun azalma (satış ya da kaldırma), yeşil artış; kesikli çizgi seçili kategori (sağ eksen).">
          <StockVelocityChart ctx={ctx} />
        </Section>
        <Section title="Kategori primi" scope={quantity === 2 ? "2'li" : "4'lü"} hint="Her kategorinin kaynak sitedeki ortalama fiyatı; seçili kategori kalın çizgi. Üzerine gelince her kategorinin seçili kategoriye göre fiyatı da görünür (%130 = %30 daha pahalı).">
          <CategoryChart ctx={ctx} />
        </Section>
      </div>
    </div>
  );
}

function Section({ title, scope, hint, children }) {
  return (
    <section className={styles.section}>
      <header className={styles.sectionHead}>
        <div className={styles.titleRow}>
          <h3>{title}</h3>
          {scope && <span className={styles.scope}>{scope}</span>}
        </div>
        <p className={styles.hint}>{hint}</p>
      </header>
      {children}
    </section>
  );
}

/** Seri yoksa boş durum, varsa grafik */
function Chart({ option, height, emptyText, events }) {
  const ref = useEChart(option, events);
  return (
    <div className={styles.chartBox} style={{ height }}>
      <div ref={ref} className={styles.chart} style={{ visibility: option ? "visible" : "hidden" }} />
      {!option && <p className={styles.chartEmpty}>{emptyText}</p>}
    </div>
  );
}

/**
 * Ortak ipucu: imlecin zamanında her serinin o anki değeri (valueNear), büyükten küçüğe.
 * tips: [{ name, color, points, format, on }]; odakta olmayan seriler gösterilmez.
 */
function snapshotTooltip(tips, eventDate, extra = () => []) {
  return (params) => {
    const t = params[0]?.axisValue;
    const lines = tips
      .filter((x) => x.on !== false)
      .map((x) => ({ ...x, raw: valueNear(x.points, t, eventDate) }))
      .filter((x) => x.raw != null)
      .sort((a, b) => b.raw - a.raw)
      .map((x) => ({ name: x.name, value: x.format(x.raw), color: x.color }));
    return tooltipHtml(t, [...lines, ...extra(t)]);
  };
}

/** Yatay eşik çizgisi (FIRSAT VAR, STOK YAPILABİLİR, AZ BİLET VAR): veri dışı, animasyonsuz ayrı seri */
function thresholdLine(value, label, color, yAxisIndex = 0) {
  return {
    type: "line",
    name: `__${label}`,
    data: [],
    yAxisIndex,
    silent: true,
    animation: false,
    tooltip: { show: false },
    markLine: {
      silent: true,
      animation: false,
      symbol: "none",
      lineStyle: { color, type: [6, 4], width: 1.4 },
      label: { formatter: label, color, position: "insideEndTop", fontSize: 11, fontWeight: 600 },
      data: [{ yAxis: value }],
    },
  };
}

/** Tooltip: zaman başlığı + değerli satırlar (renk noktasıyla) */
function tooltipHtml(t, lines) {
  const body = lines
    .filter((l) => l && l.value != null)
    .map(
      (l) =>
        `<div style="display:flex;gap:12px;justify-content:space-between"><span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${l.color};margin-right:6px"></span>${l.name}</span><b>${l.value}</b></div>`
    )
    .join("");
  return `<div style="font-weight:700;margin-bottom:4px">${formatTooltipTime(t)}</div>${body}`;
}

/* ── 1. Fiyat ───────────────────────────────────────────────────────── */

function PriceChart({ ctx, onZoom }) {
  const { history, row, bySite, sites, q, focus, win, extent, themeKey, source } = ctx;
  const option = useMemo(() => {
    if (!sites.length || !extent) return null;
    const c = themeColors();
    const ix = qtyIdx(q);
    const eventDate = history.eventDate;
    const series = [];
    const values = [];
    const tips = [];
    const srcOn = !focus.size || focus.has(source);

    // Normal aralık bandı: kayıt anındaki referans aralığıyla M × (1 + alt) – M × (1 + üst) (yığılmış iki seri);
    // aralık sonradan değiştiyse bant o kayıttan itibaren yeni aralıkla çizilir
    const srcPts = column(bySite[source], ix.price);
    const bounds = rangeBoundsSeries(bySite[source], ix);
    const lowerPts = bounds.map(([t, lo]) => [t, lo]);
    const upperPts = bounds.map(([t, , hi]) => [t, hi]);
    if (srcPts.length) {
      const lower = withGaps(lowerPts, eventDate);
      const width = withGaps(bounds.map(([t, lo, hi]) => [t, lo == null ? null : hi - lo]), eventDate);
      const bandStyle = { symbol: "none", silent: true, stack: "band", lineStyle: { opacity: 0 }, z: 0, tooltip: { show: false } };
      series.push({ type: "line", name: "__bandLow", data: lower, ...bandStyle });
      series.push({ type: "line", name: "__bandWidth", data: width, ...bandStyle, areaStyle: { color: c.band, opacity: srcOn ? 1 : 0.35 } });
      if (srcOn) values.push(...visibleValues(lowerPts, win), ...visibleValues(upperPts, win));
    }

    for (const site of sites) {
      const pts = withGaps(column(bySite[site], ix.price), eventDate);
      const color = SITE_COLORS[site];
      const isSource = site === source;
      const f = focusStyle(site, focus, { lineStyle: { width: isSource ? 3.8 : 1.8, color, type: site === "ticketmaster" ? [6, 3] : "solid" }, itemStyle: { color } });
      tips.push({ name: isSource ? `${LABEL[site]} ort.` : LABEL[site], color, points: column(bySite[site], ix.price), format: formatEur, on: f.on });
      series.push({
        type: "line",
        name: isSource ? `${LABEL[site]} ort.` : LABEL[site],
        data: pts,
        connectNulls: false,
        sampling: "lttb",
        showSymbol: pts.length < 50,
        symbolSize: 4,
        ...f,
      });
      if (f.on) values.push(...visibleValues(pts, win));
    }

    // İlan fiyatımız: kayıtlardaki o anki ilan fiyatı (basamaklı); geçmişi yoksa güncel değer yatay çizgi
    const current = q === 2 ? row?.listingPriceDual : row?.listingPriceQuad;
    const anySite = bySite[source]?.length ? source : sites[0];
    const lp = column(bySite[anySite], ix.listing).filter(([, v]) => v != null);
    if (lp.length) {
      const data = [...lp, ...(current != null ? [[extent[1], current]] : [])];
      tips.push({ name: "İlan fiyatımız", color: c.primary, points: data, format: formatEur });
      series.push({ type: "line", name: "İlan fiyatımız", data, step: "end", symbol: "none", lineStyle: { color: c.primary, width: 2, type: [8, 4] }, itemStyle: { color: c.primary }, z: 5 });
      values.push(...visibleValues(data, win));
    } else if (current != null) {
      series.push({
        type: "line",
        name: "İlan fiyatımız",
        data: [],
        markLine: { silent: true, symbol: "none", lineStyle: { color: c.primary, width: 2, type: [8, 4] }, label: { formatter: `İlan ${formatEur(current)}`, color: c.primary, position: "insideEndTop" }, data: [{ yAxis: current }] },
      });
      values.push(current);
    }

    const y = niceExtent(values);
    const base = baseOption(c, win, { grid: { bottom: 64 } });
    return {
      ...base,
      xAxis: { ...base.xAxis, min: extent[0], max: extent[1] },
      yAxis: { ...base.yAxis, min: y.min, max: y.max, interval: y.interval, axisLabel: { ...base.yAxis.axisLabel, formatter: (v) => formatEur(v) } },
      dataZoom: [
        { type: "inside", xAxisIndex: 0, startValue: win[0], endValue: win[1], zoomOnMouseWheel: "ctrl", moveOnMouseWheel: false },
        {
          type: "slider",
          xAxisIndex: 0,
          startValue: win[0],
          endValue: win[1],
          height: 22,
          bottom: 8,
          borderColor: c.grid,
          fillerColor: c.dark ? "rgba(124,58,237,0.18)" : "rgba(124,58,237,0.10)",
          handleStyle: { color: "#7c3aed" },
          textStyle: { color: c.muted, fontSize: 10 },
          labelFormatter: (v) => formatTooltipTime(v),
          dataBackground: { lineStyle: { color: c.axis }, areaStyle: { color: c.grid } },
        },
      ],
      tooltip: {
        ...base.tooltip,
        formatter: snapshotTooltip(tips, eventDate, (t) => {
          const lo = valueNear(lowerPts, t, eventDate);
          const hi = valueNear(upperPts, t, eventDate);
          return lo == null || hi == null ? [] : [{ name: "Normal aralık", value: `${formatEur(lo)} – ${formatEur(hi)}`, color: c.bandEdge }];
        }),
      },
      series,
    };
    // themeKey: tema değişince renkler yeniden okunur
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history, row, bySite, sites, q, focus, win, extent, themeKey, source]);

  const events = useMemo(
    () => ({
      datazoom: (_e, chart) => {
        const dz = chart.getOption().dataZoom?.[0];
        if (dz?.startValue != null && dz?.endValue != null) onZoom([dz.startValue, dz.endValue]);
      },
    }),
    [onZoom]
  );

  return <Chart option={option} height={360} emptyText="Bu kategori için henüz fiyat kaydı yok" events={events} />;
}

/* ── 2. Toplam bilet sayısı (kategori ve adetten bağımsız) ─────────── */

function TotalCountChart({ ctx }) {
  const { history, sites: rowSites, focus, win, themeKey, source } = ctx;
  const option = useMemo(() => {
    // Etkinlik toplamı her category row'una aynı yazılır; site başına en çok kaydı olan row kullanılır
    const bySite = {};
    for (const series of Object.values(history.series)) {
      for (const [site, pts] of Object.entries(series)) {
        if ((pts?.length || 0) > (bySite[site]?.length || 0)) bySite[site] = pts;
      }
    }
    const sites = SITE_COLUMNS.map((s) => s.key).filter((k) => bySite[k]?.some((p) => p[5] != null));
    if (!sites.length || !win) return null;
    const c = themeColors();
    const series = [];
    const values = [];
    const tips = [];
    for (const site of sites) {
      const raw = column(bySite[site], 5);
      const pts = withGaps(raw, history.eventDate);
      const color = SITE_COLORS[site];
      const f = focusStyle(site, focus, { lineStyle: { width: site === source ? 3.2 : 1.8, color }, itemStyle: { color } });
      series.push({ type: "line", name: LABEL[site], data: pts, connectNulls: false, sampling: "lttb", showSymbol: false, ...f });
      tips.push({ name: LABEL[site], color, points: raw, format: formatCount, on: f.on });
      if (f.on) values.push(...visibleValues(pts, win));
    }
    const y = niceExtent(values, { zero: true });
    const base = baseOption(c, win);
    return {
      ...base,
      yAxis: { ...base.yAxis, min: y.min, max: y.max, interval: y.interval, axisLabel: { ...base.yAxis.axisLabel, formatter: formatCount } },
      tooltip: { ...base.tooltip, formatter: snapshotTooltip(tips, history.eventDate) },
      series,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history, rowSites, focus, win, themeKey, source]);
  return <Chart option={option} height={260} emptyText="Henüz bilet sayısı kaydı yok" />;
}

/* ── 3. Kategori ilan sayısı (seçili kategori ve adet) ───────────────── */

function CategoryCountChart({ ctx }) {
  const { history, bySite, sites, q, focus, win, themeKey, source } = ctx;
  const option = useMemo(() => {
    if (!sites.length || !win) return null;
    const c = themeColors();
    const ix = qtyIdx(q);
    const series = [];
    const values = [3];
    const tips = [];
    for (const site of sites) {
      const raw = column(bySite[site], ix.count);
      const pts = withGaps(raw, history.eventDate);
      const color = SITE_COLORS[site];
      const f = focusStyle(site, focus, { lineStyle: { width: site === source ? 3.2 : 1.8, color }, itemStyle: { color } });
      series.push({ type: "line", name: LABEL[site], data: pts, connectNulls: false, sampling: "lttb", showSymbol: false, ...f });
      tips.push({ name: LABEL[site], color, points: raw, format: formatCount, on: f.on });
      if (f.on) values.push(...visibleValues(pts, win));
    }
    series.push(thresholdLine(3, "AZ BİLET VAR sınırı (kaynak) 3", "#ea580c"));
    const y = niceExtent(values, { zero: true });
    const base = baseOption(c, win);
    return {
      ...base,
      yAxis: { ...base.yAxis, min: y.min, max: y.max, interval: y.interval, axisLabel: { ...base.yAxis.axisLabel, formatter: formatCount } },
      tooltip: { ...base.tooltip, formatter: snapshotTooltip(tips, history.eventDate) },
      series,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history, bySite, sites, q, focus, win, themeKey, source]);
  return <Chart option={option} height={240} emptyText="Bu kategori için henüz ilan sayısı kaydı yok" />;
}

/* ── 4. Fırsat makası ───────────────────────────────────────────────── */

function SpreadChart({ ctx }) {
  const { history, bySite, sites, q, focus, win, themeKey, source } = ctx;
  const option = useMemo(() => {
    const ix = qtyIdx(q);
    const srcPts = column(bySite[source], ix.price).filter(([, m]) => m != null);
    const targets = sites.filter((s) => s !== source && s !== "ticketmaster");
    if (!srcPts.length || !targets.length || !win) return null;
    const c = themeColors();
    const series = [];
    // FIRSAT VAR sınırı = 100 + referans aralığının alt ucu (kayıt anındaki); aralık değiştiyse basamaklı çizgi
    const limits = (bySite[source] || []).filter((p) => p[ix.price] != null).map((p) => [p[0], 100 + rangeAt(p, ix).low]);
    const distinct = [...new Set(limits.map(([, v]) => v))];
    const values = [...distinct];
    const tips = [];
    for (const site of targets) {
      const ratio = column(bySite[site], ix.price).map(([t, v]) => {
        const m = valueAt(srcPts, t);
        return [t, v == null || !m ? null : (v / m) * 100];
      });
      const pts = withGaps(ratio, history.eventDate);
      const color = SITE_COLORS[site];
      const f = focusStyle(site, focus, { lineStyle: { width: 1.8, color }, itemStyle: { color } });
      series.push({ type: "line", name: LABEL[site], data: pts, connectNulls: false, showSymbol: false, sampling: "lttb", ...f });
      tips.push({ name: LABEL[site], color, points: ratio, format: formatPct, on: f.on });
      if (f.on) values.push(...visibleValues(pts, win));
    }
    if (distinct.length <= 1) {
      const limit = distinct[0] ?? 100 + DEFAULT_RANGE.low;
      series.push(thresholdLine(limit, `Fırsat sınırı %${limit}`, "#2563eb"));
    } else {
      const last = limits[limits.length - 1][1];
      series.push({
        type: "line",
        name: "__fırsatSınırı",
        data: [...limits, [Date.now(), last]],
        step: "end",
        symbol: "none",
        silent: true,
        animation: false,
        tooltip: { show: false },
        lineStyle: { color: "#2563eb", type: [6, 4], width: 1.4 },
        // Etiket çizginin sonunda, üstte ve sola hizalı (eşik çizgilerindeki "insideEndTop" gibi; sağ kenarda kesilmesin)
        endLabel: { show: true, formatter: `Fırsat sınırı %${last}`, color: "#2563eb", fontSize: 11, fontWeight: 600, align: "right", verticalAlign: "bottom", offset: [-2, -4] },
      });
    }
    const y = niceExtent(values);
    const base = baseOption(c, win);
    return {
      ...base,
      yAxis: { ...base.yAxis, min: y.min, max: y.max, interval: y.interval, axisLabel: { ...base.yAxis.axisLabel, formatter: formatPct } },
      tooltip: {
        ...base.tooltip,
        formatter: snapshotTooltip(tips, history.eventDate),
      },
      series,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history, bySite, sites, q, focus, win, themeKey, source]);
  return <Chart option={option} height={240} emptyText="Kaynak site ya da hedef site verisi yok" />;
}

/* ── 8. Primary'ye göre prim ────────────────────────────────────────── */

function PrimaryPremiumChart({ ctx }) {
  const { history, bySite, q, win, themeKey, source } = ctx;
  const option = useMemo(() => {
    const ix = qtyIdx(q);
    const srcPts = column(bySite[source], ix.price).filter(([, m]) => m != null);
    const prim = column(bySite.ticketmaster, ix.price);
    if (!srcPts.length || !prim.some(([, p]) => p != null) || !win) return null;
    const c = themeColors();
    const pts = withGaps(
      prim.map(([t, p]) => {
        const m = valueAt(srcPts, t);
        return [t, p == null || m == null ? null : (m / p) * 100];
      }),
      history.eventDate
    );
    const y = niceExtent([...visibleValues(pts, win), 200]);
    const base = baseOption(c, win);
    return {
      ...base,
      yAxis: { ...base.yAxis, min: y.min, max: y.max, interval: y.interval, axisLabel: { ...base.yAxis.axisLabel, formatter: formatPct } },
      tooltip: {
        ...base.tooltip,
        formatter: (params) => {
          const t = params[0]?.axisValue;
          const p = valueAt(prim, t);
          const m = valueAt(srcPts, t);
          return tooltipHtml(t, [
            { name: "Prim", value: formatPct(params[0]?.value?.[1]), color: SITE_COLORS.ticketmaster },
            { name: "Primary", value: formatEur(p), color: SITE_COLORS.ticketmaster },
            { name: `${LABEL[source]} ort.`, value: formatEur(m), color: SITE_COLORS[source] },
          ]);
        },
      },
      series: [
        {
          type: "line",
          name: "Prim",
          data: pts,
          connectNulls: false,
          showSymbol: false,
          lineStyle: { color: SITE_COLORS.ticketmaster, width: 2 },
          itemStyle: { color: SITE_COLORS.ticketmaster },
          areaStyle: { color: c.dark ? "rgba(2,132,199,0.12)" : "rgba(2,132,199,0.08)" },
        },
        thresholdLine(200, "Stok sınırı %200", "#0d9488"),
      ],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history, bySite, q, win, themeKey, source]);
  return <Chart option={option} height={240} emptyText="Primary fiyatı yok (futbolda ya da linki eklenmemiş ilanda Primary takip edilmez)" />;
}

/* ── 6. Stok erime hızı ─────────────────────────────────────────────── */

function StockVelocityChart({ ctx }) {
  const { bySite, q, win, themeKey, source } = ctx;
  const option = useMemo(() => {
    const total = dailyLast(column(bySite[source], 5));
    const cat = dailyLast(column(bySite[source], qtyIdx(q).count));
    if (total.length < 2 || !win) return null;
    const c = themeColors();
    const diff = (pts) => pts.slice(1).map(([t, v], i) => [t, v - pts[i][1]]);
    const totalDiff = diff(total);
    const catDiff = diff(cat);
    const y = niceExtent([...visibleValues(totalDiff, win), 0]);
    const y2 = niceExtent([...visibleValues(catDiff, win), 0]);
    const base = baseOption(c, win, { grid: { right: 48 } });
    const barColor = (p) => (p.value[1] < 0 ? "#dc2626" : "#16a34a");
    return {
      ...base,
      yAxis: [
        { ...base.yAxis, min: y.min, max: y.max, interval: y.interval, axisLabel: { ...base.yAxis.axisLabel, formatter: formatCount } },
        { ...base.yAxis, min: y2.min, max: y2.max, interval: y2.interval, splitLine: { show: false }, axisLabel: { ...base.yAxis.axisLabel, formatter: formatCount } },
      ],
      tooltip: {
        ...base.tooltip,
        formatter: (params) =>
          tooltipHtml(
            params[0]?.axisValue,
            params.map((p) => ({ name: p.seriesName, value: `${p.value[1] > 0 ? "+" : ""}${formatCount(p.value[1])}`, color: barColor(p) }))
          ),
      },
      series: [
        { type: "bar", name: "Etkinlik toplamı (günlük)", data: totalDiff, barMaxWidth: 14, itemStyle: { color: barColor, borderRadius: 2 } },
        { type: "line", name: "Kategori ilanı (günlük)", data: catDiff, yAxisIndex: 1, showSymbol: false, lineStyle: { color: c.primary, width: 1.4, type: [4, 3] }, itemStyle: { color: c.primary } },
      ],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bySite, q, win, themeKey, source]);
  return <Chart option={option} height={240} emptyText="En az iki günlük kayıt gerekiyor" />;
}

/* ── 7. Kategori primi ──────────────────────────────────────────────── */

function CategoryChart({ ctx }) {
  const { history, row, q, win, themeKey, source } = ctx;
  const option = useMemo(() => {
    const ix = qtyIdx(q);
    const lines = history.rows
      .map((r, i) => ({ r, i, pts: column(history.series[r.id]?.[source], ix.price) }))
      .filter((l) => l.pts.some(([, v]) => v != null));
    if (lines.length < 2 || !win) return null;
    const c = themeColors();
    const palette = ["#7c3aed", "#0d9488", "#d97706", "#db2777", "#2563eb", "#65a30d", "#dc2626", "#0891b2"];
    const selectedPts = column(history.series[row?.id]?.[source], ix.price);
    const values = [];
    const tips = [];
    const series = lines.map(({ r, i, pts }) => {
      const data = withGaps(pts, history.eventDate);
      const selected = r.id === row?.id;
      values.push(...visibleValues(data, win));
      tips.push({ name: r.category, color: palette[i % palette.length], points: pts, format: null });
      return {
        type: "line",
        name: r.category,
        data,
        connectNulls: false,
        showSymbol: false,
        sampling: "lttb",
        lineStyle: { width: selected ? 3.8 : 1.8, color: palette[i % palette.length] },
        itemStyle: { color: palette[i % palette.length] },
        z: selected ? 5 : 2,
      };
    });
    const y = niceExtent(values);
    const base = baseOption(c, win);
    return {
      ...base,
      yAxis: { ...base.yAxis, min: y.min, max: y.max, interval: y.interval, axisLabel: { ...base.yAxis.axisLabel, formatter: formatEur } },
      tooltip: {
        ...base.tooltip,
        formatter: (params) => {
          const ref = valueNear(selectedPts, params[0]?.axisValue, history.eventDate);
          const format = (v) => `${formatEur(v)}${ref ? ` · %${Math.round((v / ref) * 100)}` : ""}`;
          return snapshotTooltip(tips.map((x) => ({ ...x, format })), history.eventDate)(params);
        },
      },
      series,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history, row, q, win, themeKey, source]);
  return <Chart option={option} height={240} emptyText="Karşılaştırma için en az iki kategoride kayıt gerekiyor" />;
}
