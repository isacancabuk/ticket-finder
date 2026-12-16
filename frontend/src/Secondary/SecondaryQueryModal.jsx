import { useEffect, useState, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { apiFetch } from "../api";
import MobileQueryModal from "../Shared/MobileQueryModal";
import styles from "./SecondaryQueryModal.module.css";
import { toStubhubRedirectUrl } from "./utils/urlHelpers";

const SALE_SITES = ["ViaGogo", "TixStock", "Vivid", "Gigsberg", "StubHub", "Ticombo", "HelloTickets", "LFT"];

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

function getDisplayStatus(query) {
  if (query.status === "PURCHASED") return "purchased";
  if (query.status === "STOPPED") return "stopped";
  if (query.status === "ERROR") return "error";
  if (query.priceExceeded && query.foundPrice != null) return "price_exceeded";
  if (query.status === "FOUND" || query.isAvailable) return "found";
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

// Secondary sites
const SITE_TABS = [
  { key: "viagogo",  label: "ViaGogo" },
  { key: "stubhub",  label: "StubHub" },
  { key: "gigsberg", label: "Gigsberg" },
  { key: "vivid",    label: "Vivid" },
  { key: "ticombo",  label: "Ticombo" },
  { key: "tixstock", label: "TixStock" },
];

function getDisplaySection(query, activeSite) {
  if (activeSite === "stubhub" && query.stubhubSection) return query.stubhubSection;
  if (activeSite === "gigsberg" && query.gigsbergSection) return query.gigsbergSection;
  if (activeSite === "vivid" && query.vividSection) return query.vividSection;
  if (activeSite === "ticombo" && query.ticomboSection) return query.ticomboSection;
  if (activeSite === "tixstock" && query.tixstockSection) return query.tixstockSection;
  if (activeSite === "viagogo" && query.section) return query.section;

  // Fallback
  return (
    query.stubhubSection ||
    query.section ||
    query.gigsbergSection ||
    query.vividSection ||
    query.ticomboSection ||
    query.tixstockSection ||
    ""
  );
}

function sanitizeTicomboUrl(url) {
  if (!url || typeof url !== "string") return url;
  if (!url.includes("ticombo.com")) return url;
  const uuidMatch = url.match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i);
  if (!uuidMatch) return url;
  const cleanPath = url.split("?")[0].replace(/^https?:\/\/[^\/]+/, "");
  const segments = cleanPath.split("/").filter(Boolean);
  if (segments.length === 4 && segments[1]?.endsWith("-tickets") && !segments[2]?.endsWith("-tickets")) {
    const lang = segments[0] || "en";
    return `https://www.ticombo.com/${lang}/discover/event/${uuidMatch[1]}?quantity=0`;
  }
  return url;
}

function getDisplayEventUrl(query, activeSite) {
  if (activeSite === "stubhub" && query.stubhubEventUrl) return { url: query.stubhubEventUrl, label: "StubHub Sayfası ↗" };
  if (activeSite === "gigsberg" && query.gigsbergEventUrl) return { url: query.gigsbergEventUrl, label: "Gigsberg Sayfası ↗" };
  if (activeSite === "vivid" && query.vividEventUrl) return { url: query.vividEventUrl, label: "Vivid Sayfası ↗" };
  if (activeSite === "ticombo" && query.ticomboEventUrl) return { url: sanitizeTicomboUrl(query.ticomboEventUrl), label: "Ticombo Sayfası ↗" };
  if (activeSite === "tixstock" && query.tixstockEventUrl) return { url: query.tixstockEventUrl, label: "TixStock Sayfası ↗" };
  if (activeSite === "viagogo" && query.eventUrl) return { url: toStubhubRedirectUrl(query.eventUrl, query.minSeats), label: "ViaGogo Sayfası ↗" };

  // Fallback to any present site URL
  if (query.stubhubEventUrl) return { url: query.stubhubEventUrl, label: "StubHub Sayfası ↗" };
  if (query.eventUrl) return { url: toStubhubRedirectUrl(query.eventUrl, query.minSeats), label: "ViaGogo Sayfası ↗" };
  if (query.gigsbergEventUrl) return { url: query.gigsbergEventUrl, label: "Gigsberg Sayfası ↗" };
  if (query.vividEventUrl) return { url: query.vividEventUrl, label: "Vivid Sayfası ↗" };
  if (query.ticomboEventUrl) return { url: sanitizeTicomboUrl(query.ticomboEventUrl), label: "Ticombo Sayfası ↗" };
  if (query.tixstockEventUrl) return { url: query.tixstockEventUrl, label: "TixStock Sayfası ↗" };

  return null;
}

function PriceLineChart({ trendData }) {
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
            <linearGradient id="priceGradientSec" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#a855f7" stopOpacity="0.4" />
              <stop offset="100%" stopColor="#a855f7" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          <line x1={paddingX} y1={svgHeight - 18} x2={svgWidth - paddingX} y2={svgHeight - 18} stroke="rgba(255,255,255,0.12)" />
          <path d={areaD} fill="url(#priceGradientSec)" />
          <path d={pathD} fill="none" stroke="#c084fc" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />

          {points.map((pt, idx) => (
            <g key={idx} title={`${pt.fullLabel}\nEn Ucuz Fiyat: ${pt.val.toFixed(2)} EUR`}>
              <circle cx={pt.x} cy={pt.y} r="4.5" fill="#a855f7" stroke="#ffffff" strokeWidth="2" />
              <text x={pt.x} y={pt.y - 8} textAnchor="middle" fill="#e9d5ff" fontSize="10" fontWeight="bold">
                {pt.val.toFixed(2)} €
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

export default function SecondaryQueryModal({ query, onClose, onRefresh }) {
  const [logs, setLogs] = useState([]);
  const [logsLoading, setLogsLoading] = useState(true);
  const [logFilter, setLogFilter] = useState("significant");
  const [activeSite, setActiveSite] = useState(() => {
    if (query.bestSite) return query.bestSite;
    if (query.stubhubEventUrl && !query.eventUrl) return "stubhub";
    if (query.gigsbergEventUrl && !query.eventUrl) return "gigsberg";
    if (query.vividEventUrl && !query.eventUrl) return "vivid";
    if (query.ticomboEventUrl && !query.eventUrl) return "ticombo";
    if (query.tixstockEventUrl && !query.eventUrl) return "tixstock";
    return "viagogo";
  });
  const [trendRange, setTrendRange] = useState("24h");
  const [isEditing, setIsEditing] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [copiedOrder, setCopiedOrder] = useState(false);
  const chartScrollRef = useRef(null);

  const displaySection = (() => {
    if (activeSite === "stubhub") return query.stubhubSection || query.section;
    if (activeSite === "gigsberg") return query.gigsbergSection || query.section;
    if (activeSite === "vivid") return query.vividSection || query.section;
    if (activeSite === "ticombo") return query.ticomboSection || query.section;
    if (activeSite === "tixstock") return query.tixstockSection || query.section;
    return query.section || query.gigsbergSection || query.stubhubSection || query.vividSection || query.ticomboSection || query.tixstockSection;
  })();

  const handleCopyOrderNo = (orderNo) => {
    if (!orderNo) return;
    const cleanOrderNo = String(orderNo).replace(/^#/, "").trim();
    navigator.clipboard.writeText(cleanOrderNo);
    setCopiedOrder(true);
    setTimeout(() => setCopiedOrder(false), 1500);
  };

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
        if (logFilter === "trend" || logFilter === "trend_total" || logFilter === "trend_section" || logFilter === "trend_price") {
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

  // Profit / Loss
  const pl = query.salePrice != null && query.foundPrice != null ? query.salePrice - query.foundPrice : null;
  const curr = query.saleCurrency || "EUR";

  // Match count from logs
  const latestPlaceCount = logs && logs.length > 0 ? logs[0]?.placesCount : null;
  const formattedEventDate = formatDisplayDate(query.eventDate);
  const displayEventLink = getDisplayEventUrl(query, activeSite);

  // Dynamic section and event URL matching active site / query overrides
  const [isMobile, setIsMobile] = useState(() => typeof window !== "undefined" && window.innerWidth <= 768);

  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  if (isMobile) {
    return (
      <MobileQueryModal
        query={query}
        isSecondary={true}
        onClose={onClose}
        onRefresh={onRefresh}
        logs={logs}
        logsLoading={logsLoading}
        logFilter={logFilter}
        onLogFilterChange={setLogFilter}
        trendRange={trendRange}
        onTrendRangeChange={setTrendRange}
        activeSite={activeSite}
        onActiveSiteChange={setActiveSite}
        onAction={handleAction}
        onEditSubmit={async (editData) => {
          setIsBusy(true);
          try {
            const res = await apiFetch(`/secondary/queries/${query.id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(editData),
            });
            if (res.ok) {
              onRefresh?.();
            }
          } catch (err) {
            console.error("[secondary-modal] edit error:", err.message);
          } finally {
            setIsBusy(false);
          }
        }}
        isBusy={isBusy}
      />
    );
  }

  return createPortal(
    <div className={styles.overlay} onClick={handleOverlayClick}>
      <div className={styles.modal}>
        
        {/* ═════════════════════════════════════════════════════════
           LEFT COLUMN — Summary, Status & Action Pane
           ═════════════════════════════════════════════════════════ */}
        <div className={styles.leftColumn}>
          <div className={styles.leftHeaderContainer}>
            <div className={styles.categoryLabel}>Secondary Takip</div>
            <h2 className={styles.eventTitle}>{query.eventName || "Unknown Event"}</h2>
            
            <div className={styles.badgeRow}>
              {query.saleSite && (
                <span className={`${styles.badge} ${styles.saleSiteBadge}`}>
                  {query.saleSite}
                </span>
              )}
              {query.eventCountry && (
                <span className={styles.badge}>
                  {query.eventCountry.toUpperCase()}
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
            {pl != null && (
              <div className={styles.statusProfitText}>
                {pl > 0 && (
                  <span className={styles.profitGreen}>
                    +{formatPrice(pl, curr)} kâr
                  </span>
                )}
                {pl < 0 && (
                  <span className={styles.profitRed}>
                    -{formatPrice(Math.abs(pl), curr)} zarar
                  </span>
                )}
                {pl === 0 && (
                  <span className={styles.profitNeutral}>
                    0 {curr} kâr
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
              <span className={styles.infoKey}>Section</span>
              <span className={styles.infoVal}>{displaySection || "Tümü (Genel)"}</span>
            </div>
            <div className={styles.infoRow}>
              <span className={styles.infoKey}>Min. Koltuk</span>
              <span className={styles.infoVal}>{query.minSeats}</span>
            </div>
            <div className={styles.infoRow}>
              <span className={styles.infoKey}>Max. Fiyat</span>
              <span className={styles.infoVal}>
                {formatPrice(query.maxPrice, "EUR")}
              </span>
            </div>
            <div className={styles.infoRow}>
              <span className={styles.infoKey}>Satış Fiyatı</span>
              <span className={styles.infoVal}>
                {formatPrice(query.salePrice, query.saleCurrency || "EUR")}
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
            {displayEventLink && (
              <div className={styles.infoRow}>
                <span className={styles.infoKey}>Event URL</span>
                <a
                  href={displayEventLink.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.link}
                >
                  {displayEventLink.label}
                </a>
              </div>
            )}
          </div>

          {/* Left Actions Bottom Area */}
          <div className={styles.leftActionPane}>
            {!isEditing ? (
              <>
                {canStop && (
                  <button
                    type="button"
                    className={styles.btnPurchaseLarge}
                    disabled={isBusy}
                    onClick={() => handleAction("purchase")}
                  >
                    <span>✓</span>
                    <span>Alındı olarak işaretle</span>
                  </button>
                )}

                <div className={styles.actionRow}>
                  {canStop && (
                    <button
                      type="button"
                      className={`${styles.btnSecondaryAction} ${styles.btnStop}`}
                      disabled={isBusy}
                      onClick={() => handleAction("stop")}
                    >
                      Durdur
                    </button>
                  )}
                  {canResume && (
                    <button
                      type="button"
                      className={`${styles.btnSecondaryAction} ${styles.btnResume}`}
                      disabled={isBusy}
                      onClick={() => handleAction("resume")}
                    >
                      Devam Et
                    </button>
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

                <div style={{ textAlign: "center", marginTop: "2px" }}>
                  <button
                    type="button"
                    className={styles.btnDeleteLink}
                    disabled={isBusy}
                    onClick={() => handleAction("delete")}
                  >
                    Sorguyu Sil
                  </button>
                </div>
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
            <form onSubmit={handleEditSubmit} className={styles.editForm}>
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
                    <label className={styles.editLabel}>Min. Koltuk</label>
                    <input
                      type="number"
                      name="minSeats"
                      defaultValue={query.minSeats}
                      className={styles.editInput}
                    />
                  </div>
                  <div className={styles.editField}>
                    <label className={styles.editLabel}>Max. Fiyat (EUR)</label>
                    <input
                      type="number"
                      name="maxPrice"
                      defaultValue={query.maxPrice ? query.maxPrice / 100 : ""}
                      className={styles.editInput}
                    />
                  </div>
                  <div className={styles.editField} style={{ gridColumn: '1 / -1' }}>
                    <label className={styles.editLabel}>Satış Fiyatı ({query.saleCurrency || "EUR"})</label>
                    <input
                      type="number"
                      name="salePrice"
                      defaultValue={query.salePrice ? query.salePrice / 100 : ""}
                      className={styles.editInput}
                    />
                  </div>
                </div>

                <div className={styles.readonlyNotice}>
                  <strong>DEĞİŞMEZ:</strong> Section (Bölüm: <em>{displaySection || "Tümü (Genel)"}</em>) • Etkinlik adı • Tarih — Bölüm değiştirmek istiyorsanız lütfen sorgu oluşturma panelinden yeni bir sorgu başlatın.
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
            </form>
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

              <div className={styles.secondaryTabsContainer}>
                {/* Site Selection Tabs (Tier 1) */}
                <div className={styles.siteTabsRow}>
                  {SITE_TABS.map((tab) => (
                    <button
                      key={tab.key}
                      className={`${styles.siteTabBtn} ${activeSite === tab.key ? styles.activeSiteTabBtn : ""}`}
                      onClick={() => setActiveSite(tab.key)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {/* Sub-filter Tabs (Tier 2) */}
                <div className={styles.subTabsRow}>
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
                      <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                        <TrendingUpIcon />
                        <span>Fiyat Grafiği</span>
                      </span>
                    </button>
                  </div>
                </div>
              </div>

              <div className={styles.rightContent}>
                {logFilter === "trend_price" ? (
                  /* Price Line Chart View */
                  <div className={styles.trendViewContainer}>
                    <div className={styles.trendHeader}>
                      <h4 className={styles.chartTitle} style={{ margin: 0 }}>
                        En Düşük Satış Fiyatı Trendi ({activeSite.toUpperCase()})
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
                      <PriceLineChart trendData={logs} />
                    )}
                  </div>
                ) : (logFilter === "trend_total" || logFilter === "trend_section") ? (
                  /* Ticket Count Trend Bar Chart View */
                  <div className={styles.trendViewContainer}>
                    <div className={styles.trendHeader}>
                      <h4 className={styles.chartTitle} style={{ margin: 0 }}>
                        {logFilter === "trend_section" ? "Section Bazlı Müsait Bilet Trendi" : "Toplam Müsait Bilet Trendi"}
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
                  /* Standard Logs Table */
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
                              <td style={{ fontWeight: 600 }}>{formatPrice(log.foundPrice, "EUR")}</td>
                              <td style={{ fontWeight: 600 }}>
                                {log.foundSection || "–"}
                                {log.foundQuantity && parseInt(log.foundQuantity, 10) !== parseInt(query.minSeats, 10) && log.site !== "gigsberg" && (
                                  <span style={{ marginLeft: 4, fontSize: "0.8em", opacity: 0.7 }}>({log.foundQuantity}'li)</span>
                                )}
                              </td>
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
