import { useEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import { useFetcher } from "react-router-dom";
import { apiFetch } from "../api";
import MobileQueryModal from "../Shared/MobileQueryModal";
import styles from "./PrimaryQueryModal.module.css";

const DOMAIN_CURRENCY = { DE: "EUR", UK: "GBP", ES: "EUR", NL: "EUR", PL: "PLN", BE: "EUR", SE: "SEK", CH: "CHF", AT: "EUR", DK: "DKK", CZ: "CZK", MX: "MXN", AU: "AUD", AE: "AED", FI: "EUR", SG: "SGD", FR: "EUR", FIFA: "USD", IT: "EUR", ANDRE: "EUR", HU: "HUF", FEVER: "EUR" };
const CURRENCY_OPTIONS = [{ code: "EUR" }, { code: "GBP" }, { code: "USD" }, { code: "MXN" }, { code: "HUF" }];
const SALE_SITES = ["ViaGogo", "TixStock", "Vivid", "Gigsberg", "StubHub", "Ticombo", "HelloTickets", "LFT"];
const SEAT_COUNT_DOMAINS = ["FR", "BE", "CH", "AT", "DK", "CZ", "AE", "FI", "SG", "DE", "ES", "NL", "PL", "SE", "UK", "MX", "AU", "FIFA", "IT", "ANDRE", "HU", "FEVER"];

function formatPrice(cents, currencyCode) {
  if (cents == null) return "–";
  return `${(cents / 100).toFixed(2)} ${currencyCode || "EUR"}`;
}

function formatDisplayDate(dateStr) {
  if (!dateStr) return "";
  try {
    const str = String(dateStr).trim();
    if (/^\d{1,2}\.\d{1,2}\.\d{4}/.test(str)) {
      return str.split(" - ")[0];
    }
    const d = new Date(str);
    if (!isNaN(d.getTime())) {
      const day = String(d.getDate()).padStart(2, "0");
      const month = String(d.getMonth() + 1).padStart(2, "0");
      const year = d.getFullYear();
      return `${day}.${month}.${year}`;
    }
    return str;
  } catch {
    return dateStr;
  }
}

// Derive display status from backend fields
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

function CopyIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function TrendingUpIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="23 6 13.5 15.5 8.5 10.5 1 18" />
      <polyline points="17 6 23 6 23 12" />
    </svg>
  );
}

function PriceLineChart({ trendData, currency = "EUR" }) {
  if (!trendData || trendData.length === 0) {
    return (
      <div className={styles.logsPlaceholder}>
        <p>Seçilen zaman diliminde fiyat verisi bulunamadı veya henüz kontrol yapılmadı.</p>
      </div>
    );
  }

  const prices = trendData.map((d) => (d.price != null ? d.price : d.count || 0)).filter((p) => p > 0);
  if (prices.length === 0) {
    return (
      <div className={styles.logsPlaceholder}>
        <p>Seçilen zaman diliminde fiyat verisi bulunamadı.</p>
      </div>
    );
  }

  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);
  const priceRange = maxPrice === minPrice ? Math.max(minPrice * 0.2, 10) : maxPrice - minPrice;
  const paddingY = 28;
  const paddingX = 36;

  const pointWidth = Math.max(65, 660 / Math.max(trendData.length - 1, 1));
  const svgWidth = Math.max(660, (trendData.length - 1) * pointWidth + paddingX * 2);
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
      <div style={{ padding: "10px 8px 4px", minWidth: `${svgWidth}px` }}>
        <svg width={svgWidth} height={svgHeight} style={{ display: "block", overflow: "visible" }}>
          <defs>
            <linearGradient id="priceGradientPrim" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.4" />
              <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          <line x1={paddingX} y1={svgHeight - 18} x2={svgWidth - paddingX} y2={svgHeight - 18} stroke="rgba(255,255,255,0.12)" />
          <path d={areaD} fill="url(#priceGradientPrim)" />
          <path d={pathD} fill="none" stroke="#60a5fa" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />

          {points.map((pt, idx) => (
            <g key={idx} title={`${pt.fullLabel}\nEn Ucuz Fiyat: ${pt.val.toFixed(2)} ${currency}`}>
              <circle cx={pt.x} cy={pt.y} r="4.5" fill="#3b82f6" stroke="#ffffff" strokeWidth="2" />
              <text x={pt.x} y={pt.y - 8} textAnchor="middle" fill="#93c5fd" fontSize="10" fontWeight="bold">
                {pt.val.toFixed(2)} {currency}
              </text>
              <text x={pt.x} y={svgHeight - 4} textAnchor="middle" fill="rgba(255,255,255,0.6)" fontSize="9" fontWeight="600">
                {pt.label}
              </text>
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}

export default function QueryModal({ query, onClose }) {
  const fetcher = useFetcher();
  const [logs, setLogs] = useState([]);
  const [logsLoading, setLogsLoading] = useState(true);
  const [logFilter, setLogFilter] = useState("significant");
  const [isEditing, setIsEditing] = useState(false);
  const [trendRange, setTrendRange] = useState("24h");
  const [copiedOrder, setCopiedOrder] = useState(false);
  const chartScrollRef = useRef(null);

  const handleCopyOrderNo = (orderNo) => {
    if (!orderNo) return;
    const cleanOrderNo = String(orderNo).replace(/^#/, "").trim();
    navigator.clipboard.writeText(cleanOrderNo);
    setCopiedOrder(true);
    setTimeout(() => setCopiedOrder(false), 1500);
  };

  // Automatically scroll the trend chart to the far right so the latest hours are visible first
  useEffect(() => {
    if ((logFilter === "trend" || logFilter === "trend_price") && chartScrollRef.current) {
      const timer = setTimeout(() => {
        if (chartScrollRef.current) {
          chartScrollRef.current.scrollLeft = chartScrollRef.current.scrollWidth;
        }
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [logFilter, logs, logsLoading]);

  // Close modal or stop edit mode after action completes
  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.edited) {
      setIsEditing(false);
    }
  }, [fetcher.state, fetcher.data]);

  // Fetch logs lazily when modal opens or showAllLogs changes
  useEffect(() => {
    let cancelled = false;

    async function fetchLogs() {
      setLogsLoading(true);
      try {
        let logUrl = `/queries/${query.id}/logs`;
        if (logFilter === "significant") {
          logUrl += "?filter=significant";
        } else if (logFilter === "found") {
          logUrl += "?filter=found";
        } else if (logFilter === "trend") {
          logUrl = `/queries/${query.id}/trend?range=${trendRange}&type=places`;
        } else if (logFilter === "trend_price") {
          logUrl = `/queries/${query.id}/trend?range=${trendRange}&type=price`;
        }
        const res = await apiFetch(logUrl);
        if (res.ok && !cancelled) {
          const data = await res.json();
          setLogs(data);
        }
      } catch {
        // Silently fail — logs are non-critical
      } finally {
        if (!cancelled) setLogsLoading(false);
      }
    }

    fetchLogs();
    return () => {
      cancelled = true;
    };
  }, [query.id, logFilter, trendRange]);

  // Close modal after delete completes
  useEffect(() => {
    if (fetcher.data?.deleted) {
      onClose();
    }
  }, [fetcher.data, onClose]);

  const isBusy = fetcher.state !== "idle";
  const canStop = query.status === "FINDING" || query.status === "FOUND" || query.status === "ERROR";
  const canResume = query.status === "STOPPED";

  const handleOverlayClick = (e) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  const displayStatus = getDisplayStatus(query);
  const queryCurrency = query.priceCurrency || DOMAIN_CURRENCY[query.domain] || "EUR";
  const formattedEventDate = formatDisplayDate(query.eventDate);
  const latestPlaceCount = logs && logs.length > 0 ? logs[0]?.placesCount : null;

  // Profit / loss calculation
  const { profitLoss, profitLossCurrency } = query;
  const hasProfitLoss =
    (displayStatus === "found" || displayStatus === "price_exceeded" || displayStatus === "purchased") &&
    query.foundPrice != null &&
    query.salePrice != null;

  const [isMobile, setIsMobile] = useState(() => typeof window !== "undefined" && window.innerWidth <= 768);

  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  const handleMobileAction = (action) => {
    const formData = new FormData();
    formData.append("_action", action);
    formData.append("queryId", query.id);
    fetcher.submit(formData, { method: "POST" });
  };

  const handleMobileEditSubmit = (editData) => {
    const formData = new FormData();
    formData.append("_action", "edit");
    formData.append("queryId", query.id);
    Object.entries(editData).forEach(([key, val]) => {
      formData.append(key, val);
    });
    fetcher.submit(formData, { method: "POST" });
  };

  if (isMobile) {
    return (
      <MobileQueryModal
        query={query}
        isSecondary={false}
        onClose={onClose}
        logs={logs}
        logsLoading={logsLoading}
        logFilter={logFilter}
        onLogFilterChange={setLogFilter}
        trendRange={trendRange}
        onTrendRangeChange={setTrendRange}
        onAction={handleMobileAction}
        onEditSubmit={handleMobileEditSubmit}
        isBusy={isBusy}
      />
    );
  }

  return createPortal(
    <div className={styles.overlay} onClick={handleOverlayClick}>
      <div className={styles.modal}>
        
        {/* ═════════════════════════════════════════════════════════
           LEFT COLUMN — Summary, Status Card & Actions
           ═════════════════════════════════════════════════════════ */}
        <div className={styles.leftColumn}>
          <div className={styles.leftHeaderContainer}>
            <div className={styles.categoryLabel}>Takip Sorgusu</div>
            <h2 className={styles.eventTitle}>{query.eventName || "Unknown Event"}</h2>
            
            <div className={styles.badgeRow}>
              {query.domain && (
                <span className={`${styles.badge} ${styles.domainBadge}`}>
                  {query.domain}
                </span>
              )}
              {formattedEventDate && (
                <span className={styles.badge}>
                  {formattedEventDate}
                </span>
              )}
              {query.orderNo && (
                <button
                  type="button"
                  className={`${styles.badge} ${styles.orderBadge} ${copiedOrder ? styles.copiedBadge : ""}`}
                  onClick={() => handleCopyOrderNo(query.orderNo)}
                  title="Sipariş numarasını kopyalamak için tıklayın"
                >
                  {copiedOrder ? (
                    <>
                      <CheckIcon />
                      <span>Kopyalandı!</span>
                    </>
                  ) : (
                    <>
                      <CopyIcon />
                      <span>#{query.orderNo}</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Status Card */}
          <div className={styles.statusCard} data-status={displayStatus}>
            <span className={styles.statusCardLabel}>Durum</span>
            <div className={styles.statusCardValueRow}>
              <span className={styles.statusDot}>●</span>
              <span className={styles.statusText}>
                {STATUS_LABELS[displayStatus] || displayStatus}
              </span>
            </div>
            {hasProfitLoss && profitLoss != null && profitLossCurrency && (
              <div className={styles.statusProfitText}>
                {profitLoss > 0 && (
                  <span className={styles.profitGreen}>
                    +{formatPrice(profitLoss, profitLossCurrency)} kâr
                  </span>
                )}
                {profitLoss < 0 && (
                  <span className={styles.profitRed}>
                    -{formatPrice(Math.abs(profitLoss), profitLossCurrency)} zarar
                  </span>
                )}
                {profitLoss === 0 && (
                  <span className={styles.profitNeutral}>
                    0 {profitLossCurrency} kâr
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Key-Value Details */}
          <div className={styles.infoList}>
            {query.description && (
              <div className={styles.infoRow}>
                <span className={styles.infoKey}>Açıklama</span>
                <span className={styles.infoVal}>{query.description}</span>
              </div>
            )}
            {query.saleSite && (
              <div className={styles.infoRow}>
                <span className={styles.infoKey}>Satış Sitesi</span>
                <span className={styles.infoVal}>{query.saleSite}</span>
              </div>
            )}
            <div className={styles.infoRow}>
              <span className={styles.infoKey}>Order Number</span>
              <span
                className={`${styles.infoVal} ${styles.copyableVal}`}
                onClick={() => handleCopyOrderNo(query.orderNo)}
                title="Kopyalamak için tıklayın"
              >
                {query.orderNo || "–"}
              </span>
            </div>
            <div className={styles.infoRow}>
              <span className={styles.infoKey}>Domain</span>
              <span className={styles.infoVal}>{query.domain}</span>
            </div>
            <div className={styles.infoRow}>
              <span className={styles.infoKey}>Section</span>
              <span className={styles.infoVal}>{query.section || "Tümü (Genel)"}</span>
            </div>
            <div className={styles.infoRow}>
              <span className={styles.infoKey}>Min. Koltuk</span>
              <span className={styles.infoVal}>{query.minSeats}</span>
            </div>
            <div className={styles.infoRow}>
              <span className={styles.infoKey}>Max. Fiyat</span>
              <span className={styles.infoVal}>
                {formatPrice(query.maxPrice, queryCurrency)}
              </span>
            </div>
            <div className={styles.infoRow}>
              <span className={styles.infoKey}>Satış Fiyatı</span>
              <span className={styles.infoVal}>
                {formatPrice(query.salePrice, query.salePriceCurrency || "EUR")}
                {query.salePriceInEUR != null && (query.salePriceCurrency || "EUR") !== "EUR" && (
                  <> ({formatPrice(query.salePriceInEUR, "EUR")})</>
                )}
              </span>
            </div>
            {query.lastCheckedAt && (
              <div className={styles.infoRow}>
                <span className={styles.infoKey}>Son Kontrol</span>
                <span className={styles.infoVal}>
                  {new Date(query.lastCheckedAt).toLocaleString()}
                </span>
              </div>
            )}
            {query.eventUrl && (
              <div className={styles.infoRow}>
                <span className={styles.infoKey}>Event URL</span>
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

          {query.seanceDate && (
            <div className={styles.seanceBox}>
              <span className={styles.seanceLabel}>Seçilen Seans (TM FR)</span>
              <span className={styles.seanceValue}>{query.seanceDate}</span>
            </div>
          )}

          {/* Left Actions Bottom Area */}
          <div className={styles.leftActionPane}>
            {!isEditing ? (
              <>
                {canStop && (
                  <fetcher.Form method="POST">
                    <input type="hidden" name="_action" value="purchase" />
                    <input type="hidden" name="queryId" value={query.id} />
                    <button
                      type="submit"
                      className={styles.btnPurchaseLarge}
                      disabled={isBusy}
                    >
                      <span>✓</span>
                      <span>Alındı olarak işaretle</span>
                    </button>
                  </fetcher.Form>
                )}

                <div className={styles.actionRow}>
                  {canStop && (
                    <fetcher.Form method="POST" style={{ flex: 1 }}>
                      <input type="hidden" name="_action" value="stop" />
                      <input type="hidden" name="queryId" value={query.id} />
                      <button
                        type="submit"
                        className={`${styles.btnSecondaryAction} ${styles.btnStop}`}
                        disabled={isBusy}
                        style={{ width: "100%" }}
                      >
                        Durdur
                      </button>
                    </fetcher.Form>
                  )}
                  {canResume && (
                    <fetcher.Form method="POST" style={{ flex: 1 }}>
                      <input type="hidden" name="_action" value="resume" />
                      <input type="hidden" name="queryId" value={query.id} />
                      <button
                        type="submit"
                        className={`${styles.btnSecondaryAction} ${styles.btnResume}`}
                        disabled={isBusy}
                        style={{ width: "100%" }}
                      >
                        Devam Et
                      </button>
                    </fetcher.Form>
                  )}
                  <button
                    type="button"
                    className={`${styles.btnSecondaryAction} ${styles.btnEditMode}`}
                    disabled={isBusy}
                    onClick={() => setIsEditing(true)}
                  >
                    Düzenle
                  </button>
                </div>

                <fetcher.Form method="POST" style={{ textAlign: "center", marginTop: "2px" }}>
                  <input type="hidden" name="_action" value="delete" />
                  <input type="hidden" name="queryId" value={query.id} />
                  <button
                    type="submit"
                    className={styles.btnDeleteLink}
                    disabled={isBusy}
                  >
                    Sorguyu Sil
                  </button>
                </fetcher.Form>
              </>
            ) : (
              <div className={styles.editingNoticeBox}>
                <div className={styles.editingNoticeTitle}>● Düzenleme Modu Açık</div>
                <div className={styles.editingNoticeSub}>Sağ taraftaki formu kaydedince loglar geri gelir.</div>
              </div>
            )}
          </div>
        </div>

        {/* ═════════════════════════════════════════════════════════
           RIGHT COLUMN — Logs / Trend or Edit Form
           ═════════════════════════════════════════════════════════ */}
        <div className={styles.rightColumn}>
          {isEditing ? (
            /* ── Edit Form View ───────────────────────────────── */
            <fetcher.Form method="POST" className={styles.editForm}>
              <input type="hidden" name="_action" value="edit" />
              <input type="hidden" name="queryId" value={query.id} />

              <div className={styles.rightHeader}>
                <div className={styles.rightHeaderLeft}>
                  <span className={styles.rightHeaderTitle}>Sorguyu Düzenle</span>
                  <span className={styles.rightHeaderSub}>Parametreler</span>
                </div>
                <button type="button" className={styles.closeBtn} onClick={onClose}>✕</button>
              </div>

              <div className={styles.editFormContent}>
                <div className={styles.editGrid}>
                  <div className={styles.editField} style={{ gridColumn: '1 / -1' }}>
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
                    <div className={styles.currencyInputGroup}>
                      <input
                        type="number"
                        name="salePrice"
                        defaultValue={query.salePrice ? query.salePrice / 100 : ""}
                        className={`${styles.editInput} ${styles.currencyAmountInput}`}
                      />
                      <select
                        name="salePriceCurrency"
                        defaultValue={query.salePriceCurrency || "EUR"}
                        className={`${styles.editInput} ${styles.currencySelect}`}
                      >
                        {CURRENCY_OPTIONS.map((c) => (
                          <option key={c.code} value={c.code}>{c.code}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                <div className={styles.readonlyNotice}>
                  <strong>DEĞİŞMEZ:</strong> Domain ({query.domain}) • Etkinlik adı • Seçilen seans • Tarih — bu alanlar sorgu oluşturulurken belirlenir.
                </div>
              </div>

              <div className={styles.editFooter}>
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className={styles.editCancelBtn}
                >
                  İptal
                </button>
                <button
                  type="submit"
                  disabled={isBusy}
                  className={styles.editSaveBtn}
                >
                  {isBusy ? "Kaydediliyor..." : "Kaydet"}
                </button>
              </div>
            </fetcher.Form>
          ) : (
            /* ── Logs & Trends View ────────────────────────────── */
            <>
              <div className={styles.rightHeader}>
                <div className={styles.rightHeaderLeft}>
                  <span className={styles.rightHeaderTitle}>Kayıtlar</span>
                  {latestPlaceCount != null && (
                    <span className={styles.rightHeaderSub}>• {latestPlaceCount} Bilet Mevcut</span>
                  )}
                </div>
                <button type="button" className={styles.closeBtn} onClick={onClose}>✕</button>
              </div>

              <div className={styles.tabsBar}>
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
                  {SEAT_COUNT_DOMAINS.includes(query.domain) && (
                    <button
                      className={`${styles.filterTab} ${logFilter === "trend" ? styles.activeTab : ""}`}
                      onClick={() => setLogFilter("trend")}
                    >
                      Bilet Trendi
                    </button>
                  )}
                  <button
                    className={`${styles.filterTab} ${logFilter === "trend_price" ? styles.activeTab : ""}`}
                    onClick={() => setLogFilter("trend_price")}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                      <TrendingUpIcon />
                      <span>Fiyat Grafiği</span>
                    </span>
                  </button>
                </div>
              </div>

              <div className={styles.rightContent}>
                {logFilter === "trend_price" ? (
                  /* Price Line Chart View */
                  <div className={styles.trendViewContainer}>
                    <div className={styles.trendHeader}>
                      <h4 className={styles.chartTitle} style={{ margin: 0 }}>
                        En Düşük Bilet Fiyatı Trendi ({query.domain || "TM"})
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
                      <div className={styles.logsPlaceholder}>
                        <p>Fiyat verileri yükleniyor...</p>
                      </div>
                    ) : (
                      <PriceLineChart trendData={logs} currency={queryCurrency} />
                    )}
                  </div>
                ) : logFilter === "trend" ? (
                  /* Spacious Graphical Ticket Count Trend View */
                  <div className={styles.trendViewContainer}>
                    <div className={styles.trendHeader}>
                      <h4 className={styles.chartTitle} style={{ margin: 0 }}>
                        {trendRange === "24h" && "Müsait Bilet Sayısı Trendi (Son 24 Saat)"}
                        {trendRange === "7d" && "Müsait Bilet Sayısı Trendi (Son 7 Gün)"}
                        {trendRange === "all" && "Müsait Bilet Sayısı Trendi (Tüm Zamanlar)"}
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
                      <div className={styles.logsPlaceholder}>
                        <p>Yükleniyor...</p>
                      </div>
                    ) : (() => {
                      const trendData = (logs || []).map(item => {
                        if (!item.bucket) return null;
                        const date = new Date(item.bucket);
                        let label = "";
                        let fullLabel = "";
                        if (trendRange === "24h") {
                          const hourStr = `${date.getHours().toString().padStart(2, '0')}:00`;
                          label = hourStr;
                          const dayStr = `${date.getDate().toString().padStart(2, '0')}/${(date.getMonth() + 1).toString().padStart(2, '0')}`;
                          fullLabel = `${dayStr}/${date.getFullYear()} - ${hourStr}`;
                        } else if (trendRange === "7d") {
                          const hourStr = `${date.getHours().toString().padStart(2, '0')}:00`;
                          const dayStr = `${date.getDate().toString().padStart(2, '0')}/${(date.getMonth() + 1).toString().padStart(2, '0')}`;
                          label = `${dayStr} ${hourStr}`;
                          fullLabel = `${dayStr}/${date.getFullYear()} - ${hourStr}`;
                        } else {
                          const dayStr = `${date.getDate().toString().padStart(2, '0')}/${(date.getMonth() + 1).toString().padStart(2, '0')}`;
                          label = dayStr;
                          fullLabel = `${dayStr}/${date.getFullYear()}`;
                        }
                        return {
                          label,
                          fullLabel,
                          count: item.count || 0,
                          time: date.getTime()
                        };
                      }).filter(Boolean);

                      if (trendData.length === 0) {
                        return (
                          <div className={styles.logsPlaceholder}>
                            <p>Seçilen zaman diliminde bilet sayısı verisi bulunamadı veya henüz kontrol yapılmadı.</p>
                          </div>
                        );
                      }

                      const maxCount = Math.max(...trendData.map(h => h.count), 1);
                      const containerMinWidth = Math.max(680, trendData.length * 28);

                      return (
                        <div className={styles.chartScrollWrapper} ref={chartScrollRef}>
                          <div className={styles.chartContainer} style={{ minWidth: `${containerMinWidth}px` }}>
                            {trendData.map((data, idx) => {
                              const percentHeight = Math.max((data.count / maxCount) * 100, 4);
                              return (
                                <div key={idx} className={styles.chartBarWrapper} title={`${data.fullLabel}\nMüsait Bilet: ${data.count}`}>
                                  <div className={styles.chartBarValue}>{data.count}</div>
                                  <div className={styles.chartBarContainer}>
                                    <div
                                      className={styles.chartBar}
                                      style={{
                                        height: `${percentHeight}%`,
                                        backgroundColor: data.count > 0 ? "#10b981" : "rgba(255,255,255,0.12)",
                                        boxShadow: data.count > 0 ? "0 0 10px rgba(16, 185, 129, 0.65)" : "none",
                                        borderRadius: "6px"
                                      }}
                                    />
                                  </div>
                                  <div className={styles.chartBarLabel}>{data.label}</div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                ) : (
                  /* Logs Table */
                  logsLoading ? (
                    <div className={styles.logsPlaceholder}>
                      <p>Yükleniyor...</p>
                    </div>
                  ) : logs.length === 0 ? (
                    <div className={styles.logsPlaceholder}>
                      <p>İlk kontrol bekleniyor veya parametre eşleşen log bulunamadı...</p>
                    </div>
                  ) : (
                    <table className={styles.logsTable}>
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
                              <td>
                                <span className={styles.logStatusPill} data-status={logDisplayStatus}>
                                  <span>●</span>
                                  <span>{rowStatus}</span>
                                </span>
                              </td>
                              <td style={{ fontWeight: 600 }}>
                                {formatPrice(log.foundPrice, queryCurrency)}
                              </td>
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
                  )
                )}
              </div>
            </>
          )}
        </div>

      </div>
    </div>,
    document.body,
  );
}
