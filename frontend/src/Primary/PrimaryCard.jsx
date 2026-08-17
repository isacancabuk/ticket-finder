import { useState, useCallback } from "react";
import { useRevalidator } from "react-router-dom";
import { apiFetch } from "../api";
import styles from "../Shared/Card.module.css";
import "/node_modules/flag-icons/css/flag-icons.min.css";

import ViagogoLogo from "../assets/ViaGogo.png";
import TixStockLogo from "../assets/TixStock.png";
import VividLogo from "../assets/Vivid.png";
import GigsbergLogo from "../assets/Gigsberg.jpg";
import StubHubLogo from "../assets/StubHub.png";
import TicomboLogo from "../assets/Ticombo.png";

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
  MX: "MXN",
  FR: "EUR",
  FIFA: "USD",
  FIFA_SHOP: "USD",
  IT: "EUR",
  ANDRE: "EUR",
  HU: "HUF",
  STDEFRANCE: "EUR",
};

const SEAT_COUNT_DOMAINS = ["FR", "BE", "CH", "DE", "ES", "NL", "PL", "SE", "UK", "MX", "FIFA", "FIFA_SHOP", "IT", "ANDRE", "HU", "STDEFRANCE"];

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

const STATUS_COLORS = {
  finding: "var(--text-info)",
  found: "var(--text-success)",
  stopped: "var(--text-muted)",
  purchased: "var(--text-purple)",
  error: "var(--text-danger)",
  price_exceeded: "var(--text-warning)",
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
  const isFuncode = site === "FUNCODE";
  const isFansale = site === "FANSALE";
  const isStDefrance = domain === "STDEFRANCE";
  const isCustomBrand = isFifa || isAndre || isTicketOne || isFuncode || isFansale || isStDefrance;
  const siteName = isFifa ? "FifaLogo.svg" : isAndre ? "AndreRieu" : isTicketOne ? "TicketOne.svg" : isFuncode ? "funcode" : isFansale ? "fansale" : isStDefrance ? "stdefrance.svg" : "TicketMaster";
  const imgUrl = new URL(`../assets/${siteName}.png`, import.meta.url).href;
  const displayStatus = getDisplayStatus(query);
  const statusLabel = STATUS_LABELS[displayStatus] || status;
  // flag-icons uses ISO 3166-1 alpha-2: UK → gb
  const FLAG_CODE_MAP = { uk: "gb" };
  const rawCode = domain?.toLowerCase() || "de";
  const countryCode = FLAG_CODE_MAP[rawCode] || rawCode;

  // Currency resolution
  const foundCurrency = DOMAIN_CURRENCY[domain] || "EUR";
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

  const [copied, setCopied] = useState(false);
  const [descCopied, setDescCopied] = useState(false);
  const [localPriority, setLocalPriority] = useState(currentPriority);
  const [localTelegramNotify, setLocalTelegramNotify] = useState(telegramNotify ?? true);
  const revalidator = useRevalidator();

  const handlePriorityClick = useCallback(async (e, level) => {
    e.stopPropagation();
    setLocalPriority(level);
    try {
      await apiFetch(`/queries/${query.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ priority: level }),
      });
      revalidator.revalidate();
    } catch (err) {
      console.error("Failed to update priority:", err);
      setLocalPriority(currentPriority);
    }
  }, [query.id, currentPriority, revalidator]);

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
    const newValue = !localTelegramNotify;
    setLocalTelegramNotify(newValue);
    try {
      await apiFetch(`/queries/${query.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ telegramNotify: newValue }),
      });
      revalidator.revalidate();
    } catch (err) {
      console.error("Failed to update telegramNotify:", err);
      setLocalTelegramNotify(!newValue);
    }
  }, [query.id, localTelegramNotify, revalidator]);

  return (
    <div
      className={styles.cardDiv}
      data-status={displayStatus}
      onClick={() => onClick(query)}
    >
      <div className={styles.imgDiv}>
        <div className="flex items-center gap-3">
          {SEAT_COUNT_DOMAINS.includes(domain) && query.placesCount != null && (
            <div
              className="flex items-center justify-center font-bold text-white text-xs rounded-full"
              style={{
                minWidth: "24px",
                width: "auto",
                height: "24px",
                padding: "0 6px",
                backgroundColor: query.placesCount > 0 ? "#10b981" : "#ef4444", // Emerald green vs Red
                boxShadow: query.placesCount > 0 ? "0 0 10px rgba(16, 185, 129, 0.6)" : "0 0 10px rgba(239, 68, 68, 0.6)",
                border: "1px solid rgba(255, 255, 255, 0.25)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0
              }}
              title={`Mevcut Bilet Sayısı: ${query.placesCount}`}
            >
              {query.placesCount}
            </div>
          )}
          <img
            src={imgUrl}
            alt={site}
            style={isFifa ? { maxWidth: "80px", height: "auto" } : undefined}
          />
          {!isCustomBrand && (
            <div className="flex flex-row items-center justify-center gap-1 px-2 py-1">
              <span
                className={`fi fi-${countryCode}`}
                style={{ fontSize: "1.2rem", borderRadius: "2px" }}
              ></span>
              <span className={`font-bold text-xs ${styles.textSecondary}`}>
                {domain || "DE"}
              </span>
            </div>
          )}
          {isTicketOne && (
            <div className="flex flex-row items-center justify-center gap-1 px-2 py-1">
              <span
                className={`fi fi-${countryCode}`}
                style={{ fontSize: "1.2rem", borderRadius: "2px" }}
              ></span>
              <span className={`font-bold text-xs ${styles.textSecondary}`}>
                IT
              </span>
            </div>
          )}
          {isFuncode && (
            <div className="flex flex-row items-center justify-center gap-1 px-2 py-1">
              <span
                className={`fi fi-${countryCode}`}
                style={{ fontSize: "1.2rem", borderRadius: "2px" }}
              ></span>
              <span className={`font-bold text-xs ${styles.textSecondary}`}>
                HU
              </span>
            </div>
          )}
          {isFansale && (
            <div className="flex flex-row items-center justify-center gap-1 px-2 py-1">
              <span
                className={`fi fi-${countryCode}`}
                style={{ fontSize: "1.2rem", borderRadius: "2px" }}
              ></span>
              <span className={`font-bold text-xs ${styles.textSecondary}`}>
                IT
              </span>
            </div>
          )}
          {isStDefrance && (
            <div className="flex flex-row items-center justify-center gap-1 px-2 py-1">
              <span
                className={`fi fi-fr`}
                style={{ fontSize: "1.2rem", borderRadius: "2px" }}
              ></span>
              <span className={`font-bold text-xs ${styles.textSecondary}`}>
                FR
              </span>
            </div>
          )}
        </div>
        {description && (
          <p 
            className={styles.description} 
            title="Kopyalamak için tıkla"
            onClick={handleDescriptionClick}
            style={{ position: "absolute" }}
          >
            <span className={`${styles.textSecondary} font-extrabold`}>NOT:</span>{" "}
            {description}
            {descCopied && (
              <span className={styles.copiedToast} style={{ right: "auto", left: "0px", top: "-24px" }}>
                Kopyalandı!
              </span>
            )}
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
          {query.isExpired && (
            <span 
              style={{ 
                fontSize: "0.55em", 
                color: "#f97316", 
                fontWeight: 800,
                letterSpacing: "0.5px",
                whiteSpace: "nowrap"
              }}
            >
              ⏰ TARİH GEÇTİ
            </span>
          )}
        </p>
      </div>

      <div className={styles.infoDiv}>
        <div className="flex flex-col items-center justify-center">
          {saleSite && (
            <div className={`${styles.saleSite} flex flex-col items-center justify-center gap-0.5`}>
              <span className={`${styles.textSecondary} font-extrabold`}>
                Satış Sitesi:
              </span>
              <div className="flex items-center gap-1.5">
                {SALE_SITE_LOGOS[saleSite] && (
                  <img src={SALE_SITE_LOGOS[saleSite]} alt={saleSite} style={{ height: "1.1em", width: "auto", borderRadius: "2px" }} />
                )}
                <span style={{ fontWeight: 800 }}>{saleSite}</span>
              </div>
            </div>
          )}
          {orderNo && (
            <p
              className={styles.orderNo}
              onClick={handleOrderNoClick}
              title="Kopyalamak için tıkla"
              style={{ cursor: "copy", position: "relative" }}
            >
              <span style={{ fontWeight: 800 }}>Order Number:</span>{" "}
              <span style={{ fontWeight: 500 }}>{orderNo}</span>
              {copied && (
                <span className={styles.copiedToast}>Kopyalandı!</span>
              )}
            </p>
          )}
        </div>

        <div className="flex flex-col items-center px-6 w-full">
          {metaLine && <p className={`${styles.eventMeta} font-bold`}>{metaLine}</p>}
          <p className={`text-2xl font-bold text-center ${styles.eventTitle}`}>
            {eventName || "Unknown Event"}
          </p>
          {seanceDate && (
            <p className="text-xs font-bold text-center mt-1.5" style={{ color: "var(--text-info)" }}>
              Seçilen Seans: {seanceDate}
            </p>
          )}
          <p className={`text-lg font-bold ${styles.textMuted}`}>
            ARANAN: {section || "Tümü"}
            {minSeats && minSeats > 1 ? ` x ${minSeats}` : ""}
          </p>
          {query.foundSection &&
            (displayStatus === "found" ||
              displayStatus === "purchased" ||
              displayStatus === "price_exceeded") && (
              <p
                className="text-md font-bold"
                style={{ color: displayStatus === "price_exceeded" ? "var(--text-warning)" : "var(--text-success)" }}
              >
                BULUNAN: {query.foundSection}
              </p>
            )}
        </div>

        <div className="flex flex-col items-start justify-center w-full pl-6">
          <div className={`text-xs font-bold flex flex-col gap-0.5 items-start ${styles.textSecondary}`}>
             {salePrice != null && (
                 <p>
                    <span style={{ color: "var(--text-info)" }}>SATIŞ:</span> {formatPrice(salePrice, saleCurrency)}
                    {salePriceInEUR != null && salePriceCurrency !== "EUR" && ` (${formatPrice(salePriceInEUR, "EUR")})`}
                 </p>
             )}
             {maxPrice != null && (
                 <p>
                    <span style={{ color: "var(--text-warning)" }}>MAX:</span> {formatPrice(maxPrice, foundCurrency)}
                 </p>
             )}
             {(displayStatus === "found" || displayStatus === "price_exceeded" || displayStatus === "purchased") && foundPrice != null && (
                 <p>
                    <span style={{ color: "var(--text-success)" }}>BULUNAN:</span> {foundPrice === -1 ? "Fiyat bilgisi yok" : `${formatPrice(foundPrice, foundCurrency)}${foundPriceInEUR != null && foundCurrency !== "EUR" ? ` (${formatPrice(foundPriceInEUR, "EUR")})` : ""}`}
                 </p>
             )}
             {profitLossLine && (
                 <p>
                    <span className={styles.textMuted}>{isProfit === false ? "ZARAR:" : "KAR:"}</span> <span style={{ color: isProfit === false ? "var(--text-danger)" : "var(--text-success)" }}>{profitLossLine}</span>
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
          {eventUrl && (
            <a
              href={eventUrl}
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

      {/* Priority dot row — above footer */}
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

      {/* ═══ Footer: site prices ═══ */}
      {(gogoPrice != null || tixPrice != null || secondaryPrices?.stubhubPrice != null || secondaryPrices?.gigsbergPrice != null || secondaryPrices?.vividPrice != null || secondaryPrices?.ticomboPrice != null) && (
        <div className={styles.cardFooter}>
          {gogoPrice != null && (
            <div className={styles.footerSite}>
              <img src={SALE_SITE_LOGOS["ViaGogo"]} alt="Viagogo" className={styles.footerSiteLogo} />
              <span className={styles.footerSiteLabel}>Viagogo:</span>
              <span className={styles.footerSitePrice}>{formatPrice(gogoPrice, "EUR")}</span>
            </div>
          )}
          {secondaryPrices?.stubhubPrice != null && (
            <div className={styles.footerSite}>
              <img src={SALE_SITE_LOGOS["StubHub"]} alt="StubHub" className={styles.footerSiteLogo} />
              <span className={styles.footerSiteLabel}>StubHub:</span>
              <span className={styles.footerSitePrice}>{formatPrice(secondaryPrices.stubhubPrice, "EUR")}</span>
            </div>
          )}
          {secondaryPrices?.gigsbergPrice != null && (
            <div className={styles.footerSite}>
              <img src={SALE_SITE_LOGOS["Gigsberg"]} alt="Gigsberg" className={styles.footerSiteLogo} />
              <span className={styles.footerSiteLabel}>Gigsberg:</span>
              <span className={styles.footerSitePrice}>{formatPrice(secondaryPrices.gigsbergPrice, "EUR")}</span>
            </div>
          )}
          {secondaryPrices?.vividPrice != null && (
            <div className={styles.footerSite}>
              <img src={SALE_SITE_LOGOS["Vivid"]} alt="Vivid" className={styles.footerSiteLogo} />
              <span className={styles.footerSiteLabel}>Vivid:</span>
              <span className={styles.footerSitePrice}>{formatPrice(secondaryPrices.vividPrice, "EUR")}</span>
            </div>
          )}
          {secondaryPrices?.ticomboPrice != null && (
            <div className={styles.footerSite}>
              <img src={SALE_SITE_LOGOS["Ticombo"]} alt="Ticombo" className={styles.footerSiteLogo} />
              <span className={styles.footerSiteLabel}>Ticombo:</span>
              <span className={styles.footerSitePrice}>{formatPrice(secondaryPrices.ticomboPrice, "EUR")}</span>
            </div>
          )}
          {tixPrice != null && (
            <div className={styles.footerSite}>
              <img src={SALE_SITE_LOGOS["TixStock"]} alt="TixStock" className={styles.footerSiteLogo} />
              <span className={styles.footerSiteLabel}>TixStock:</span>
              <span className={styles.footerSitePrice}>{formatPrice(tixPrice, "EUR")}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
