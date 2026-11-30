import { useState, useCallback } from "react";
import { useRevalidator } from "react-router-dom";
import { useAuth } from "../AuthContext";
import { apiFetch } from "../api";
import styles from "../Shared/Card.module.css";
import "/node_modules/flag-icons/css/flag-icons.min.css";

import ViagogoLogo from "../assets/ViaGogo.png";
import TixStockLogo from "../assets/TixStock.png";
import VividLogo from "../assets/Vivid.png";
import GigsbergLogo from "../assets/Gigsberg.jpg";
import StubHubLogo from "../assets/StubHub.png";
import TicomboLogo from "../assets/Ticombo.png";
import EventimLogo from "../assets/eventim.png";
import FeverLogo from "../assets/fever.png";

const SALE_SITE_LOGOS = {
  ViaGogo: ViagogoLogo,
  TixStock: TixStockLogo,
  Vivid: VividLogo,
  Gigsberg: GigsbergLogo,
  StubHub: StubHubLogo,
  Ticombo: TicomboLogo,
};

const DOMAIN_CURRENCY = {
  DE: "EUR",
  UK: "GBP",
  ES: "EUR",
  NL: "EUR",
  PL: "PLN",
  BE: "EUR",
  SE: "SEK",
  CH: "CHF",
  AT: "EUR",
  DK: "DKK",
  CZ: "CZK",
  MX: "MXN",
  AU: "AUD",
  AE: "AED",
  FI: "EUR",
  SG: "SGD",
  FR: "EUR",
  FIFA: "USD",
  FIFA_SHOP: "USD",
  IT: "EUR",
  ANDRE: "EUR",
  HU: "HUF",
  STDEFRANCE: "EUR",
  FEVER: "EUR",
};

const SEAT_COUNT_DOMAINS = ["FR", "BE", "CH", "AT", "DK", "CZ", "AE", "FI", "SG", "DE", "ES", "NL", "PL", "SE", "UK", "MX", "AU", "FIFA", "FIFA_SHOP", "IT", "ANDRE", "HU", "STDEFRANCE", "FEVER"];

function formatPrice(cents, currencyCode) {
  if (cents == null) return "–";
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

// Frontend Status etiketleri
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

export default function Card({ query, onClick }) {
  const {
    site,
    eventName,
    domain,
    section,
    minSeats,
    status,
    eventUrl,
    lastErrorMessage,
    orderNo,
    saleSite,
    description,
    eventLocation,
    eventDate,
    foundPrice,
    salePrice,
    salePriceCurrency,
    salePriceInEUR,
    foundPriceInEUR,
    maxPrice,
    gogoPrice,
    tixPrice,
    seanceDate,
    priority,
    secondaryPrices,
    telegramNotify,
  } = query;
  const currentPriority = priority ?? 5;
  const isFifa = domain === "FIFA" || domain === "FIFA_SHOP";
  const isAndre = domain === "ANDRE";
  const isTicketOne = site === "TICKETONE";
  const isEventim = site === "EVENTIM";
  const isFuncode = site === "FUNCODE";
  const isFansale = site === "FANSALE";
  const isStDefrance = domain === "STDEFRANCE";
  const isFever = site === "FEVER" || domain === "FEVER";
  const isCustomBrand = isFifa || isAndre || isTicketOne || isEventim || isFuncode || isFansale || isStDefrance || isFever;
  const siteName = isFifa ? "FifaLogo.svg" : isAndre ? "AndreRieu" : isTicketOne ? "TicketOne.svg" : isFuncode ? "funcode" : isFansale ? "fansale" : isStDefrance ? "stdefrance.svg" : "TicketMaster";
  const imgUrl = isEventim ? EventimLogo : isFever ? FeverLogo : new URL(`../assets/${siteName}.png`, import.meta.url).href;
  const displayStatus = getDisplayStatus(query);
  const statusLabel = STATUS_LABELS[displayStatus] || status;
  // flag-icons uses ISO 3166-1 alpha-2: UK → gb
  const FLAG_CODE_MAP = { uk: "gb" };
  const rawCode = domain?.toLowerCase() || "de";
  const countryCode = FLAG_CODE_MAP[rawCode] || rawCode;

  // Currency resolution
  const foundCurrency = query.priceCurrency || DOMAIN_CURRENCY[domain] || "EUR";
  const saleCurrency = salePriceCurrency || "EUR";

  // Event yer ve tarih formatlama
  let formattedDate = eventDate;
  if (eventDate) {
    let dateStr =
      eventDate instanceof Date ? eventDate.toISOString() : eventDate;
    if (typeof dateStr === "string" && dateStr.includes("-")) {
      const datePart = dateStr.split("T")[0];
      const [year, month, day] = datePart.split("-");
      if (year && month && day) {
        formattedDate = `${day}.${month}.${year}`;
      }
    }
  }
  const metaParts = [eventLocation, formattedDate].filter(Boolean);
  const metaLine = metaParts.length > 0 ? metaParts.join(" • ") : null;

  let profitLossLine = null;
  const profitLoss = query.profitLoss;
  const profitLossCurrency = query.profitLossCurrency;
  let isProfit = null;
  if (
    (displayStatus === "found" ||
      displayStatus === "price_exceeded" ||
      displayStatus === "purchased") &&
    foundPrice != null &&
    salePrice != null
  ) {
    if (profitLoss != null && profitLossCurrency) {
      if (profitLoss > 0) {
        isProfit = true;
        profitLossLine = formatPrice(profitLoss, profitLossCurrency);
      } else if (profitLoss < 0) {
        isProfit = false;
        profitLossLine = formatPrice(Math.abs(profitLoss), profitLossCurrency);
      } else {
        isProfit = true;
        profitLossLine = `0\u00A0${profitLossCurrency}`;
      }
    } else {
      profitLossLine = "–";
    }
  }

  const handleLinkClick = (e) => {
    // URL'ye tıklarken modalın açılmasını engeller
    e.stopPropagation();
  };

  // Primary / Secondary işlemleri yalnızca admin (broker hesapları yalnızca ilan fiyatlandırma için)
  const { isAdmin: isAuthenticated } = useAuth();
  const [copied, setCopied] = useState(false);
  const [descCopied, setDescCopied] = useState(false);
  const [localPriority, setLocalPriority] = useState(currentPriority);
  const [localTelegramNotify, setLocalTelegramNotify] = useState(telegramNotify ?? true);
  const revalidator = useRevalidator();

  const handlePriorityClick = useCallback(async (e, level) => {
    e.stopPropagation();
    if (!isAuthenticated) {
      window.dispatchEvent(new CustomEvent("auth-unauthorized"));
      return;
    }
    setLocalPriority(level);
    try {
      const res = await apiFetch(`/queries/${query.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ priority: level }),
      });
      if (!res.ok) {
        setLocalPriority(currentPriority);
        return;
      }
      revalidator.revalidate();
    } catch (err) {
      console.error("Failed to update priority:", err);
      setLocalPriority(currentPriority);
    }
  }, [query.id, currentPriority, isAuthenticated, revalidator]);

  const handleOrderNoClick = (e) => {
    e.stopPropagation();
    if (orderNo) {
      navigator.clipboard.writeText(orderNo).catch(() => {});
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  const handleDescriptionClick = (e) => {
    e.stopPropagation();
    if (description) {
      navigator.clipboard.writeText(description).catch(() => {});
      setDescCopied(true);
      setTimeout(() => setDescCopied(false), 1500);
    }
  };

  const handleTelegramNotifyToggle = useCallback(async (e) => {
    e.stopPropagation();
    if (!isAuthenticated) {
      window.dispatchEvent(new CustomEvent("auth-unauthorized"));
      return;
    }
    const newValue = !localTelegramNotify;
    setLocalTelegramNotify(newValue);
    try {
      const res = await apiFetch(`/queries/${query.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ telegramNotify: newValue }),
      });
      if (!res.ok) {
        setLocalTelegramNotify(!newValue);
        return;
      }
      revalidator.revalidate();
    } catch (err) {
      console.error("Failed to update telegramNotify:", err);
      setLocalTelegramNotify(!newValue);
    }
  }, [query.id, localTelegramNotify, isAuthenticated, revalidator]);

  return (
    <div
      className={styles.cardDiv}
      data-status={displayStatus}
      onClick={() => onClick(query)}
    >
      {/* ── 1. Top Header Grid (Cols: 3 - 5 - 4) ── */}
      <div className={styles.gridHeader}>
        {/* Col 1-3: NOT: ${description} */}
        <div className={styles.gridHeaderDesc}>
          {description && (
            <p 
              className={styles.description} 
              title="Kopyalamak için tıkla"
              onClick={handleDescriptionClick}
            >
              <span className={`${styles.textSecondary} font-extrabold`}>NOT:</span>{" "}
              {description}
              {descCopied && (
                <span className={styles.descToast}>
                  Kopyalandı!
                </span>
              )}
            </p>
          )}
        </div>

        {/* Col 4-8: TopValue & SiteLogo & DomainLogo & SecValue */}
        <div className={styles.gridHeaderBrand}>
          {SEAT_COUNT_DOMAINS.includes(domain) && query.placesCount != null && (
            <div
              className={styles.placesBadge}
              data-available={query.placesCount > 0}
              title={`Mevcut Bilet Sayısı: ${query.placesCount}`}
            >
              {query.placesCount}
            </div>
          )}
          <img
            src={imgUrl}
            alt={site}
            className={isFifa ? styles.fifaLogo : styles.brandLogo}
          />
          {!isCustomBrand && (
            <div className={styles.flagWrapper}>
              <span className={`fi fi-${countryCode} ${styles.flagIcon}`}></span>
              <span className={styles.flagCode}>
                {domain || "DE"}
              </span>
            </div>
          )}
          {isTicketOne && (
            <div className={styles.flagWrapper}>
              <span className={`fi fi-${countryCode} ${styles.flagIcon}`}></span>
              <span className={styles.flagCode}>
                IT
              </span>
            </div>
          )}
          {isEventim && (
            <div className={styles.flagWrapper}>
              <span className={`fi fi-${countryCode} ${styles.flagIcon}`}></span>
              <span className={styles.flagCode}>
                {domain || "DE"}
              </span>
            </div>
          )}
          {isFuncode && (
            <div className={styles.flagWrapper}>
              <span className={`fi fi-${countryCode} ${styles.flagIcon}`}></span>
              <span className={styles.flagCode}>
                HU
              </span>
            </div>
          )}
          {isFansale && (
            <div className={styles.flagWrapper}>
              <span className={`fi fi-${countryCode} ${styles.flagIcon}`}></span>
              <span className={styles.flagCode}>
                IT
              </span>
            </div>
          )}
          {isStDefrance && (
            <div className={styles.flagWrapper}>
              <span className={`fi fi-fr ${styles.flagIcon}`}></span>
              <span className={styles.flagCode}>
                FR
              </span>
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
          </p>
        </div>
      </div>

      {/* ── 2. Main Body Grid (Cols: 2 - 6 - 3 - 1) ── */}
      <div className={styles.gridBody}>
        {/* Col 1-2: Satış Sitesi & Order No */}
        <div className={styles.gridBodyOrder}>
          {saleSite && (
            <div className={styles.saleSite}>
              <span className={styles.saleSiteLabel}>
                Satış Sitesi:
              </span>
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
              <span className={styles.orderNoLabel}>Order:</span>{" "}
              <span className={styles.orderNoValue}>{orderNo}</span>
              {copied && (
                <span className={styles.copiedToast}>Kopyalandı!</span>
              )}
            </p>
          )}
        </div>

        {/* Col 3-8: Event Location & Date & Name & Sections */}
        <div className={styles.gridBodyEvent}>
          {metaLine && <p className={styles.eventMeta}>{metaLine}</p>}
          <p className={styles.eventTitle}>
            {eventName || "Unknown Event"}
          </p>
          {seanceDate && (
            <p className={styles.seanceDate}>
              Seçilen Seans: {seanceDate}
            </p>
          )}
          <p className={styles.requestedSection}>
            ARANAN: {section || "Tümü"}
            {minSeats && minSeats > 1 ? ` x ${minSeats}` : ""}
          </p>
          {query.foundSection &&
            (displayStatus === "found" ||
              displayStatus === "purchased" ||
              displayStatus === "price_exceeded") && (
              <p className={displayStatus === "price_exceeded" ? styles.foundSectionExceeded : styles.foundSection}>
                BULUNAN: {query.foundSection}
              </p>
            )}
        </div>

        {/* Col 9-11: Price List */}
        <div className={styles.gridBodyPrices}>
          <div className={styles.priceList}>
             {salePrice != null && (
                 <p className={styles.priceRow}>
                    <span className={styles.priceLabelSale}>SATIŞ:</span> {formatPrice(salePrice, saleCurrency)}
                    {salePriceInEUR != null && salePriceCurrency !== "EUR" && ` (${formatPrice(salePriceInEUR, "EUR")})`}
                 </p>
             )}
             {maxPrice != null && (
                 <p className={styles.priceRow}>
                    <span className={styles.priceLabelMax}>MAX:</span> {formatPrice(maxPrice, foundCurrency)}
                 </p>
             )}
             {(displayStatus === "found" || displayStatus === "price_exceeded" || displayStatus === "purchased") && foundPrice != null && (
                 <p className={styles.priceRow}>
                    <span className={styles.priceLabelFound}>BULUNAN:</span> {foundPrice === -1 ? "Fiyat bilgisi yok" : `${formatPrice(foundPrice, foundCurrency)}${foundPriceInEUR != null && foundCurrency !== "EUR" ? ` (${formatPrice(foundPriceInEUR, "EUR")})` : ""}`}
                 </p>
             )}
             {profitLossLine && (
                 <p className={styles.priceRow}>
                    <span className={styles.priceProfitLossLabel}>{isProfit === false ? "ZARAR:" : "KAR:"}</span> <span className={isProfit === false ? styles.priceValueLoss : styles.priceValueProfit}>{profitLossLine}</span>
                 </p>
             )}
          </div>
          {status === "ERROR" && lastErrorMessage && (
            <p className={styles.errorMessage}>{lastErrorMessage}</p>
          )}
        </div>

        {/* Col 12: Actions (Bell + Link) */}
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
          {eventUrl && (
            <a
              href={eventUrl}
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

      {/* ── 3. Priority dot row (Full width 12 cols) ── */}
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

      {/* ── 4. Footer Grid (12 Columns / 6 Sites x 2 cols) ── */}
      <div className={styles.cardFooter}>
        {/* Viagogo */}
        <div className={styles.footerSiteCol}>
          <div className={styles.footerSite}>
            <img src={SALE_SITE_LOGOS["ViaGogo"]} alt="Viagogo" className={styles.footerSiteLogo} />
            <span className={styles.footerSiteLabel}>Viagogo:</span>
            <span className={styles.footerSitePrice}>
              {gogoPrice != null
                ? formatPrice(gogoPrice, "EUR")
                : secondaryPrices?.viagogoPrice != null
                ? formatPrice(secondaryPrices.viagogoPrice, "EUR")
                : "–"}
            </span>
          </div>
        </div>

        {/* StubHub */}
        <div className={styles.footerSiteCol}>
          <div className={styles.footerSite}>
            <img src={SALE_SITE_LOGOS["StubHub"]} alt="StubHub" className={styles.footerSiteLogo} />
            <span className={styles.footerSiteLabel}>StubHub:</span>
            <span className={styles.footerSitePrice}>
              {secondaryPrices?.stubhubPrice != null
                ? formatPrice(secondaryPrices.stubhubPrice, "EUR")
                : "–"}
            </span>
          </div>
        </div>

        {/* Gigsberg */}
        <div className={styles.footerSiteCol}>
          <div className={styles.footerSite}>
            <img src={SALE_SITE_LOGOS["Gigsberg"]} alt="Gigsberg" className={styles.footerSiteLogo} />
            <span className={styles.footerSiteLabel}>Gigsberg:</span>
            <span className={styles.footerSitePrice}>
              {secondaryPrices?.gigsbergPrice != null
                ? formatPrice(secondaryPrices.gigsbergPrice, "EUR")
                : "–"}
            </span>
          </div>
        </div>

        {/* Vivid */}
        <div className={styles.footerSiteCol}>
          <div className={styles.footerSite}>
            <img src={SALE_SITE_LOGOS["Vivid"]} alt="Vivid" className={styles.footerSiteLogo} />
            <span className={styles.footerSiteLabel}>Vivid:</span>
            <span className={styles.footerSitePrice}>
              {secondaryPrices?.vividPrice != null
                ? formatPrice(secondaryPrices.vividPrice, "EUR")
                : "–"}
            </span>
          </div>
        </div>

        {/* Ticombo */}
        <div className={styles.footerSiteCol}>
          <div className={styles.footerSite}>
            <img src={SALE_SITE_LOGOS["Ticombo"]} alt="Ticombo" className={styles.footerSiteLogo} />
            <span className={styles.footerSiteLabel}>Ticombo:</span>
            <span className={styles.footerSitePrice}>
              {secondaryPrices?.ticomboPrice != null
                ? formatPrice(secondaryPrices.ticomboPrice, "EUR")
                : "–"}
            </span>
          </div>
        </div>

        {/* TixStock */}
        <div className={styles.footerSiteCol}>
          <div className={styles.footerSite}>
            <img src={SALE_SITE_LOGOS["TixStock"]} alt="TixStock" className={styles.footerSiteLogo} />
            <span className={styles.footerSiteLabel}>TixStock:</span>
            <span className={styles.footerSitePrice}>
              {tixPrice != null
                ? formatPrice(tixPrice, "EUR")
                : secondaryPrices?.tixstockPrice != null
                ? formatPrice(secondaryPrices.tixstockPrice, "EUR")
                : "–"}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
