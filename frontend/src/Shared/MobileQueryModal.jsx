import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import "/node_modules/flag-icons/css/flag-icons.min.css";
import ViagogoLogo from "../assets/ViaGogo.png";
import TixStockLogo from "../assets/TixStock.png";
import VividLogo from "../assets/Vivid.png";
import GigsbergLogo from "../assets/Gigsberg.jpg";
import StubHubLogo from "../assets/StubHub.png";
import TicomboLogo from "../assets/Ticombo.png";
import styles from "./MobileQueryModal.module.css";

const SALE_SITE_LOGOS = {
  ViaGogo: ViagogoLogo,
  Viagogo: ViagogoLogo,
  viagogo: ViagogoLogo,
  TixStock: TixStockLogo,
  tixstock: TixStockLogo,
  Vivid: VividLogo,
  vivid: VividLogo,
  Gigsberg: GigsbergLogo,
  gigsberg: GigsbergLogo,
  StubHub: StubHubLogo,
  stubhub: StubHubLogo,
  Ticombo: TicomboLogo,
  ticombo: TicomboLogo,
};

const SALE_SITES = ["ViaGogo", "TixStock", "Vivid", "StubHub", "Gigsberg", "Ticombo"];

const DOMAIN_CURRENCY = {
  DE: "EUR", UK: "GBP", ES: "EUR", NL: "EUR", PL: "PLN",
  BE: "EUR", SE: "SEK", CH: "CHF", MX: "MXN", FR: "EUR",
  FIFA: "USD", IT: "EUR", ANDRE: "EUR", HU: "HUF"
};

const COUNTRY_FLAGS = {
  BE: "be", CH: "ch", DE: "de", ES: "es", FR: "fr",
  HU: "hu", IT: "it", MX: "mx", NL: "nl", PL: "pl",
  SE: "se", UK: "gb", GB: "gb", US: "us", FIFA: "un"
};

function formatPrice(cents, currencyCode = "EUR") {
  if (cents == null || isNaN(cents)) return "–";
  return `${(Number(cents) / 100).toFixed(2)} ${currencyCode}`;
}

function formatLogTimestamp(dateStr) {
  if (!dateStr) return "–";
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return String(dateStr);
    const day = String(d.getDate()).padStart(2, "0");
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const hours = String(d.getHours()).padStart(2, "0");
    const mins = String(d.getMinutes()).padStart(2, "0");
    const secs = String(d.getSeconds()).padStart(2, "0");
    return `${day}/${month} ${hours}:${mins}:${secs}`;
  } catch {
    return String(dateStr);
  }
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
  if (!query) return "finding";
  if (query.status === "PURCHASED") return "purchased";
  if (query.status === "FOUND") return "found";
  if (query.status === "STOPPED") return "stopped";
  if (query.status === "ERROR") return "error";
  if (query.priceExceeded && query.foundPrice != null) return "price_exceeded";
  return "finding";
}

function getDisplayEventUrl(query, activeSite) {
  if (!query) return null;
  if (activeSite === "stubhub" && query.stubhubEventUrl) return { url: query.stubhubEventUrl, label: "StubHub Sayfası ↗" };
  if (activeSite === "gigsberg" && query.gigsbergEventUrl) return { url: query.gigsbergEventUrl, label: "Gigsberg Sayfası ↗" };
  if (activeSite === "vivid" && query.vividEventUrl) return { url: query.vividEventUrl, label: "Vivid Sayfası ↗" };
  if (activeSite === "ticombo" && query.ticomboEventUrl) return { url: query.ticomboEventUrl, label: "Ticombo Sayfası ↗" };
  if (activeSite === "tixstock" && query.tixstockEventUrl) return { url: query.tixstockEventUrl, label: "TixStock Sayfası ↗" };
  if (activeSite === "viagogo" && query.eventUrl) return { url: query.eventUrl, label: "ViaGogo Sayfası ↗" };

  // Fallback to any present site URL
  if (query.stubhubEventUrl) return { url: query.stubhubEventUrl, label: "StubHub Sayfası ↗" };
  if (query.eventUrl) return { url: query.eventUrl, label: "Etkinlik Sayfası ↗" };
  if (query.gigsbergEventUrl) return { url: query.gigsbergEventUrl, label: "Gigsberg Sayfası ↗" };
  if (query.vividEventUrl) return { url: query.vividEventUrl, label: "Vivid Sayfası ↗" };
  if (query.ticomboEventUrl) return { url: query.ticomboEventUrl, label: "Ticombo Sayfası ↗" };
  if (query.tixstockEventUrl) return { url: query.tixstockEventUrl, label: "TixStock Sayfası ↗" };

  return null;
}

const STATUS_LABELS = {
  finding: "Aranıyor",
  found: "Bulundu",
  stopped: "Durduruldu",
  purchased: "Alındı",
  error: "Hata",
  price_exceeded: "Fiyat Aşıldı",
};

function PriceLineChart({ trendData, currency = "EUR" }) {
  const scrollRef = useRef(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollLeft = scrollRef.current.scrollWidth;
    }
  }, [trendData]);

  if (!trendData || trendData.length === 0) {
    return (
      <div className={styles.emptyLogsPlaceholder}>
        <p>Seçilen zaman diliminde fiyat verisi bulunamadı.</p>
      </div>
    );
  }

  const prices = trendData
    .map((d) => (d.price != null ? d.price : d.count || 0))
    .filter((p) => p > 0);

  if (prices.length === 0) {
    return (
      <div className={styles.emptyLogsPlaceholder}>
        <p>Seçilen zaman diliminde fiyat verisi bulunamadı.</p>
      </div>
    );
  }

  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);
  const priceRange =
    maxPrice === minPrice ? Math.max(minPrice * 0.2, 10) : maxPrice - minPrice;
  const paddingY = 24;
  const paddingX = 32;

  const pointWidth = Math.max(60, 300 / Math.max(trendData.length - 1, 1));
  const svgWidth = Math.max(340, (trendData.length - 1) * pointWidth + paddingX * 2);
  const svgHeight = 160;

  const points = trendData.map((d, i) => {
    const val = d.price != null ? d.price : d.count || 0;
    const x = paddingX + i * pointWidth;
    const rawY =
      svgHeight -
      paddingY -
      ((val - (minPrice - priceRange * 0.1)) / (priceRange * 1.2)) *
        (svgHeight - paddingY * 2);
    const y = isNaN(rawY) ? svgHeight / 2 : rawY;
    return { x, y, val, label: d.label, fullLabel: d.fullLabel };
  });

  const pathD = points.reduce((acc, pt, i) => {
    return i === 0 ? `M ${pt.x} ${pt.y}` : `${acc} L ${pt.x} ${pt.y}`;
  }, "");

  const areaD = `${pathD} L ${points[points.length - 1].x} ${svgHeight - 16} L ${points[0].x} ${svgHeight - 16} Z`;

  return (
    <div ref={scrollRef} style={{ overflowX: "auto", WebkitOverflowScrolling: "touch", paddingBottom: "6px" }}>
      <div style={{ minWidth: `${svgWidth}px` }}>
        <svg width={svgWidth} height={svgHeight} style={{ display: "block", overflow: "visible" }}>
          <defs>
            <linearGradient id="mobilePriceGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#305bce" stopOpacity="0.4" />
              <stop offset="100%" stopColor="#305bce" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          <line x1={paddingX} y1={svgHeight - 16} x2={svgWidth - paddingX} y2={svgHeight - 16} stroke="rgba(255,255,255,0.12)" />
          <path d={areaD} fill="url(#mobilePriceGradient)" />
          <path d={pathD} fill="none" stroke="#305bce" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />

          {points.map((pt, idx) => (
            <g key={idx}>
              <circle cx={pt.x} cy={pt.y} r="4" fill="#305bce" stroke="#ffffff" strokeWidth="2" />
              <text x={pt.x} y={pt.y - 7} textAnchor="middle" fill="#305bce" fontSize="10" fontWeight="bold">
                {pt.val.toFixed(2)}
              </text>
              <text x={pt.x} y={svgHeight - 3} textAnchor="middle" fill="var(--text-muted)" fontSize="9" fontWeight="600">
                {pt.label}
              </text>
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}

function PlacesTrendChart({ trendData, trendRange = "24h" }) {
  const scrollRef = useRef(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollLeft = scrollRef.current.scrollWidth;
    }
  }, [trendData, trendRange]);

  const formattedData = (trendData || [])
    .map((item) => {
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
      return {
        label,
        fullLabel,
        count: item.count || 0,
        time: date.getTime(),
      };
    })
    .filter(Boolean);

  if (formattedData.length === 0) {
    return (
      <div className={styles.emptyLogsPlaceholder}>
        <p>Seçilen zaman diliminde bilet sayısı verisi bulunamadı veya henüz kontrol yapılmadı.</p>
      </div>
    );
  }

  const maxCount = Math.max(...formattedData.map((h) => h.count), 1);
  const containerMinWidth = Math.max(340, formattedData.length * 36);

  return (
    <div ref={scrollRef} style={{ overflowX: "auto", WebkitOverflowScrolling: "touch", padding: "6px 0" }}>
      <div style={{ display: "flex", alignItems: "flex-end", gap: "8px", height: "160px", minWidth: `${containerMinWidth}px`, padding: "8px 6px" }}>
        {formattedData.map((data, idx) => {
          const percentHeight = Math.max((data.count / maxCount) * 100, 6);
          return (
            <div
              key={idx}
              style={{
                flex: 1,
                minWidth: "28px",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                height: "100%",
                justifyContent: "flex-end",
              }}
              title={`${data.fullLabel}\nMüsait Bilet: ${data.count}`}
            >
              <div style={{ fontSize: "10px", fontWeight: "700", color: "var(--text-primary)", marginBottom: "4px" }}>
                {data.count}
              </div>
              <div style={{ width: "100%", height: "95px", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
                <div
                  style={{
                    width: "16px",
                    height: `${percentHeight}%`,
                    backgroundColor: data.count > 0 ? "#10b981" : "rgba(255,255,255,0.12)",
                    boxShadow: data.count > 0 ? "0 0 8px rgba(16, 185, 129, 0.5)" : "none",
                    borderRadius: "4px",
                    transition: "height 0.2s",
                  }}
                />
              </div>
              <div style={{ fontSize: "9px", color: "var(--text-muted)", marginTop: "4px", whiteSpace: "nowrap" }}>
                {data.label}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function MobileQueryModal({
  query,
  isSecondary = false,
  onClose,
  onRefresh,
  logs = [],
  logsLoading = false,
  logFilter = "significant",
  onLogFilterChange,
  trendRange = "24h",
  onTrendRangeChange,
  activeSite,
  onActiveSiteChange,
  onAction,
  onEditSubmit,
  isBusy = false,
}) {
  const [activeTab, setActiveTab] = useState("detay"); // "detay" | "loglar" | "grafik"
  const [isEditing, setIsEditing] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [copiedOrder, setCopiedOrder] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  // Edit form local state
  const [editDesc, setEditDesc] = useState(query?.description || "");
  const [editSaleSite, setEditSaleSite] = useState(query?.saleSite || "ViaGogo");
  const [editOrderNo, setEditOrderNo] = useState(query?.orderNo || "");
  const [editSection, setEditSection] = useState(query?.section || "");
  const [editMinSeats, setEditMinSeats] = useState(String(query?.minSeats || "1"));
  const [editMaxPrice, setEditMaxPrice] = useState(query?.maxPrice != null ? String(query.maxPrice / 100) : "");
  const [editSalePrice, setEditSalePrice] = useState(query?.salePrice != null ? String(query.salePrice / 100) : "");
  const [editMaxCurrency, setEditMaxCurrency] = useState(DOMAIN_CURRENCY[query?.domain] || "EUR");
  const [editSaleCurrency, setEditSaleCurrency] = useState(query?.salePriceCurrency || query?.saleCurrency || "EUR");

  // Close on Escape
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        if (isEditing) setIsEditing(false);
        else onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isEditing, onClose]);

  if (!query) return null;

  const displayStatus = getDisplayStatus(query);
  const countryCode = (query.domain || query.eventCountry || "FR").toUpperCase();
  const flagClass = COUNTRY_FLAGS[countryCode] || "fr";

  // Profit / Loss calculation
  const saleCents = query.salePrice;
  const foundCents = query.foundPrice;
  const currency = query.salePriceCurrency || query.saleCurrency || DOMAIN_CURRENCY[query.domain] || "EUR";
  
  let profitVal = null;
  if (query.profitLoss != null) {
    profitVal = query.profitLoss;
  } else if (saleCents != null && foundCents != null) {
    profitVal = saleCents - foundCents;
  }

  // Latest tickets/places count
  const ticketsCount = query.placesCount || query.foundPlacesCount || (logs && logs.length > 0 ? logs[0]?.placesCount : null) || null;
  const eventLink = getDisplayEventUrl(query, activeSite);

  const handleCopyOrderNo = (val) => {
    if (!val) return;
    const clean = String(val).replace(/^#/, "").trim();
    navigator.clipboard.writeText(clean);
    setCopiedOrder(true);
    setTimeout(() => setCopiedOrder(false), 1500);
  };

  const handleCopyId = () => {
    navigator.clipboard.writeText(String(query.id));
    setCopiedId(true);
    setTimeout(() => {
      setCopiedId(false);
      setShowMoreMenu(false);
    }, 1200);
  };

  const canStop = query.status === "FINDING" || query.status === "FOUND" || query.status === "ERROR";
  const canResume = query.status === "STOPPED";

  // Handle Edit Submission
  const handleSubmitEdit = async (e) => {
    e?.preventDefault();
    if (onEditSubmit) {
      await onEditSubmit({
        description: editDesc,
        saleSite: editSaleSite,
        orderNo: editOrderNo,
        section: editSection,
        minSeats: editMinSeats,
        maxPrice: editMaxPrice || "",
        maxPriceCurrency: editMaxCurrency,
        salePrice: editSalePrice || "",
        salePriceCurrency: editSaleCurrency,
      });
      setIsEditing(false);
    }
  };

  return createPortal(
    <div className={styles.mobileModalContainer} role="dialog" aria-modal="true">
      {/* ─── Top App Bar ─── */}
      <div className={styles.topAppBar}>
        <button
          type="button"
          className={styles.topAppBarBtn}
          onClick={isEditing ? () => setIsEditing(false) : onClose}
          aria-label={isEditing ? "Geri" : "Kapat"}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>

        <span className={styles.topAppBarTitle}>
          {isEditing ? "Sorguyu Düzenle" : "Sorgu Detayı"}
        </span>

        <div style={{ width: 36 }} />
      </div>

      {/* ─── Hero Header ─── */}
      {!isEditing && (
        <div className={styles.heroSection}>
          <h2 className={styles.heroTitle}>{query.eventName || "Unknown Event"}</h2>
          <div className={styles.heroBadgesRow}>
            <span className={styles.statusPill} data-status={displayStatus}>
              ● {STATUS_LABELS[displayStatus] || displayStatus}
            </span>
            <span className={styles.countryPill}>
              <span className={`fi fi-${flagClass}`} style={{ borderRadius: "2px" }} />
              <span>{countryCode}</span>
            </span>
            {ticketsCount != null && (
              <span className={styles.ticketsPill}>
                {ticketsCount} bilet
              </span>
            )}
          </div>
        </div>
      )}

      {/* ─── Segmented Tabs (DETAY / LOGLAR / GRAFİK) ─── */}
      {!isEditing && (
        <div className={styles.tabsHeader}>
          <button
            type="button"
            className={`${styles.tabBtn} ${activeTab === "detay" ? styles.tabBtnActive : ""}`}
            onClick={() => setActiveTab("detay")}
          >
            DETAY
          </button>
          <button
            type="button"
            className={`${styles.tabBtn} ${activeTab === "loglar" ? styles.tabBtnActive : ""}`}
            onClick={() => {
              setActiveTab("loglar");
              if (logFilter === "trend" || logFilter === "trend_price") {
                onLogFilterChange?.("significant");
              }
            }}
          >
            LOGLAR
          </button>
          <button
            type="button"
            className={`${styles.tabBtn} ${activeTab === "grafik" ? styles.tabBtnActive : ""}`}
            onClick={() => {
              setActiveTab("grafik");
              if (isSecondary) {
                if (logFilter !== "trend_total" && logFilter !== "trend_section" && logFilter !== "trend_price") {
                  onLogFilterChange?.("trend_total");
                }
              } else {
                if (logFilter !== "trend" && logFilter !== "trend_price") {
                  onLogFilterChange?.("trend");
                }
              }
            }}
          >
            GRAFİK
          </button>
        </div>
      )}

      {/* ─── Pinned Sub-Header Filter Bar (Outside of Scroll Area) ─── */}
      {!isEditing && activeTab === "loglar" && (
        <div className={styles.fixedSubHeaderBar}>
          <button
            type="button"
            className={`${styles.chipBtn} ${logFilter === "significant" ? styles.chipBtnActive : ""}`}
            onClick={() => onLogFilterChange?.("significant")}
          >
            Önemli
          </button>
          <button
            type="button"
            className={`${styles.chipBtn} ${logFilter === "found" ? styles.chipBtnActive : ""}`}
            onClick={() => onLogFilterChange?.("found")}
          >
            Bulunanlar
          </button>
          <button
            type="button"
            className={`${styles.chipBtn} ${logFilter === "all" ? styles.chipBtnActive : ""}`}
            onClick={() => onLogFilterChange?.("all")}
          >
            Tümü
          </button>
        </div>
      )}

      {!isEditing && activeTab === "grafik" && (
        <div className={styles.fixedSubHeaderBar}>
          <div className={styles.chartMetricGroup}>
            {isSecondary ? (
              <>
                <button
                  type="button"
                  className={`${styles.chipBtn} ${logFilter === "trend_total" || logFilter === "trend" ? styles.chipBtnActive : ""}`}
                  onClick={() => onLogFilterChange?.("trend_total")}
                >
                  Toplam Bilet
                </button>
                <button
                  type="button"
                  className={`${styles.chipBtn} ${logFilter === "trend_section" ? styles.chipBtnActive : ""}`}
                  onClick={() => onLogFilterChange?.("trend_section")}
                >
                  Section Bilet
                </button>
                <button
                  type="button"
                  className={`${styles.chipBtn} ${logFilter === "trend_price" ? styles.chipBtnActive : ""}`}
                  onClick={() => onLogFilterChange?.("trend_price")}
                >
                  Fiyat Grafiği
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className={`${styles.chipBtn} ${logFilter !== "trend_price" ? styles.chipBtnActive : ""}`}
                  onClick={() => onLogFilterChange?.("trend")}
                >
                  Bilet Trendi
                </button>
                <button
                  type="button"
                  className={`${styles.chipBtn} ${logFilter === "trend_price" ? styles.chipBtnActive : ""}`}
                  onClick={() => onLogFilterChange?.("trend_price")}
                >
                  Fiyat Grafiği
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* ─── Scrollable Modal Body ─── */}
      <div className={styles.scrollableBody}>
        {isEditing ? (
          /* ══════════════════════════════════════════════════════════════════
             SCREEN 6: EDIT FORM
             ══════════════════════════════════════════════════════════════════ */
          <form onSubmit={handleSubmitEdit} className={styles.editFormBody}>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>AÇIKLAMA / NOT</label>
              <input
                type="text"
                className={styles.fieldInput}
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                placeholder="Örn: Bilet çıkıp çıkmadığını takip için..."
              />
            </div>

            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>SATIŞ SİTESİ</label>
              <select
                className={styles.fieldSelect}
                value={editSaleSite}
                onChange={(e) => setEditSaleSite(e.target.value)}
              >
                {SALE_SITES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>

            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>ORDER NUMBER</label>
              <input
                type="text"
                className={styles.fieldInput}
                value={editOrderNo}
                onChange={(e) => setEditOrderNo(e.target.value)}
                placeholder="Sipariş / Takip No"
              />
            </div>

            <div className={styles.twoColsRow}>
              <div className={styles.fieldGroup} style={{ flex: 1.4 }}>
                <label className={styles.fieldLabel}>SECTION</label>
                <input
                  type="text"
                  className={styles.fieldInput}
                  value={editSection}
                  onChange={(e) => setEditSection(e.target.value)}
                  placeholder="Tümü veya 101, 102"
                />
              </div>

              <div className={styles.fieldGroup} style={{ flex: 1 }}>
                <label className={styles.fieldLabel}>MİN. KOLTUK</label>
                <input
                  type="number"
                  min="1"
                  className={styles.fieldInput}
                  value={editMinSeats}
                  onChange={(e) => setEditMinSeats(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>
                MAX. FİYAT {editMaxCurrency ? `(${editMaxCurrency})` : ""}
              </label>
              <input
                type="number"
                step="0.01"
                className={styles.fieldInput}
                value={editMaxPrice}
                onChange={(e) => setEditMaxPrice(e.target.value)}
                placeholder="0.00"
              />
            </div>

            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>SATIŞ FİYATI</label>
              <div className={styles.priceWithCurrencyRow}>
                <input
                  type="number"
                  step="0.01"
                  className={styles.fieldInput}
                  value={editSalePrice}
                  onChange={(e) => setEditSalePrice(e.target.value)}
                  placeholder="0.00"
                />
                <select
                  className={styles.priceCurrencyBox}
                  value={editSaleCurrency}
                  onChange={(e) => setEditSaleCurrency(e.target.value)}
                >
                  <option value="EUR">EUR</option>
                  <option value="GBP">GBP</option>
                  <option value="USD">USD</option>
                  <option value="MXN">MXN</option>
                  <option value="HUF">HUF</option>
                </select>
              </div>
            </div>

            <div className={styles.immutableNotice}>
              <strong>DEĞİŞMEZ:</strong> {countryCode} · {query.eventName} · {formatDisplayDate(query.eventDate) || "–"}
            </div>
          </form>
        ) : activeTab === "detay" ? (
          /* ══════════════════════════════════════════════════════════════════
             TAB 1: DETAY
             ══════════════════════════════════════════════════════════════════ */
          <>
            {/* Top 2 KPI Cards */}
            <div className={styles.kpiRow}>
              <div className={styles.kpiCard}>
                <span className={styles.kpiLabel}>SATIŞ FİYATI</span>
                <span className={styles.kpiValue}>
                  {formatPrice(saleCents, currency)}
                </span>
              </div>

              <div
                className={`${styles.kpiCard} ${
                  profitVal != null
                    ? profitVal >= 0
                      ? styles.kpiCardProfit
                      : styles.kpiCardLoss
                    : ""
                }`}
              >
                <span className={styles.kpiLabel}>KÂR</span>
                <span
                  className={`${styles.kpiValue} ${
                    profitVal != null
                      ? profitVal >= 0
                        ? styles.kpiValueProfit
                        : styles.kpiValueLoss
                      : ""
                  }`}
                >
                  {profitVal != null
                    ? `${profitVal > 0 ? "+" : ""}${formatPrice(profitVal, currency)}`
                    : "–"}
                </span>
              </div>
            </div>

            {/* Highlight Banner (Seçilen Seans / Tarih) */}
            {(query.seanceDate || query.eventDate) && (
              <div className={styles.highlightBanner}>
                <span className={styles.highlightBannerLabel}>
                  {query.seanceDate ? "SEÇİLEN SEANS · TM FR" : "ETKİNLİK TARİHİ"}
                </span>
                <span className={styles.highlightBannerValue}>
                  {query.seanceDate || formatDisplayDate(query.eventDate)}
                </span>
              </div>
            )}

            {/* Key-Value Details */}
            <div className={styles.detailsCard}>
              <div className={styles.detailRow}>
                <span className={styles.detailKey}>SATIŞ SİTESİ</span>
                <span className={styles.detailVal}>
                  {SALE_SITE_LOGOS[query.saleSite] && (
                    <img
                      src={SALE_SITE_LOGOS[query.saleSite]}
                      alt={query.saleSite}
                      style={{ height: 16, width: "auto", objectFit: "contain" }}
                    />
                  )}
                  <span>{query.saleSite || "–"}</span>
                </span>
              </div>

              <div className={styles.detailRow}>
                <span className={styles.detailKey}>ORDER NO</span>
                <span
                  className={`${styles.detailVal} ${styles.copyableVal}`}
                  onClick={() => handleCopyOrderNo(query.orderNo)}
                  title="Kopyalamak için tıkla"
                >
                  <span>{query.orderNo || "–"}</span>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                  </svg>
                  {copiedOrder && <span style={{ fontSize: 10, color: "#10b981" }}>✓ Kopyalandı</span>}
                </span>
              </div>

              <div className={styles.detailRow}>
                <span className={styles.detailKey}>ARANAN / SECTION</span>
                <span className={styles.detailVal}>{query.section || "Tümü (Genel)"}</span>
              </div>

              <div className={styles.detailRow}>
                <span className={styles.detailKey}>MIN. KOLTUK</span>
                <span className={styles.detailVal}>{query.minSeats || 1}</span>
              </div>

              <div className={styles.detailRow}>
                <span className={styles.detailKey}>MAX. FİYAT</span>
                <span className={styles.detailVal}>
                  {formatPrice(query.maxPrice, DOMAIN_CURRENCY[query.domain] || "EUR")}
                </span>
              </div>

              <div className={styles.detailRow}>
                <span className={styles.detailKey}>KONUM / VENUE</span>
                <span className={styles.detailVal}>{query.venue || query.city || "–"}</span>
              </div>

              {query.description && (
                <div className={styles.detailRow}>
                  <span className={styles.detailKey}>AÇIKLAMA</span>
                  <span className={styles.detailVal}>{query.description}</span>
                </div>
              )}

              {eventLink && (
                <div className={styles.detailRow}>
                  <span className={styles.detailKey}>EVENT URL</span>
                  <a
                    href={eventLink.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: "#3b82f6", textDecoration: "none", fontWeight: 700 }}
                  >
                    {eventLink.label}
                  </a>
                </div>
              )}

              <div className={styles.detailRow}>
                <span className={styles.detailKey}>SON KONTROL</span>
                <span className={styles.detailVal}>
                  {formatLogTimestamp(query.lastCheckedAt)}
                </span>
              </div>

              {query.priority != null && (
                <div className={styles.detailRow}>
                  <span className={styles.detailKey}>ÖNCELİK</span>
                  <div className={styles.detailVal}>
                    <div className={styles.priorityDots}>
                      {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((dot) => (
                        <span
                          key={dot}
                          className={`${styles.priorityDot} ${
                            dot <= query.priority ? styles.priorityDotActive : ""
                          }`}
                        />
                      ))}
                    </div>
                    <span className={styles.priorityScoreText}>
                      {query.priority}/10
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Direct Delete Button in Details */}
            <button
              type="button"
              className={styles.btnDeleteRow}
              onClick={() => {
                if (window.confirm("Bu sorguyu silmek istediğinizden emin misiniz?")) {
                  onAction?.("delete");
                }
              }}
              disabled={isBusy}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              </svg>
              <span>Bu Sorguyu Sil</span>
            </button>
          </>
        ) : activeTab === "loglar" ? (
          /* ══════════════════════════════════════════════════════════════════
             TAB 2: LOGLAR (Only cards scroll)
             ══════════════════════════════════════════════════════════════════ */
          logsLoading ? (
            <div className={styles.emptyLogsPlaceholder}>
              <span>Loglar yükleniyor...</span>
            </div>
          ) : logs.length === 0 ? (
            <div className={styles.emptyLogsPlaceholder}>
              <span>Bu filtrede gösterilecek log kaydı bulunamadı.</span>
            </div>
          ) : (
            <div className={styles.logCardsList}>
              {logs.map((log, idx) => {
                const logStatus = getDisplayStatus(log);
                const logCurrency = DOMAIN_CURRENCY[query.domain] || query.saleCurrency || currency;
                return (
                  <div
                    key={log.id || idx}
                    className={styles.logCard}
                    data-status={logStatus}
                  >
                    <div className={styles.logCardTopRow}>
                      <span className={styles.logCardStatusText}>
                        ● {STATUS_LABELS[logStatus] || logStatus}
                      </span>
                      <span className={styles.logCardTime}>
                        {formatLogTimestamp(log.checkedAt || log.createdAt || log.timestamp || log.lastCheckedAt)}
                      </span>
                    </div>

                    <div className={styles.logCardMidRow}>
                      {log.foundPrice != null && (
                        <span className={styles.logCardPrice}>
                          {formatPrice(log.foundPrice, logCurrency)}
                        </span>
                      )}
                      {log.placesCount != null && (
                        <span className={styles.logCardPlaces}>
                          {log.placesCount} bilet
                        </span>
                      )}
                      <span className={styles.logCardAvailable}>
                        Mevcut: {log.placesCount > 0 || log.isAvailable ? "Evet" : "Hayır"}
                      </span>
                    </div>

                    {(log.foundSection || log.matchedSections || log.notes || log.message) && (
                      <div className={styles.logCardBottomRow}>
                        {log.foundSection ? `Bölüm: ${log.foundSection}` : ""}
                        {log.foundSection && (log.matchedSections || log.notes || log.message) ? " • " : ""}
                        {log.matchedSections || log.notes || log.message || ""}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : (
          /* ══════════════════════════════════════════════════════════════════
             TAB 3: GRAFİK
             ══════════════════════════════════════════════════════════════════ */
          <>
            {/* Real Chart Box */}
            <div className={styles.chartBox}>
              <div className={styles.chartBoxHeader}>
                <div className={styles.chartBoxTitle}>
                  {logFilter === "trend_price"
                    ? `Fiyat Trendi (${(activeSite || query.domain || "EUR").toUpperCase()})`
                    : logFilter === "trend_section"
                    ? `Section Bilet (${query.section || "Seçili Bölüm"})`
                    : `Toplam Müsait Bilet Trendi`}
                </div>
                <div className={styles.chartRangeGroup}>
                  {["24h", "7d", "all"].map((r) => (
                    <button
                      key={r}
                      type="button"
                      className={`${styles.chartRangeBtn} ${trendRange === r ? styles.chartRangeBtnActive : ""}`}
                      onClick={() => onTrendRangeChange?.(r)}
                    >
                      {r === "24h" ? "24S" : r === "7d" ? "7G" : "TÜM"}
                    </button>
                  ))}
                </div>
              </div>

              {logsLoading ? (
                <div className={styles.emptyLogsPlaceholder}>
                  <span>Grafik verileri yükleniyor...</span>
                </div>
              ) : logFilter === "trend_price" ? (
                <PriceLineChart trendData={logs} currency={currency} />
              ) : (
                <PlacesTrendChart trendData={logs} trendRange={trendRange} />
              )}
            </div>

            {/* Secondary Platform Prices 2x3 Grid (Selectable to switch charts) */}
            {isSecondary && (
              <>
                <div className={styles.chartSiteIndicator}>
                  <span>GRAFİK KAYNAĞI:</span>
                  <span className={styles.chartSiteBadge}>
                    {(() => {
                      const cur = [
                        { key: "viagogo", name: "Viagogo", logo: ViagogoLogo },
                        { key: "stubhub", name: "StubHub", logo: StubHubLogo },
                        { key: "gigsberg", name: "Gigsberg", logo: GigsbergLogo },
                        { key: "vivid", name: "Vivid", logo: VividLogo },
                        { key: "ticombo", name: "Ticombo", logo: TicomboLogo },
                        { key: "tixstock", name: "TixStock", logo: TixStockLogo },
                      ].find((p) => p.key.toLowerCase() === (activeSite || "viagogo").toLowerCase());
                      return (
                        <>
                          {cur?.logo && (
                            <img
                              src={cur.logo}
                              alt={cur.name}
                              style={{ height: 15, width: "auto", objectFit: "contain" }}
                            />
                          )}
                          <span>{cur?.name || activeSite}</span>
                        </>
                      );
                    })()}
                  </span>
                </div>

                <div className={styles.platformPricesGrid}>
                  {[
                    {
                      key: "viagogo",
                      name: "Viagogo",
                      logo: ViagogoLogo,
                      price: query.viagogoPrice,
                      error: query.viagogoError,
                      secCount: query.viagogoPlacesCount ?? (query.eventUrl ? query.placesCount : null) ?? 0,
                      topCount: query.viagogoTotalPlacesCount ?? (query.eventUrl ? query.totalPlacesCount : null) ?? 0,
                    },
                    {
                      key: "stubhub",
                      name: "StubHub",
                      logo: StubHubLogo,
                      price: query.stubhubPrice,
                      error: query.stubhubError,
                      secCount: query.stubhubPlacesCount ?? 0,
                      topCount: query.stubhubTotalPlacesCount ?? 0,
                    },
                    {
                      key: "gigsberg",
                      name: "Gigsberg",
                      logo: GigsbergLogo,
                      price: query.gigsbergPrice,
                      error: query.gigsbergError,
                      secCount: query.gigsbergPlacesCount ?? 0,
                      topCount: query.gigsbergTotalPlacesCount ?? 0,
                    },
                    {
                      key: "vivid",
                      name: "Vivid",
                      logo: VividLogo,
                      price: query.vividPrice,
                      error: query.vividError,
                      secCount: query.vividPlacesCount ?? 0,
                      topCount: query.vividTotalPlacesCount ?? 0,
                    },
                    {
                      key: "ticombo",
                      name: "Ticombo",
                      logo: TicomboLogo,
                      price: query.ticomboPrice,
                      error: query.ticomboError,
                      secCount: query.ticomboPlacesCount ?? 0,
                      topCount: query.ticomboTotalPlacesCount ?? 0,
                    },
                    {
                      key: "tixstock",
                      name: "TixStock",
                      logo: TixStockLogo,
                      price: query.tixstockPrice,
                      error: query.tixstockError,
                      secCount: query.tixstockPlacesCount ?? 0,
                      topCount: query.tixstockTotalPlacesCount ?? 0,
                    },
                  ].map((site) => {
                    const isSelected = (activeSite || "viagogo").toLowerCase() === site.key.toLowerCase();
                    const hasPrice = site.price != null;
                    return (
                      <div
                        key={site.key}
                        className={`${styles.platformPriceCard} ${
                          isSelected ? styles.platformPriceCardActive : ""
                        }`}
                        onClick={() => onActiveSiteChange?.(site.key)}
                        role="button"
                        tabIndex={0}
                      >
                        {isSelected && (
                          <span className={styles.platformActiveBadge}>✓ SEÇİLİ</span>
                        )}
                        <div className={styles.platformPriceCardTop}>
                          {site.logo ? (
                            <img
                              src={site.logo}
                              alt={site.name}
                              className={styles.platformPriceLogo}
                            />
                          ) : (
                            <span style={{ fontSize: 12, fontWeight: 700 }}>
                              {site.name}
                            </span>
                          )}
                          <span
                            className={`${styles.platformPriceValue} ${
                              site.error
                                ? styles.platformPriceValueError
                                : !hasPrice
                                ? styles.platformPriceValueEmpty
                                : ""
                            }`}
                          >
                            {hasPrice
                              ? formatPrice(site.price, "EUR")
                              : site.error
                              ? "Hata"
                              : "–"}
                          </span>
                        </div>
                        <div className={styles.platformPriceSubStats}>
                          <span style={{ color: hasPrice ? "#10b981" : "inherit" }}>
                            Sec: {site.secCount}
                          </span>
                          <span style={{ color: hasPrice ? "#3b82f6" : "inherit" }}>
                            Top: {site.topCount}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </>
        )}
      </div>

      {/* ─── Bottom Fixed Action Bar ─── */}
      <div className={styles.bottomActionBar}>
        {isEditing ? (
          <>
            <button
              type="button"
              className={styles.btnSaveEdit}
              onClick={handleSubmitEdit}
              disabled={isBusy}
            >
              {isBusy ? "Kaydediliyor..." : "Kaydet"}
            </button>
            <button
              type="button"
              className={styles.btnCancelEdit}
              onClick={() => setIsEditing(false)}
              disabled={isBusy}
            >
              İptal
            </button>
          </>
        ) : (
          <>
            {canStop && (
              <button
                type="button"
                className={styles.btnPrimaryAction}
                onClick={() => onAction?.("purchase")}
                disabled={isBusy}
              >
                <span>✓</span>
                <span>Alındı</span>
              </button>
            )}

            {canStop && (
              <button
                type="button"
                className={styles.btnWarningAction}
                onClick={() => onAction?.("stop")}
                disabled={isBusy}
              >
                Durdur
              </button>
            )}

            {canResume && (
              <button
                type="button"
                className={styles.btnResumeAction}
                onClick={() => onAction?.("resume")}
                disabled={isBusy}
              >
                Devam Et
              </button>
            )}

            <button
              type="button"
              className={styles.btnEditAction}
              onClick={() => setIsEditing(true)}
              disabled={isBusy}
              aria-label="Düzenle"
              title="Sorguyu Düzenle"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
              </svg>
            </button>
          </>
        )}
      </div>
    </div>,
    document.body
  );
}
