import { useEffect, useState, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { apiFetch } from "../api";
import styles from "./SecondaryQueryModal.module.css";

const SALE_SITES = ["ViaGogo", "TixStock", "Vivid", "Gigsberg", "StubHub", "Ticombo"];

function formatPrice(cents, currencyCode) {
  if (cents == null) return "–";
  return `${(cents / 100).toFixed(2)} ${currencyCode || "EUR"}`;
}

function getDisplayStatus(query) {
  if (query.status === "PURCHASED") return "purchased";
  if (query.status === "FOUND") return "found";
  if (query.status === "STOPPED") return "stopped";
  if (query.status === "ERROR") return "error";
  if (query.priceExceeded && query.foundPrice != null) return "price_exceeded";
  return "finding";
}

const STATUS_LABELS = {
  finding: "Aranıyor",
  found: "Bulundu",
  stopped: "Durduruldu",
  purchased: "Alındı",
  error: "Hata",
  price_exceeded: "Fiyat Aşıldı",
};

// Available secondary sites — will be extended later
const SITE_TABS = [
  { key: "viagogo",  label: "ViaGogo" },
  { key: "stubhub",  label: "StubHub" },
  { key: "gigsberg", label: "Gigsberg" },
  { key: "vivid",    label: "Vivid" },
  { key: "ticombo",  label: "Ticombo" },
  { key: "tixstock", label: "TixStock" },
];

function PriceLineChart({ trendData }) {
  if (!trendData || trendData.length === 0) {
    return (
      <div className={styles.logsPlaceholder} style={{ border: "none", background: "none", width: "100%", flex: 1 }}>
        <p>Seçilen zaman diliminde fiyat verisi bulunamadı veya henüz kontrol yapılmadı.</p>
      </div>
    );
  }

  const prices = trendData.map((d) => (d.price != null ? d.price : d.count || 0)).filter((p) => p > 0);
  if (prices.length === 0) {
    return (
      <div className={styles.logsPlaceholder} style={{ border: "none", background: "none", width: "100%", flex: 1 }}>
        <p>Seçilen zaman diliminde fiyat verisi bulunamadı.</p>
      </div>
    );
  }

  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);
  const priceRange = maxPrice === minPrice ? Math.max(minPrice * 0.2, 10) : maxPrice - minPrice;
  const paddingY = 32;
  const paddingX = 40;

  const pointWidth = Math.max(70, 700 / Math.max(trendData.length - 1, 1));
  const svgWidth = Math.max(700, (trendData.length - 1) * pointWidth + paddingX * 2);
  const svgHeight = 160;

  const points = trendData.map((d, i) => {
    const val = d.price != null ? d.price : d.count || 0;
    const x = paddingX + i * pointWidth;
    const rawY = svgHeight - paddingY - ((val - (minPrice - priceRange * 0.1)) / (priceRange * 1.2)) * (svgHeight - paddingY * 2);
    const y = isNaN(rawY) ? svgHeight / 2 : rawY;
    return { x, y, val, label: d.label, fullLabel: d.fullLabel };
  });

  const pathD = points.reduce((acc, pt, i) => {
    return i === 0 ? `M ${pt.x} ${pt.y}` : `${acc} L ${pt.x} ${pt.y}`;
  }, "");

  const areaD = `${pathD} L ${points[points.length - 1].x} ${svgHeight - 18} L ${points[0].x} ${svgHeight - 18} Z`;

  return (
    <div className={styles.chartScrollWrapper}>
      <div style={{ padding: "12px 10px 5px 10px", minWidth: `${svgWidth}px` }}>
        <svg width={svgWidth} height={svgHeight} style={{ display: "block", overflow: "visible" }}>
          <defs>
            <linearGradient id="priceGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#a855f7" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#a855f7" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* Grid line */}
          <line x1={paddingX} y1={svgHeight - 18} x2={svgWidth - paddingX} y2={svgHeight - 18} stroke="rgba(255,255,255,0.12)" />

          {/* Area fill */}
          <path d={areaD} fill="url(#priceGradient)" />

          {/* Trend line */}
          <path d={pathD} fill="none" stroke="#c084fc" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />

          {/* Data Points */}
          {points.map((pt, idx) => (
            <g key={idx} title={`${pt.fullLabel}\nEn Ucuz Fiyat: ${pt.val.toFixed(2)} EUR`}>
              <circle cx={pt.x} cy={pt.y} r="5" fill="#a855f7" stroke="#ffffff" strokeWidth="2" />
              {/* Price text tag */}
              <text x={pt.x} y={pt.y - 10} textAnchor="middle" fill="#e9d5ff" fontSize="10.5" fontWeight="bold">
                {pt.val.toFixed(2)} €
              </text>
              {/* X-axis time label */}
              <text x={pt.x} y={svgHeight - 4} textAnchor="middle" fill="rgba(255,255,255,0.6)" fontSize="9.5" fontWeight="600">
                {pt.label}
              </text>
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}

export default function SecondaryQueryModal({ query, onClose, onRefresh }) {
  const [logs, setLogs] = useState([]);
  const [logsLoading, setLogsLoading] = useState(true);
  const [logFilter, setLogFilter] = useState("significant");
  const [activeSite, setActiveSite] = useState("viagogo");
  const [trendRange, setTrendRange] = useState("24h");
  const [trendType, setTrendType] = useState("total"); // "total", "section", or "price"
  const [isEditing, setIsEditing] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const chartScrollRef = useRef(null);

  // Scroll trend chart to the right
  useEffect(() => {
    if ((logFilter === "trend_total" || logFilter === "trend_section" || logFilter === "trend_price") && chartScrollRef.current) {
      const timer = setTimeout(() => {
        if (chartScrollRef.current) {
          chartScrollRef.current.scrollLeft = chartScrollRef.current.scrollWidth;
        }
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [logFilter, logs, logsLoading]);

  // Fetch logs when filter/site/trend changes
  useEffect(() => {
    let cancelled = false;

    async function fetchLogs() {
      setLogsLoading(true);
      try {
        let logUrl;
        if (logFilter === "trend_total" || logFilter === "trend_section" || logFilter === "trend_price") {
          let type = "total";
          if (logFilter === "trend_section") type = "section";
          if (logFilter === "trend_price") type = "price";
          logUrl = `/secondary/queries/${query.id}/trend?range=${trendRange}&type=${type}&site=${activeSite}`;
        } else {
          logUrl = `/secondary/queries/${query.id}/logs?site=${activeSite}`;
          if (logFilter === "significant") logUrl += "&filter=significant";
          else if (logFilter === "found") logUrl += "&filter=found";
        }
        const res = await apiFetch(logUrl);
        if (res.ok && !cancelled) {
          const data = await res.json();
          setLogs(data);
        }
      } catch {
        // Silently fail
      } finally {
        if (!cancelled) setLogsLoading(false);
      }
    }

    fetchLogs();
    return () => { cancelled = true; };
  }, [query.id, logFilter, activeSite, trendRange]);

  // Action handler — purchase, stop, resume, delete
  const handleAction = useCallback(async (action) => {
    setIsBusy(true);
    try {
      if (action === "purchase") {
        await apiFetch(`/secondary/queries/${query.id}/purchase`, { method: "PATCH" });
      } else if (action === "stop") {
        await apiFetch(`/secondary/queries/${query.id}/stop`, { method: "PATCH" });
      } else if (action === "resume") {
        await apiFetch(`/secondary/queries/${query.id}/resume`, { method: "PATCH" });
      } else if (action === "delete") {
        await apiFetch(`/secondary/queries/${query.id}`, { method: "DELETE" });
        onRefresh?.();
        onClose();
        return;
      }
      onRefresh?.();
    } catch (err) {
      console.error(`[secondary-modal] ${action} error:`, err.message);
    } finally {
      setIsBusy(false);
    }
  }, [query.id, onClose, onRefresh]);

  // Edit handler
  const handleEditSubmit = useCallback(async (e) => {
    e.preventDefault();
    setIsBusy(true);
    const formData = new FormData(e.target);
    const body = {
      section: formData.get("section") || "",
      minSeats: formData.get("minSeats") || "1",
      maxPrice: formData.get("maxPrice") || "",
      salePrice: formData.get("salePrice") || "",
      saleSite: formData.get("saleSite") || "",
      orderNo: formData.get("orderNo") || "",
      description: formData.get("description") || "",
    };

    try {
      const res = await apiFetch(`/secondary/queries/${query.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        setIsEditing(false);
        onRefresh?.();
      }
    } catch (err) {
      console.error("[secondary-modal] edit error:", err.message);
    } finally {
      setIsBusy(false);
    }
  }, [query.id, onRefresh]);

  const handleOverlayClick = (e) => {
    if (e.target === e.currentTarget) onClose();
  };

  const displayStatus = getDisplayStatus(query);
  const canStop = query.status === "FINDING" || query.status === "FOUND" || query.status === "ERROR";
  const canResume = query.status === "STOPPED";
  const isTrend = logFilter === "trend_total" || logFilter === "trend_section" || logFilter === "trend_price";

  return createPortal(
    <div className={styles.overlay} onClick={handleOverlayClick}>
      <div className={styles.modal}>
        {/* Header */}
        <div className={styles.modalHeader}>
          <h2 className={styles.modalTitle}>
            {query.eventName || "Unknown Event"}
          </h2>
          <button className={styles.closeBtn} onClick={onClose}>✕</button>
        </div>

        {/* Query Info or Edit Form */}
        {isEditing ? (
          <form onSubmit={handleEditSubmit} className={styles.editForm}>
            <div className={styles.editGrid}>
              <div className={styles.editField} style={{ gridColumn: "1 / -1" }}>
                <label className={styles.editLabel}>Açıklama / Not</label>
                <input
                  type="text"
                  name="description"
                  defaultValue={query.description || ""}
                  placeholder="Opsiyonel açıklama veya not"
                  className={styles.editInput}
                />
              </div>
              <div className={styles.editField}>
                <label className={styles.editLabel}>Satış Sitesi</label>
                <select
                  name="saleSite"
                  defaultValue={query.saleSite || ""}
                  className={styles.editInput}
                >
                  <option value="">Seçilmedi</option>
                  {SALE_SITES.map((site) => (
                    <option key={site} value={site}>{site}</option>
                  ))}
                </select>
              </div>
              <div className={styles.editField}>
                <label className={styles.editLabel}>Order Number</label>
                <input
                  type="text"
                  name="orderNo"
                  defaultValue={query.orderNo}
                  className={styles.editInput}
                />
              </div>
              <div className={styles.editField}>
                <label className={styles.editLabel}>Section</label>
                <input
                  type="text"
                  name="section"
                  placeholder="e.g. 101 102 103"
                  defaultValue={query.section}
                  className={styles.editInput}
                />
              </div>
              <div className={styles.editField}>
                <label className={styles.editLabel}>Min. Koltuk</label>
                <input
                  type="number"
                  name="minSeats"
                  defaultValue={query.minSeats}
                  className={styles.editInput}
                />
              </div>
              <div className={styles.editField}>
                <label className={styles.editLabel}>Max. Fiyat</label>
                <input
                  type="number"
                  name="maxPrice"
                  defaultValue={query.maxPrice ? query.maxPrice / 100 : ""}
                  className={styles.editInput}
                />
              </div>
              <div className={styles.editField}>
                <label className={styles.editLabel}>Satış Fiyatı</label>
                <input
                  type="number"
                  name="salePrice"
                  defaultValue={query.salePrice ? query.salePrice / 100 : ""}
                  className={styles.editInput}
                />
              </div>
            </div>

            <div className={styles.editActions}>
              <button type="submit" disabled={isBusy} className={styles.editSaveBtn}>
                {isBusy ? "Kaydediliyor..." : "Kaydet"}
              </button>
              <button type="button" onClick={() => setIsEditing(false)} className={styles.editCancelBtn}>
                İptal
              </button>
            </div>
          </form>
        ) : (
          <div className={styles.infoGrid}>
            {query.description && (
              <div className={styles.infoItem} style={{ gridColumn: "1 / -1" }}>
                <span className={styles.infoLabel}>Açıklama</span>
                <span className={styles.infoValue}>{query.description}</span>
              </div>
            )}
            {query.saleSite && (
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>Satış Sitesi</span>
                <span className={styles.infoValue}>{query.saleSite}</span>
              </div>
            )}
            <div className={styles.infoItem}>
              <span className={styles.infoLabel}>Order Number</span>
              <span className={styles.infoValue}>{query.orderNo || "–"}</span>
            </div>
            <div className={styles.infoItem}>
              <span className={styles.infoLabel}>Section</span>
              <span className={styles.infoValue}>
                {query.section || "Tümü (Genel)"}
              </span>
            </div>
            <div className={styles.infoItem}>
              <span className={styles.infoLabel}>Min. Koltuk</span>
              <span className={styles.infoValue}>{query.minSeats}</span>
            </div>
            <div className={styles.infoItem}>
              <span className={styles.infoLabel}>Max. Fiyat</span>
              <span className={styles.infoValue}>
                {formatPrice(query.maxPrice, "EUR")}
              </span>
            </div>
            <div className={styles.infoItem}>
              <span className={styles.infoLabel}>Satış Fiyatı</span>
              <span className={styles.infoValue}>
                {formatPrice(query.salePrice, query.saleCurrency || "EUR")}
              </span>
            </div>
            <div className={styles.infoItem}>
              <span className={styles.infoLabel}>Durum</span>
              <span className={styles.infoValue} data-status={displayStatus}>
                {STATUS_LABELS[displayStatus] || displayStatus}
                {displayStatus === "price_exceeded" &&
                  ` (${formatPrice(query.foundPrice, "EUR")})`}
                {(() => {
                  if (
                    (displayStatus === "found" || displayStatus === "price_exceeded" || displayStatus === "purchased") &&
                    query.foundPrice != null && query.salePrice != null
                  ) {
                    const pl = query.salePrice - query.foundPrice;
                    const curr = query.saleCurrency || "EUR";
                    if (pl > 0) return <span className={styles.profitGreen}> ({formatPrice(pl, curr)} kâr)</span>;
                    if (pl < 0) return <span className={styles.profitRed}> ({formatPrice(Math.abs(pl), curr)} zarar)</span>;
                    return <span className={styles.profitNeutral}> (0 {curr} kâr)</span>;
                  }
                  return null;
                })()}
              </span>
            </div>
            {query.eventDate && (
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>Tarih</span>
                <span className={styles.infoValue}>{query.eventDate}</span>
              </div>
            )}
            {query.lastCheckedAt && (
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>Son Kontrol</span>
                <span className={styles.infoValue}>
                  {new Date(query.lastCheckedAt).toLocaleString()}
                </span>
              </div>
            )}
            {query.eventUrl && (
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>Event URL</span>
                <a
                  href={query.eventUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.link}
                >
                  Etkinlik Sayfası ↗
                </a>
              </div>
            )}
          </div>
        )}

        {/* Error message */}
        {query.status === "ERROR" && query.lastErrorMessage && (
          <div className={styles.errorBox}>
            <p className={styles.errorLabel}>Hata</p>
            <p className={styles.errorText}>{query.lastErrorMessage}</p>
          </div>
        )}

        {/* Actions */}
        {!isEditing && (
          <div className={styles.actions}>
            {canStop && (
              <button
                className={styles.btnPurchase}
                disabled={isBusy}
                onClick={() => handleAction("purchase")}
              >
                Alındı
              </button>
            )}
            {canStop && (
              <button
                className={styles.btnStop}
                disabled={isBusy}
                onClick={() => handleAction("stop")}
              >
                Durdur
              </button>
            )}
            {canResume && (
              <button
                className={styles.btnResume}
                disabled={isBusy}
                onClick={() => handleAction("resume")}
              >
                Devam Et
              </button>
            )}
            <button
              className={styles.btnEdit}
              disabled={isBusy}
              onClick={() => setIsEditing(true)}
            >
              Düzenle
            </button>
            <button
              className={styles.btnDelete}
              disabled={isBusy}
              onClick={() => handleAction("delete")}
            >
              Sil
            </button>
          </div>
        )}

        {/* ═══ Logs Section ═══ */}
        <div className={styles.logsSection}>
          {/* ── Upper tier: Site tabs ── */}
          <div className={styles.siteTabsContainer}>
            {SITE_TABS.map((tab) => (
              <button
                key={tab.key}
                className={`${styles.siteTab} ${activeSite === tab.key ? styles.activeSiteTab : ""}`}
                onClick={() => setActiveSite(tab.key)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* ── Lower tier: Log filter tabs ── */}
          <div className={styles.logsHeaderContainer}>
            <div className={styles.filterTabs}>
              <button
                className={`${styles.filterTab} ${logFilter === "significant" ? styles.activeTab : ""}`}
                onClick={() => setLogFilter("significant")}
              >
                Önemli
              </button>
              <button
                className={`${styles.filterTab} ${logFilter === "found" ? styles.activeTab : ""}`}
                onClick={() => setLogFilter("found")}
              >
                Bulunanlar
              </button>
              <button
                className={`${styles.filterTab} ${logFilter === "all" ? styles.activeTab : ""}`}
                onClick={() => setLogFilter("all")}
              >
                Tümü
              </button>
              <span className={styles.filterDivider} />
              <button
                className={`${styles.filterTab} ${logFilter === "trend_total" ? styles.activeTab : ""}`}
                onClick={() => setLogFilter("trend_total")}
              >
                Bilet Trendi Toplam
              </button>
              <button
                className={`${styles.filterTab} ${logFilter === "trend_section" ? styles.activeTab : ""}`}
                onClick={() => setLogFilter("trend_section")}
              >
                Bilet Trendi Section
              </button>
              <button
                className={`${styles.filterTab} ${logFilter === "trend_price" ? styles.activeTab : ""}`}
                onClick={() => setLogFilter("trend_price")}
              >
                📈 Fiyat Grafiği
              </button>
            </div>
          </div>

          {isTrend ? (
            /* Trend Chart View */
            <div className={styles.trendViewContainer}>
              <div className={styles.trendHeader}>
                <h4 className={styles.chartTitle} style={{ margin: 0 }}>
                  {logFilter === "trend_price"
                    ? "En Ucuz Fiyat Trendi"
                    : logFilter === "trend_total"
                    ? "Toplam Bilet Trendi"
                    : "Section Bilet Trendi"}
                  {trendRange === "24h" && " (Son 24 Saat)"}
                  {trendRange === "7d" && " (Son 7 Gün)"}
                  {trendRange === "all" && " (Tüm Zamanlar)"}
                </h4>
                <div className={styles.trendRangeTabs}>
                  <button
                    className={`${styles.trendRangeTab} ${trendRange === "24h" ? styles.activeTrendRangeTab : ""}`}
                    onClick={() => setTrendRange("24h")}
                  >
                    Son 24 Saat
                  </button>
                  <button
                    className={`${styles.trendRangeTab} ${trendRange === "7d" ? styles.activeTrendRangeTab : ""}`}
                    onClick={() => setTrendRange("7d")}
                  >
                    Son 7 Gün
                  </button>
                  <button
                    className={`${styles.trendRangeTab} ${trendRange === "all" ? styles.activeTrendRangeTab : ""}`}
                    onClick={() => setTrendRange("all")}
                  >
                    Tümü
                  </button>
                </div>
              </div>

              {logsLoading ? (
                <div className={styles.logsPlaceholder} style={{ border: "none", background: "none", width: "100%", flex: 1 }}>
                  <p>Yükleniyor...</p>
                </div>
              ) : (() => {
                const trendData = (logs || []).map(item => {
                  if (!item.bucket) return null;
                  const date = new Date(item.bucket);
                  let label = "";
                  let fullLabel = "";
                  if (trendRange === "24h") {
                    const hourStr = `${date.getHours().toString().padStart(2, "0")}:00`;
                    label = hourStr;
                    const dayStr = `${date.getDate().toString().padStart(2, "0")}/${(date.getMonth() + 1).toString().padStart(2, "0")}`;
                    fullLabel = `${dayStr}/${date.getFullYear()} - ${hourStr}`;
                  } else if (trendRange === "7d") {
                    const hourStr = `${date.getHours().toString().padStart(2, "0")}:00`;
                    const dayStr = `${date.getDate().toString().padStart(2, "0")}/${(date.getMonth() + 1).toString().padStart(2, "0")}`;
                    label = `${dayStr} ${hourStr}`;
                    fullLabel = `${dayStr}/${date.getFullYear()} - ${hourStr}`;
                  } else {
                    const dayStr = `${date.getDate().toString().padStart(2, "0")}/${(date.getMonth() + 1).toString().padStart(2, "0")}`;
                    label = dayStr;
                    fullLabel = `${dayStr}/${date.getFullYear()}`;
                  }
                  return { label, fullLabel, count: item.count || 0, price: item.price != null ? item.price : item.count, time: date.getTime() };
                }).filter(Boolean);

                if (trendData.length === 0) {
                  return (
                    <div className={styles.logsPlaceholder} style={{ border: "none", background: "none", width: "100%", flex: 1 }}>
                      <p>Seçilen zaman diliminde veri bulunamadı veya henüz kontrol yapılmadı.</p>
                    </div>
                  );
                }

                if (logFilter === "trend_price") {
                  return <PriceLineChart trendData={trendData} />;
                }

                const maxCount = Math.max(...trendData.map(h => h.count), 1);
                const containerMinWidth = Math.max(720, trendData.length * 28);

                return (
                  <div className={styles.chartScrollWrapper} ref={chartScrollRef}>
                    <div className={styles.chartContainer} style={{ height: "135px", padding: "10px 10px", minWidth: `${containerMinWidth}px`, justifyContent: "space-around" }}>
                      {trendData.map((data, idx) => {
                        const percentHeight = Math.max((data.count / maxCount) * 100, 4);
                        return (
                          <div key={idx} className={styles.chartBarWrapper} title={`${data.fullLabel}\nBilet: ${data.count}`}>
                            <div className={styles.chartBarValue} style={{ fontSize: "10px" }}>{data.count}</div>
                            <div className={styles.chartBarContainer} style={{ width: "16px", borderRadius: "8px" }}>
                              <div
                                className={styles.chartBar}
                                style={{
                                  height: `${percentHeight}%`,
                                  backgroundColor: data.count > 0 ? "#10b981" : "rgba(255,255,255,0.12)",
                                  boxShadow: data.count > 0 ? "0 0 10px rgba(16, 185, 129, 0.65)" : "none",
                                  borderRadius: "8px",
                                }}
                              />
                            </div>
                            <div className={styles.chartBarLabel} style={{ fontSize: "9px", marginTop: "6px" }}>{data.label}</div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>
          ) : (
            /* Traditional Logs Table View */
            <div className={styles.logsContent}>
              {logsLoading ? (
                <div className={styles.logsPlaceholder}>
                  <p>Yükleniyor...</p>
                </div>
              ) : logs.length === 0 ? (
                <div className={styles.logsPlaceholder}>
                  <p>İlk kontrol bekleniyor veya parametre eşleşen log bulunamadı...</p>
                </div>
              ) : (
                <div className={styles.logsTable}>
                  <table>
                    <thead>
                      <tr>
                        <th>Zaman</th>
                        <th>Durum</th>
                        <th>Fiyat</th>
                        <th>Bulunan Bölüm</th>
                        <th>Mevcut</th>
                        <th>Bilet Sayısı</th>
                        <th>Hata</th>
                      </tr>
                    </thead>
                    <tbody>
                      {logs.map((log) => {
                        const logDisplayStatus = getDisplayStatus(log);
                        const rowStatus = STATUS_LABELS[logDisplayStatus] || logDisplayStatus;
                        const rowClass = logDisplayStatus === "price_exceeded" ? styles.logRowPriceExceeded : "";

                        return (
                          <tr key={log.id} className={rowClass}>
                            <td>{new Date(log.checkedAt).toLocaleString()}</td>
                            <td>{rowStatus}</td>
                            <td>{formatPrice(log.foundPrice, "EUR")}</td>
                            <td style={{ fontWeight: 600 }}>{log.foundSection || "–"}</td>
                            <td>{log.isAvailable ? "Evet" : "Hayır"}</td>
                            <td style={{ fontWeight: 700 }}>
                              {log.placesCount != null ? log.placesCount : "–"}
                            </td>
                            <td className={styles.logError}>
                              {log.errorMessage || "–"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
