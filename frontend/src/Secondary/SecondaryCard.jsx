import { useState, useCallback } from "react";
import { apiFetch } from "../api";
import styles from "../Shared/Card.module.css";
import "/node_modules/flag-icons/css/flag-icons.min.css";

import SecondaryLogo from "../assets/secondaryLogo.png";
import ViagogoLogo from "../assets/ViaGogo.png";
import StubHubLogo from "../assets/StubHub.png";
import GigsbergLogo from "../assets/Gigsberg.jpg";
import VividLogo from "../assets/Vivid.png";
import TicomboLogo from "../assets/Ticombo.png";
import TixStockLogo from "../assets/TixStock.png";
// Future site logos...

/** Site key → logo asset mapping */
const SITE_LOGOS = {
  viagogo: ViagogoLogo,
  stubhub: StubHubLogo,
  gigsberg: GigsbergLogo,
  vivid: VividLogo,
  ticombo: TicomboLogo,
  tixstock: TixStockLogo,
};

/** Site key → display name mapping */
const SITE_LABELS = {
  viagogo: "Viagogo",
  stubhub: "StubHub",
  gigsberg: "Gigsberg",
  vivid: "Vivid",
  ticombo: "Ticombo",
  tixstock: "TixStock",
};

function formatPrice(cents, currencyCode = "EUR", compact = false) {
  if (cents == null) return "–";
  if (compact) {
    return `${Math.round(cents / 100)}\u00A0${currencyCode}`;
  }
  return `${(cents / 100).toFixed(2)}\u00A0${currencyCode}`;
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
  finding: "ARANIYOR",
  found: "BULUNDU",
  stopped: "DURDURULDU",
  purchased: "ALINDI",
  error: "HATA",
  price_exceeded: "FİYAT AŞILDI",
};

const STATUS_COLORS = {
  finding: "var(--text-info)",
  found: "var(--text-success)",
  stopped: "var(--text-muted)",
  purchased: "var(--text-purple)",
  error: "var(--text-danger)",
  price_exceeded: "var(--text-warning)",
};

const BADGE_STYLE = (count) => ({
  minWidth: "24px",
  width: "auto",
  height: "24px",
  padding: "0 6px",
  backgroundColor: count > 0 ? "#10b981" : "#ef4444",
  boxShadow: count > 0
    ? "0 0 10px rgba(16, 185, 129, 0.6)"
    : "0 0 10px rgba(239, 68, 68, 0.6)",
  border: "1px solid rgba(255, 255, 255, 0.25)",
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
});

export default function SecondaryCard({ query, onRefresh, onClick }) {
  const {
    eventName,
    section,
    stubhubSection,
    minSeats,
    status,
    eventUrl,
    stubhubEventUrl,
    eventCountry,
    lastErrorMessage,
    orderNo,
    saleSite,
    description,
    eventDate,
    foundPrice,
    salePrice,
    saleCurrency,
    maxPrice,
    viagogoPrice,
    stubhubPrice,
    gigsbergPrice,
    gigsbergEventUrl,
    vividPrice,
    vividEventUrl,
    ticomboPrice,
    ticomboEventUrl,
    tixstockPrice,
    tixstockEventUrl,
    tixstockSection,
    viagogoPlacesCount,
    viagogoTotalPlacesCount,
    stubhubPlacesCount,
    stubhubTotalPlacesCount,
    gigsbergPlacesCount,
    gigsbergTotalPlacesCount,
    vividPlacesCount,
    vividTotalPlacesCount,
    ticomboPlacesCount,
    ticomboTotalPlacesCount,
    tixstockPlacesCount,
    tixstockTotalPlacesCount,
    bestSite,
    foundQuantity,
    placesCount,
    totalPlacesCount,
    viagogoError,
    stubhubError,
    gigsbergError,
    vividError,
    ticomboError,
    tixstockError,
    telegramNotify,
  } = query;

  // Flag code: ISO 3166-1 alpha-2 → lowercase, UK → gb
  const FLAG_CODE_MAP = { uk: "gb" };
  const rawCC = (eventCountry || "").toLowerCase();
  const flagCode = FLAG_CODE_MAP[rawCC] || rawCC;

  // Best link: prefer the site with the best price, fallback to any available
  const bestLink = bestSite === "tixstock" ? (tixstockEventUrl || ticomboEventUrl || vividEventUrl || gigsbergEventUrl || stubhubEventUrl || eventUrl)
    : bestSite === "ticombo"  ? (ticomboEventUrl  || tixstockEventUrl || vividEventUrl || gigsbergEventUrl || stubhubEventUrl || eventUrl)
    : bestSite === "vivid"    ? (vividEventUrl    || tixstockEventUrl || ticomboEventUrl || gigsbergEventUrl || stubhubEventUrl || eventUrl)
    : bestSite === "gigsberg" ? (gigsbergEventUrl || tixstockEventUrl || ticomboEventUrl || stubhubEventUrl || eventUrl)
    : bestSite === "stubhub"  ? (stubhubEventUrl  || tixstockEventUrl || ticomboEventUrl || eventUrl)
    : (eventUrl || stubhubEventUrl || gigsbergEventUrl || vividEventUrl || ticomboEventUrl || tixstockEventUrl);

  const displayStatus = getDisplayStatus(query);
  const statusLabel = STATUS_LABELS[displayStatus] || status;

  const currentPriority = query.priority ?? 5;
  const [localPriority, setLocalPriority] = useState(currentPriority);
  const [actionLoading, setActionLoading] = useState(false);
  const [localTelegramNotify, setLocalTelegramNotify] = useState(telegramNotify ?? false);
  const [copied, setCopied] = useState(false);

  // Date formatting
  let formattedDate = eventDate;
  if (eventDate && typeof eventDate === "string" && eventDate.includes("-")) {
    const datePart = eventDate.split("T")[0];
    const [year, month, day] = datePart.split("-");
    if (year && month && day) formattedDate = `${day}.${month}.${year}`;
  }

  // Profit/Loss
  let profitLossLine = null;
  let isProfit = null;
  if (
    (displayStatus === "found" || displayStatus === "price_exceeded" || displayStatus === "purchased") &&
    foundPrice != null && salePrice != null
  ) {
    const pl = salePrice - foundPrice;
    if (pl > 0) { isProfit = true; profitLossLine = formatPrice(pl, saleCurrency || "EUR"); }
    else if (pl < 0) { isProfit = false; profitLossLine = formatPrice(Math.abs(pl), saleCurrency || "EUR"); }
    else { isProfit = true; profitLossLine = `0\u00A0${saleCurrency || "EUR"}`; }
  }

  // Best site logo for found price
  const bestSiteLogo = bestSite ? SITE_LOGOS[bestSite] : null;
  const bestSiteLabel = bestSite ? SITE_LABELS[bestSite] : null;

  const handleAction = useCallback(async (e, action) => {
    e.stopPropagation();
    setActionLoading(true);
    try {
      if (action === "stop") await apiFetch(`/secondary/queries/${query.id}/stop`, { method: "PATCH" });
      else if (action === "resume") await apiFetch(`/secondary/queries/${query.id}/resume`, { method: "PATCH" });
      else if (action === "delete") await apiFetch(`/secondary/queries/${query.id}`, { method: "DELETE" });
      onRefresh?.();
    } catch (err) {
      console.error(`[secondary-card] ${action} error:`, err.message);
    } finally {
      setActionLoading(false);
    }
  }, [query.id, onRefresh]);

  const handlePriorityClick = useCallback(async (e, level) => {
    e.stopPropagation();
    setLocalPriority(level);
    try {
      await apiFetch(`/secondary/queries/${query.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ priority: level }),
      });
      onRefresh?.();
    } catch (err) {
      console.error("Failed to update priority:", err);
      setLocalPriority(currentPriority);
    }
  }, [query.id, currentPriority, onRefresh]);

  const handleOrderNoClick = (e) => {
    e.stopPropagation();
    if (orderNo) {
      navigator.clipboard.writeText(orderNo).catch(() => {});
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  const handleLinkClick = (e) => e.stopPropagation();

  const handleTelegramNotifyToggle = useCallback(async (e) => {
    e.stopPropagation();
    const newValue = !localTelegramNotify;
    setLocalTelegramNotify(newValue);
    try {
      await apiFetch(`/secondary/queries/${query.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ telegramNotify: newValue }),
      });
      onRefresh?.();
    } catch (err) {
      console.error("Failed to update telegramNotify:", err);
      setLocalTelegramNotify(!newValue);
    }
  }, [query.id, localTelegramNotify, onRefresh]);

  // Site-specific section display matching bestSite
  const requestedSection = (() => {
    if (bestSite === "stubhub") return query.stubhubSection || section;
    if (bestSite === "gigsberg") return query.gigsbergSection || section;
    if (bestSite === "vivid") return query.vividSection || section;
    if (bestSite === "ticombo") return query.ticomboSection || section;
    if (bestSite === "tixstock") return query.tixstockSection || section;
    return section || query.gigsbergSection || query.stubhubSection || query.vividSection || query.ticomboSection || query.tixstockSection;
  })();

  const displayFoundSection = (() => {
    if (bestSite === "stubhub") return query.stubhubFoundSection || query.foundSection;
    if (bestSite === "gigsberg") return query.gigsbergFoundSection || query.foundSection;
    if (bestSite === "vivid") return query.vividFoundSection || query.foundSection;
    if (bestSite === "ticombo") return query.ticomboFoundSection || query.foundSection;
    if (bestSite === "tixstock") return query.tixstockFoundSection || query.foundSection;
    return query.viagogoFoundSection || query.foundSection;
  })();

  return (
    <div className={styles.cardDiv} data-status={displayStatus} onClick={onClick} style={{ cursor: "pointer" }}>
      {/* ═══ Top bar: badges + logo + description + status ═══ */}
      <div className={styles.imgDiv}>
        <div className="flex items-center gap-3">
          {/* Total listing count (LEFT of logo) */}
          {totalPlacesCount != null && (
            <div
              className="flex items-center justify-center font-bold text-white text-xs rounded-full"
              style={BADGE_STYLE(totalPlacesCount)}
              title={`Toplam: ${totalPlacesCount} bilet`}
            >
              {totalPlacesCount}
            </div>
          )}

          {/* Secondary Logo + Country Flag */}
          <div className="flex flex-row items-center gap-2">
            <img src={SecondaryLogo} alt="Secondary" style={{ maxWidth: "120px", height: "auto" }} />
            {flagCode && (
              <div className="flex flex-row items-center gap-1">
                <span
                  className={`fi fi-${flagCode}`}
                  style={{ fontSize: "1.1rem", borderRadius: "2px" }}
                />
                <span className={`font-bold text-xs ${styles.textSecondary}`}>
                  {(eventCountry || "").toUpperCase()}
                </span>
              </div>
            )}
          </div>

          {/* Section-specific listing count (RIGHT of logo) */}
          {placesCount != null && (
            <div
              className="flex items-center justify-center font-bold text-white text-xs rounded-full"
              style={BADGE_STYLE(placesCount)}
              title={`Section: ${placesCount} listing`}
            >
              {placesCount}
            </div>
          )}
        </div>

        {description && (
          <p className={styles.description} style={{ position: "absolute" }}>
            <span className={`${styles.textSecondary} font-extrabold`}>NOT:</span> {description}
          </p>
        )}

        <p
          className={`font-bold text-2xl ${styles.statusText}`}
          style={{
            position: "absolute",
            left: "687px",
            top: "18px",
            display: "flex",
            alignItems: "center",
            gap: "8px",
            color: STATUS_COLORS[displayStatus] || "var(--text-secondary)"
          }}
        >
          {statusLabel}
          {foundQuantity && foundQuantity !== minSeats && (
            <span style={{ fontSize: "0.5em", color: "#f59e0b", fontWeight: 800 }}>
              ({foundQuantity}&apos;lü)
            </span>
          )}
        </p>
      </div>

      {/* ═══ Info grid: same 4-column layout as primary Card ═══ */}
      <div className={styles.infoDiv}>
        {/* Col 1: Order / Sale site */}
        <div className="flex flex-col items-center justify-center">
          {saleSite && (
            <div className={`${styles.saleSite} flex flex-col items-center justify-center gap-0.5`}>
              <span className={`${styles.textSecondary} font-extrabold`}>Satış Sitesi:</span>
              <span style={{ fontWeight: 800 }}>{saleSite}</span>
            </div>
          )}
          {orderNo && (
            <p
              className={styles.orderNo}
              onClick={handleOrderNoClick}
              title="Kopyalamak için tıkla"
              style={{ cursor: "copy", position: "relative" }}
            >
              <span style={{ fontWeight: 800 }}>Order:</span>{" "}
              <span style={{ fontWeight: 500 }}>{orderNo}</span>
              {copied && <span className={styles.copiedToast}>Kopyalandı!</span>}
            </p>
          )}
        </div>

        {/* Col 2: Event name + section info */}
        <div className="flex flex-col items-center px-6 w-full">
          {formattedDate && (
            <p className={`${styles.eventMeta} font-bold`}>{formattedDate}</p>
          )}
          <p className={`text-2xl font-bold text-center ${styles.eventTitle}`}>
            {eventName || "Unnamed Event"}
          </p>
          <p className={`text-lg font-bold ${styles.textMuted}`}>
            ARANAN: {requestedSection || "Tümü"}
            {minSeats && minSeats > 1 ? ` x ${minSeats}` : ""}
          </p>
          {displayFoundSection &&
            (displayStatus === "found" || displayStatus === "purchased" || displayStatus === "price_exceeded") && (
              <p
                className="text-md font-bold"
                style={{ color: displayStatus === "price_exceeded" ? "var(--text-warning)" : "var(--text-success)" }}
              >
                BULUNAN: {displayFoundSection}
              </p>
            )}
        </div>

        {/* Col 3: Prices */}
        <div className="flex flex-col items-start justify-center w-full pl-6">
          <div className={`text-xs font-bold flex flex-col gap-0.5 items-start ${styles.textSecondary}`}>
            {salePrice != null && (
              <p><span style={{ color: "var(--text-info)" }}>SATIŞ:</span> {formatPrice(salePrice, saleCurrency || "EUR")}</p>
            )}
            {maxPrice != null && (
              <p><span style={{ color: "var(--text-warning)" }}>MAX:</span> {formatPrice(maxPrice, "EUR")}</p>
            )}
            {(displayStatus === "found" || displayStatus === "price_exceeded" || displayStatus === "purchased") && foundPrice != null && (
              <p style={{ display: "flex", alignItems: "center", gap: "4px" }}>
                <span style={{ color: "var(--text-success)" }}>BULUNAN:</span>
                {bestSiteLogo && (
                  <img src={bestSiteLogo} alt={bestSiteLabel} style={{ height: "12px", width: "auto", opacity: 0.8 }} />
                )}
                {formatPrice(foundPrice, "EUR")}
              </p>
            )}
            {profitLossLine && (
              <p>
                <span className={styles.textMuted}>{isProfit === false ? "ZARAR:" : "KAR:"}</span>{" "}
                <span style={{ color: isProfit === false ? "var(--text-danger)" : "var(--text-success)" }}>{profitLossLine}</span>
              </p>
            )}
          </div>
          {status === "ERROR" && lastErrorMessage && (
            <p className={styles.errorMessage}>{lastErrorMessage}</p>
          )}
        </div>

        {/* Col 4: Notify toggle + Link */}
        <div className="flex flex-col items-center justify-center gap-1">
          {/* Notification toggle (on top) */}
          <button
            onClick={handleTelegramNotifyToggle}
            title={localTelegramNotify ? "Bildirim: AÇIK" : "Bildirim: KAPALI"}
            style={{
              fontSize: "18px",
              padding: "5px 8px",
              borderRadius: "8px",
              border: "1px solid",
              borderColor: localTelegramNotify ? "rgba(16, 185, 129, 0.5)" : "rgba(255,255,255,0.15)",
              backgroundColor: localTelegramNotify ? "rgba(16, 185, 129, 0.15)" : "rgba(255,255,255,0.05)",
              boxShadow: localTelegramNotify ? "0 0 12px rgba(16, 185, 129, 0.4)" : "none",
              color: localTelegramNotify ? "#10b981" : "rgba(255,255,255,0.3)",
              cursor: "pointer",
              transition: "all 0.2s ease",
              lineHeight: 1,
            }}
          >
            {localTelegramNotify ? "🔔" : "🔕"}
          </button>

          {/* Redirect button (below) */}
          {bestLink && (
            <a
              href={bestLink}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.eventLink}
              onClick={handleLinkClick}
              title="Bilete git"
            >
              ↗
            </a>
          )}
        </div>
      </div>

      {/* ═══ Priority dots — above footer ═══ */}
      <div className={styles.priorityRow}>
        <span>ÖNCELİK</span>
        <div className={styles.priorityDots}>
          {Array.from({ length: 10 }, (_, i) => {
            const level = i + 1;
            const isActive = level <= localPriority;
            let colorClass = "";
            if (isActive) {
              if (level <= 3) colorClass = styles.low;
              else if (level <= 6) colorClass = styles.medium;
              else if (level <= 8) colorClass = styles.high;
              else colorClass = styles.critical;
            }
            return (
              <div
                key={level}
                className={`${styles.priorityDot} ${colorClass}`}
                title={`Öncelik: ${level}`}
                onClick={(e) => handlePriorityClick(e, level)}
              />
            );
          })}
        </div>
        <span className={styles.priorityLabel}>{localPriority}/10</span>
      </div>

      {/* ═══ Footer: site prices & ticket counts ═══ */}
      <div className={styles.cardFooter}>
        {/* Viagogo */}
        <div className="flex flex-col items-center justify-center gap-0.5">
          <div className={styles.footerSite}>
            <img src={ViagogoLogo} alt="Viagogo" className={styles.footerSiteLogo} />
            <span className={styles.footerSiteLabel}>Viagogo:</span>
            <span className={styles.footerSitePrice}>
              {viagogoPrice != null ? (
                formatPrice(viagogoPrice, "EUR", true)
              ) : viagogoError ? (
                <span style={{ color: "#ef4444", fontWeight: 800 }} title={viagogoError}>Hata</span>
              ) : (
                "–"
              )}
            </span>
          </div>
          <div style={{ fontSize: "0.68rem", opacity: viagogoPrice != null ? 0.9 : 0.35, fontWeight: 700, display: "flex", gap: "4px" }}>
            <span style={{ color: viagogoPrice != null ? "#10b981" : "inherit" }} title="Viagogo Section bilet sayısı">
              Sec: {viagogoPlacesCount ?? (eventUrl ? placesCount : null) ?? 0}
            </span>
            <span style={{ color: "rgba(255,255,255,0.3)" }}>|</span>
            <span style={{ color: viagogoPrice != null ? "#60a5fa" : "inherit" }} title="Viagogo Toplam bilet sayısı">
              Top: {viagogoTotalPlacesCount ?? (eventUrl ? totalPlacesCount : null) ?? 0}
            </span>
          </div>
        </div>

        {/* StubHub */}
        <div className="flex flex-col items-center justify-center gap-0.5">
          <div className={styles.footerSite}>
            <img src={StubHubLogo} alt="StubHub" className={styles.footerSiteLogo} />
            <span className={styles.footerSiteLabel}>StubHub:</span>
            <span className={styles.footerSitePrice}>
              {stubhubPrice != null ? (
                formatPrice(stubhubPrice, "EUR", true)
              ) : stubhubError ? (
                <span style={{ color: "#ef4444", fontWeight: 800 }} title={stubhubError}>Hata</span>
              ) : (
                "–"
              )}
            </span>
          </div>
          <div style={{ fontSize: "0.68rem", opacity: stubhubPrice != null ? 0.9 : 0.35, fontWeight: 700, display: "flex", gap: "4px" }}>
            <span style={{ color: stubhubPrice != null ? "#10b981" : "inherit" }} title="StubHub Section bilet sayısı">
              Sec: {stubhubPlacesCount ?? 0}
            </span>
            <span style={{ color: "rgba(255,255,255,0.3)" }}>|</span>
            <span style={{ color: stubhubPrice != null ? "#60a5fa" : "inherit" }} title="StubHub Toplam bilet sayısı">
              Top: {stubhubTotalPlacesCount ?? 0}
            </span>
          </div>
        </div>

        {/* Gigsberg */}
        <div className="flex flex-col items-center justify-center gap-0.5">
          <div className={styles.footerSite}>
            <img src={GigsbergLogo} alt="Gigsberg" className={styles.footerSiteLogo} />
            <span className={styles.footerSiteLabel}>Gigsberg:</span>
            <span className={styles.footerSitePrice}>
              {gigsbergPrice != null ? (
                formatPrice(gigsbergPrice, "EUR", true)
              ) : gigsbergError ? (
                <span style={{ color: "#ef4444", fontWeight: 800 }} title={gigsbergError}>Hata</span>
              ) : (
                "–"
              )}
            </span>
          </div>
          <div style={{ fontSize: "0.68rem", opacity: gigsbergPrice != null ? 0.9 : 0.35, fontWeight: 700, display: "flex", gap: "4px" }}>
            <span style={{ color: gigsbergPrice != null ? "#10b981" : "inherit" }} title="Gigsberg Section bilet sayısı">
              Sec: {gigsbergPlacesCount ?? 0}
            </span>
            <span style={{ color: "rgba(255,255,255,0.3)" }}>|</span>
            <span style={{ color: gigsbergPrice != null ? "#60a5fa" : "inherit" }} title="Gigsberg Toplam bilet sayısı">
              Top: {gigsbergTotalPlacesCount ?? 0}
            </span>
          </div>
        </div>

        {/* Vivid */}
        <div className="flex flex-col items-center justify-center gap-0.5">
          <div className={styles.footerSite}>
            <img src={VividLogo} alt="Vivid" className={styles.footerSiteLogo} />
            <span className={styles.footerSiteLabel}>Vivid:</span>
            <span className={styles.footerSitePrice}>
              {vividPrice != null ? (
                formatPrice(vividPrice, "EUR", true)
              ) : vividError ? (
                <span style={{ color: "#ef4444", fontWeight: 800 }} title={vividError}>Hata</span>
              ) : (
                "–"
              )}
            </span>
          </div>
          <div style={{ fontSize: "0.68rem", opacity: vividPrice != null ? 0.9 : 0.35, fontWeight: 700, display: "flex", gap: "4px" }}>
            <span style={{ color: vividPrice != null ? "#10b981" : "inherit" }} title="Vivid Section bilet sayısı">
              Sec: {vividPlacesCount ?? 0}
            </span>
            <span style={{ color: "rgba(255,255,255,0.3)" }}>|</span>
            <span style={{ color: vividPrice != null ? "#60a5fa" : "inherit" }} title="Vivid Toplam bilet sayısı">
              Top: {vividTotalPlacesCount ?? 0}
            </span>
          </div>
        </div>

        {/* Ticombo */}
        <div className="flex flex-col items-center justify-center gap-0.5">
          <div className={styles.footerSite}>
            <img src={TicomboLogo} alt="Ticombo" className={styles.footerSiteLogo} />
            <span className={styles.footerSiteLabel}>Ticombo:</span>
            <span className={styles.footerSitePrice}>
              {ticomboPrice != null ? (
                formatPrice(ticomboPrice, "EUR", true)
              ) : ticomboError ? (
                <span style={{ color: "#ef4444", fontWeight: 800 }} title={ticomboError}>Hata</span>
              ) : (
                "–"
              )}
            </span>
          </div>
          <div style={{ fontSize: "0.68rem", opacity: ticomboPrice != null ? 0.9 : 0.35, fontWeight: 700, display: "flex", gap: "4px" }}>
            <span style={{ color: ticomboPrice != null ? "#10b981" : "inherit" }} title="Ticombo Section bilet sayısı">
              Sec: {ticomboPlacesCount ?? 0}
            </span>
            <span style={{ color: "rgba(255,255,255,0.3)" }}>|</span>
            <span style={{ color: ticomboPrice != null ? "#60a5fa" : "inherit" }} title="Ticombo Toplam bilet sayısı">
              Top: {ticomboTotalPlacesCount ?? 0}
            </span>
          </div>
        </div>

        {/* TixStock */}
        <div className="flex flex-col items-center justify-center gap-0.5">
          <div className={styles.footerSite}>
            <img src={TixStockLogo} alt="TixStock" className={styles.footerSiteLogo} />
            <span className={styles.footerSiteLabel}>TixStock:</span>
            <span className={styles.footerSitePrice}>
              {tixstockPrice != null ? (
                formatPrice(tixstockPrice, "EUR", true)
              ) : tixstockError ? (
                <span style={{ color: "#ef4444", fontWeight: 800 }} title={tixstockError}>Hata</span>
              ) : (
                "–"
              )}
            </span>
          </div>
          <div style={{ fontSize: "0.68rem", opacity: tixstockPrice != null ? 0.9 : 0.35, fontWeight: 700, display: "flex", gap: "4px" }}>
            <span style={{ color: tixstockPrice != null ? "#10b981" : "inherit" }} title="TixStock Section bilet sayısı">
              Sec: {tixstockPlacesCount ?? 0}
            </span>
            <span style={{ color: "rgba(255,255,255,0.3)" }}>|</span>
            <span style={{ color: tixstockPrice != null ? "#60a5fa" : "inherit" }} title="TixStock Toplam bilet sayısı">
              Top: {tixstockTotalPlacesCount ?? 0}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
