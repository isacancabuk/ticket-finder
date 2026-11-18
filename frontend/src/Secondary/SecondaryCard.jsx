import { useState, useCallback } from "react";
import { useAuth } from "../AuthContext";
import { apiFetch } from "../api";
import styles from "../Shared/Card.module.css";
import "/node_modules/flag-icons/css/flag-icons.min.css";
import { toStubhubRedirectUrl } from "./utils/urlHelpers";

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

const SALE_SITE_LOGOS = {
  Viagogo: ViagogoLogo,
  ViaGogo: ViagogoLogo,
  StubHub: StubHubLogo,
  Stubhub: StubHubLogo,
  Gigsberg: GigsbergLogo,
  Vivid: VividLogo,
  Ticombo: TicomboLogo,
  TixStock: TixStockLogo,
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
  if (query.status === "STOPPED") return "stopped";
  if (query.status === "ERROR") return "error";
  if (query.priceExceeded && query.foundPrice != null) return "price_exceeded";
  if (query.status === "FOUND" || query.isAvailable) return "found";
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

const STATUS_CLASS_MAP = {
  finding: styles.statusFinding,
  found: styles.statusFound,
  stopped: styles.statusStopped,
  purchased: styles.statusPurchased,
  error: styles.statusError,
  price_exceeded: styles.statusPriceExceeded,
};

/** Alt satırdaki site adı: kartta o sitenin linki varsa etkinlik sayfasını yeni sekmede açar */
function FooterSiteHead({ logo, label, url }) {
  const content = (
    <>
      <img src={logo} alt={label} className={styles.footerSiteLogo} />
      <span className={styles.footerSiteLabel}>{label}:</span>
    </>
  );
  if (!/^https?:\/\//i.test(url || "")) return content;
  return (
    <a
      className={styles.footerSiteLink}
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={`${label} sayfasını aç`}
      onClick={(e) => e.stopPropagation()}
    >
      {content}
    </a>
  );
}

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

  const cleanTicomboUrl = (url) => {
    if (!url || typeof url !== "string") return url;
    if (!url.includes("ticombo.com")) return url;
    const m = url.match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i);
    if (!m) return url;
    const p = url.split("?")[0].replace(/^https?:\/\/[^\/]+/, "").split("/").filter(Boolean);
    if (p.length === 4 && p[1]?.endsWith("-tickets") && !p[2]?.endsWith("-tickets")) {
      return `https://www.ticombo.com/${p[0] || "en"}/discover/event/${m[1]}?quantity=0`;
    }
    return url;
  };
  const safeTicomboUrl = cleanTicomboUrl(ticomboEventUrl);
  const safeViagogoUrl = toStubhubRedirectUrl(eventUrl, query.minSeats);

  // Best link: prefer the site with the best price, fallback to any available
  const bestLink = bestSite === "tixstock" ? (tixstockEventUrl || safeTicomboUrl || vividEventUrl || gigsbergEventUrl || stubhubEventUrl || safeViagogoUrl)
    : bestSite === "ticombo"  ? (safeTicomboUrl  || tixstockEventUrl || vividEventUrl || gigsbergEventUrl || stubhubEventUrl || safeViagogoUrl)
    : bestSite === "vivid"    ? (vividEventUrl    || tixstockEventUrl || safeTicomboUrl || gigsbergEventUrl || stubhubEventUrl || safeViagogoUrl)
    : bestSite === "gigsberg" ? (gigsbergEventUrl || tixstockEventUrl || safeTicomboUrl || stubhubEventUrl || safeViagogoUrl)
    : bestSite === "stubhub"  ? (stubhubEventUrl  || tixstockEventUrl || safeTicomboUrl || safeViagogoUrl)
    : (safeViagogoUrl || stubhubEventUrl || gigsbergEventUrl || vividEventUrl || safeTicomboUrl || tixstockEventUrl);

  const displayStatus = getDisplayStatus(query);
  const statusLabel = STATUS_LABELS[displayStatus] || status;

  // Primary / Secondary işlemleri yalnızca admin (broker hesapları yalnızca ilan fiyatlandırma için)
  const { isAdmin: isAuthenticated } = useAuth();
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
    if (!isAuthenticated) {
      window.dispatchEvent(new CustomEvent("auth-unauthorized"));
      return;
    }
    setActionLoading(true);
    try {
      let res;
      if (action === "stop") res = await apiFetch(`/secondary/queries/${query.id}/stop`, { method: "PATCH" });
      else if (action === "resume") res = await apiFetch(`/secondary/queries/${query.id}/resume`, { method: "PATCH" });
      else if (action === "delete") res = await apiFetch(`/secondary/queries/${query.id}`, { method: "DELETE" });
      if (res && !res.ok) return;
      onRefresh?.();
    } catch (err) {
      console.error(`[secondary-card] ${action} error:`, err.message);
    } finally {
      setActionLoading(false);
    }
  }, [query.id, isAuthenticated, onRefresh]);

  const handlePriorityClick = useCallback(async (e, level) => {
    e.stopPropagation();
    if (!isAuthenticated) {
      window.dispatchEvent(new CustomEvent("auth-unauthorized"));
      return;
    }
    setLocalPriority(level);
    try {
      const res = await apiFetch(`/secondary/queries/${query.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ priority: level }),
      });
      if (!res.ok) {
        setLocalPriority(currentPriority);
        return;
      }
      onRefresh?.();
    } catch (err) {
      console.error("Failed to update priority:", err);
      setLocalPriority(currentPriority);
    }
  }, [query.id, currentPriority, isAuthenticated, onRefresh]);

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
    if (!isAuthenticated) {
      window.dispatchEvent(new CustomEvent("auth-unauthorized"));
      return;
    }
    const newValue = !localTelegramNotify;
    setLocalTelegramNotify(newValue);
    try {
      const res = await apiFetch(`/secondary/queries/${query.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ telegramNotify: newValue }),
      });
      if (!res.ok) {
        setLocalTelegramNotify(!newValue);
        return;
      }
      onRefresh?.();
    } catch (err) {
      console.error("Failed to update telegramNotify:", err);
      setLocalTelegramNotify(!newValue);
    }
  }, [query.id, localTelegramNotify, isAuthenticated, onRefresh]);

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
    <div className={styles.cardDiv} data-status={displayStatus} onClick={onClick}>
      {/* ── 1. Top Header Grid (Cols: 3 - 5 - 4) ── */}
      <div className={styles.gridHeader}>
        {/* Col 1-3: NOT: ${description} */}
        <div className={styles.gridHeaderDesc}>
          {description && (
            <p className={styles.description}>
              <span className={`${styles.textSecondary} font-extrabold`}>NOT:</span> {description}
            </p>
          )}
        </div>

        {/* Col 4-8: TopValue & SiteLogo & DomainLogo & SecValue */}
        <div className={styles.gridHeaderBrand}>
          {/* Total listing count (LEFT of logo) */}
          {totalPlacesCount != null && (
            <div
              className={styles.placesBadge}
              data-available={totalPlacesCount > 0}
              title={`Toplam: ${totalPlacesCount} bilet`}
            >
              {totalPlacesCount}
            </div>
          )}

          {/* Secondary Logo + Country Flag */}
          <div className={styles.flagWrapper}>
            <img src={SecondaryLogo} alt="Secondary" className={styles.secondaryLogo} />
            {flagCode && (
              <div className={styles.flagWrapper}>
                <span className={`fi fi-${flagCode} ${styles.flagIcon}`} />
                <span className={styles.flagCode}>
                  {(eventCountry || "").toUpperCase()}
                </span>
              </div>
            )}
          </div>

          {/* Section-specific listing count (RIGHT of logo) */}
          {placesCount != null && (
            <div
              className={styles.placesBadge}
              data-available={placesCount > 0}
              title={`Section: ${placesCount} listing`}
            >
              {placesCount}
            </div>
          )}
        </div>

        {/* Col 9-12: ${status} */}
        <div className={styles.gridHeaderStatus}>
          <p className={`${styles.statusText} ${STATUS_CLASS_MAP[displayStatus] || styles.textSecondary}`}>
            {statusLabel}
            {query.isExpired && (
              <span className={styles.expiredBadge}>
                ⏰ TARİH GEÇTİ
              </span>
            )}
            {foundQuantity && foundQuantity !== minSeats && bestSite !== "gigsberg" && (
              <span className={styles.foundQuantityBadge}>
                ({(() => {
                  const n = parseInt(foundQuantity, 10);
                  if (isNaN(n)) return `${foundQuantity}'li`;
                  if ([1, 2, 5, 7, 8].includes(n)) return `${n}'li`;
                  if ([3, 4].includes(n)) return `${n}'lü`;
                  if ([6].includes(n)) return `${n}'lı`;
                  if ([9, 10].includes(n)) return `${n}'lu`;
                  return `${n}'li`;
                })()})
              </span>
            )}
          </p>
        </div>
      </div>

      {/* ── 2. Main Body Grid (Cols: 2 - 6 - 3 - 1) ── */}
      <div className={styles.gridBody}>
        {/* Col 1: Order / Sale site */}
        <div className={styles.gridBodyOrder}>
          {saleSite && (
            <div className={styles.saleSite}>
              <span className={styles.saleSiteLabel}>Satış Sitesi:</span>
              <div className={styles.saleSiteBrand}>
                {SALE_SITE_LOGOS[saleSite] && (
                  <img src={SALE_SITE_LOGOS[saleSite]} alt={saleSite} className={styles.saleSiteLogo} />
                )}
                <span className={styles.saleSiteName}>{saleSite}</span>
              </div>
            </div>
          )}
          {orderNo && (
            <p
              className={styles.orderNo}
              onClick={handleOrderNoClick}
              title="Kopyalamak için tıkla"
            >
              <span className={styles.orderNoLabel}>Order:</span>
              <span className={styles.orderNoValue}>{orderNo}</span>
              {copied && <span className={styles.copiedToast}>Kopyalandı!</span>}
            </p>
          )}
        </div>

        {/* Col 2: Event name + section info */}
        <div className={styles.gridBodyEvent}>
          {formattedDate && (
            <p className={styles.eventMeta}>{formattedDate}</p>
          )}
          <p className={styles.eventTitle}>
            {eventName || "Unnamed Event"}
          </p>
          <p className={styles.requestedSection}>
            ARANAN: {requestedSection || "Tümü"}
            {minSeats && minSeats > 1 ? ` x ${minSeats}` : ""}
          </p>
          {displayFoundSection &&
            (displayStatus === "found" || displayStatus === "purchased" || displayStatus === "price_exceeded") && (
              <p className={displayStatus === "price_exceeded" ? styles.foundSectionExceeded : styles.foundSection}>
                BULUNAN: {displayFoundSection}
              </p>
            )}
        </div>

        {/* Col 3: Prices */}
        <div className={styles.gridBodyPrices}>
          <div className={styles.priceList}>
            {salePrice != null && (
              <p className={styles.priceRow}>
                <span className={styles.priceLabelSale}>SATIŞ:</span> {formatPrice(salePrice, saleCurrency || "EUR")}
              </p>
            )}
            {maxPrice != null && (
              <p className={styles.priceRow}>
                <span className={styles.priceLabelMax}>MAX:</span> {formatPrice(maxPrice, "EUR")}
              </p>
            )}
            {(displayStatus === "found" || displayStatus === "price_exceeded" || displayStatus === "purchased") && foundPrice != null && (
              <p className={styles.priceRow}>
                <span className={styles.priceLabelFound}>BULUNAN:</span>
                {bestSiteLogo && (
                  <img src={bestSiteLogo} alt={bestSiteLabel} className={styles.priceBestSiteLogo} />
                )}
                {formatPrice(foundPrice, "EUR")}
              </p>
            )}
            {profitLossLine && (
              <p className={styles.priceRow}>
                <span className={styles.priceProfitLossLabel}>{isProfit === false ? "ZARAR:" : "KAR:"}</span>{" "}
                <span className={isProfit === false ? styles.priceValueLoss : styles.priceValueProfit}>{profitLossLine}</span>
              </p>
            )}
          </div>
          {status === "ERROR" && lastErrorMessage && (
            <p className={styles.errorMessage}>{lastErrorMessage}</p>
          )}
        </div>

        {/* Col 4: Notify toggle + Link */}
        <div className={styles.gridBodyActions}>
          {/* Notification toggle (on top) */}
          <button
            onClick={handleTelegramNotifyToggle}
            title={localTelegramNotify ? "Bildirim: AÇIK" : "Bildirim: KAPALI"}
            className={styles.notifyBtn}
            data-active={localTelegramNotify}
            aria-label={localTelegramNotify ? "Bildirimi Kapat" : "Bildirimi Aç"}
          >
            {localTelegramNotify ? (
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                <path d="M13.73 21a2 2 0 0 1-3.46 0" />
              </svg>
            ) : (
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                <path d="M18.63 13A17.89 17.89 0 0 1 18 8" />
                <path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14" />
                <path d="M18 8a6 6 0 0 0-9.33-5" />
                <line x1="1" y1="1" x2="23" y2="23" />
              </svg>
            )}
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
              aria-label="Bilete git"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                <line x1="7" y1="17" x2="17" y2="7" />
                <polyline points="7 7 17 7 17 17" />
              </svg>
            </a>
          )}
        </div>
      </div>

      {/* ── 3. Priority dots (Full width 12 cols) ── */}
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

      {/* ── 4. Footer: 6 Sites x 2 cols = 12 Columns ── */}
      <div className={styles.cardFooter}>
        {/* Viagogo */}
        <div className={styles.footerSiteCol}>
          <div className={styles.footerSite}>
            <FooterSiteHead logo={ViagogoLogo} label="Viagogo" url={safeViagogoUrl} />
            <span className={styles.footerSitePrice}>
              {viagogoPrice != null ? (
                formatPrice(viagogoPrice, "EUR", true)
              ) : viagogoError ? (
                <span className={styles.footerSiteError} title={viagogoError}>Hata</span>
              ) : eventUrl ? (
                <span className={styles.footerSiteFinding}>Aranıyor</span>
              ) : (
                "–"
              )}
            </span>
          </div>
          <div className={styles.footerSiteSubStats} data-has-price={viagogoPrice != null}>
            <span className={viagogoPrice != null ? styles.statSecActive : styles.statSec} title="Viagogo Section bilet sayısı">
              Sec: {viagogoPlacesCount ?? (eventUrl ? placesCount : null) ?? 0}
            </span>
            <span className={styles.statDivider}>|</span>
            <span className={viagogoPrice != null ? styles.statTopActive : styles.statTop} title="Viagogo Toplam bilet sayısı">
              Top: {viagogoTotalPlacesCount ?? (eventUrl ? totalPlacesCount : null) ?? 0}
            </span>
          </div>
        </div>

        {/* StubHub */}
        <div className={styles.footerSiteCol}>
          <div className={styles.footerSite}>
            <FooterSiteHead logo={StubHubLogo} label="StubHub" url={stubhubEventUrl} />
            <span className={styles.footerSitePrice}>
              {stubhubPrice != null ? (
                formatPrice(stubhubPrice, "EUR", true)
              ) : stubhubError ? (
                <span className={styles.footerSiteError} title={stubhubError}>Hata</span>
              ) : stubhubEventUrl ? (
                <span className={styles.footerSiteFinding}>Aranıyor</span>
              ) : (
                "–"
              )}
            </span>
          </div>
          <div className={styles.footerSiteSubStats} data-has-price={stubhubPrice != null}>
            <span className={stubhubPrice != null ? styles.statSecActive : styles.statSec} title="StubHub Section bilet sayısı">
              Sec: {stubhubPlacesCount ?? 0}
            </span>
            <span className={styles.statDivider}>|</span>
            <span className={stubhubPrice != null ? styles.statTopActive : styles.statTop} title="StubHub Toplam bilet sayısı">
              Top: {stubhubTotalPlacesCount ?? 0}
            </span>
          </div>
        </div>

        {/* Gigsberg */}
        <div className={styles.footerSiteCol}>
          <div className={styles.footerSite}>
            <FooterSiteHead logo={GigsbergLogo} label="Gigsberg" url={gigsbergEventUrl} />
            <span className={styles.footerSitePrice}>
              {gigsbergPrice != null ? (
                formatPrice(gigsbergPrice, "EUR", true)
              ) : gigsbergError ? (
                <span className={styles.footerSiteError} title={gigsbergError}>Hata</span>
              ) : gigsbergEventUrl ? (
                <span className={styles.footerSiteFinding}>Aranıyor</span>
              ) : (
                "–"
              )}
            </span>
          </div>
          <div className={styles.footerSiteSubStats} data-has-price={gigsbergPrice != null}>
            <span className={gigsbergPrice != null ? styles.statSecActive : styles.statSec} title="Gigsberg Section bilet sayısı">
              Sec: {gigsbergPlacesCount ?? 0}
            </span>
            <span className={styles.statDivider}>|</span>
            <span className={gigsbergPrice != null ? styles.statTopActive : styles.statTop} title="Gigsberg Toplam bilet sayısı">
              Top: {gigsbergTotalPlacesCount ?? 0}
            </span>
          </div>
        </div>

        {/* Vivid */}
        <div className={styles.footerSiteCol}>
          <div className={styles.footerSite}>
            <FooterSiteHead logo={VividLogo} label="Vivid" url={vividEventUrl} />
            <span className={styles.footerSitePrice}>
              {vividPrice != null ? (
                formatPrice(vividPrice, "EUR", true)
              ) : vividError ? (
                <span className={styles.footerSiteError} title={vividError}>Hata</span>
              ) : vividEventUrl ? (
                <span className={styles.footerSiteFinding}>Aranıyor</span>
              ) : (
                "–"
              )}
            </span>
          </div>
          <div className={styles.footerSiteSubStats} data-has-price={vividPrice != null}>
            <span className={vividPrice != null ? styles.statSecActive : styles.statSec} title="Vivid Section bilet sayısı">
              Sec: {vividPlacesCount ?? 0}
            </span>
            <span className={styles.statDivider}>|</span>
            <span className={vividPrice != null ? styles.statTopActive : styles.statTop} title="Vivid Toplam bilet sayısı">
              Top: {vividTotalPlacesCount ?? 0}
            </span>
          </div>
        </div>

        {/* Ticombo */}
        <div className={styles.footerSiteCol}>
          <div className={styles.footerSite}>
            <FooterSiteHead logo={TicomboLogo} label="Ticombo" url={safeTicomboUrl} />
            <span className={styles.footerSitePrice}>
              {ticomboPrice != null ? (
                formatPrice(ticomboPrice, "EUR", true)
              ) : ticomboError ? (
                <span className={styles.footerSiteError} title={ticomboError}>Hata</span>
              ) : ticomboEventUrl ? (
                <span className={styles.footerSiteFinding}>Aranıyor</span>
              ) : (
                "–"
              )}
            </span>
          </div>
          <div className={styles.footerSiteSubStats} data-has-price={ticomboPrice != null}>
            <span className={ticomboPrice != null ? styles.statSecActive : styles.statSec} title="Ticombo Section bilet sayısı">
              Sec: {ticomboPlacesCount ?? 0}
            </span>
            <span className={styles.statDivider}>|</span>
            <span className={ticomboPrice != null ? styles.statTopActive : styles.statTop} title="Ticombo Toplam bilet sayısı">
              Top: {ticomboTotalPlacesCount ?? 0}
            </span>
          </div>
        </div>

        {/* TixStock */}
        <div className={styles.footerSiteCol}>
          <div className={styles.footerSite}>
            <FooterSiteHead logo={TixStockLogo} label="TixStock" url={tixstockEventUrl} />
            <span className={styles.footerSitePrice}>
              {tixstockPrice != null ? (
                formatPrice(tixstockPrice, "EUR", true)
              ) : tixstockError ? (
                <span className={styles.footerSiteError} title={tixstockError}>Hata</span>
              ) : tixstockEventUrl ? (
                <span className={styles.footerSiteFinding}>Aranıyor</span>
              ) : (
                "–"
              )}
            </span>
          </div>
          <div className={styles.footerSiteSubStats} data-has-price={tixstockPrice != null}>
            <span className={tixstockPrice != null ? styles.statSecActive : styles.statSec} title="TixStock Section bilet sayısı">
              Sec: {tixstockPlacesCount ?? 0}
            </span>
            <span className={styles.statDivider}>|</span>
            <span className={tixstockPrice != null ? styles.statTopActive : styles.statTop} title="TixStock Toplam bilet sayısı">
              Top: {tixstockTotalPlacesCount ?? 0}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
