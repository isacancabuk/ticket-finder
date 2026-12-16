import { useEffect } from "react";
import "/node_modules/flag-icons/css/flag-icons.min.css";
import ViagogoLogo from "../assets/ViaGogo.png";
import TixStockLogo from "../assets/TixStock.png";
import VividLogo from "../assets/Vivid.png";
import GigsbergLogo from "../assets/Gigsberg.jpg";
import StubHubLogo from "../assets/StubHub.png";
import TicomboLogo from "../assets/Ticombo.png";
import styles from "./MobileFilterSheet.module.css";

const SALE_SITE_LOGOS = {
  ViaGogo: ViagogoLogo,
  Viagogo: ViagogoLogo,
  TixStock: TixStockLogo,
  Vivid: VividLogo,
  Gigsberg: GigsbergLogo,
  StubHub: StubHubLogo,
  Ticombo: TicomboLogo,
};

const SALE_SITES = ["ViaGogo", "TixStock", "Vivid", "StubHub", "Gigsberg", "Ticombo", "HelloTickets", "LFT"];

const STATUS_COUNTER_CONFIG = [
  { key: "FOUND", label: "Bulundu", color: "#16a34a" },
  { key: "PRICE_EXCEEDED", label: "Fiyat Aşıldı", color: "#ea580c" },
  { key: "PURCHASED", label: "Alındı", color: "#2563eb" },
  { key: "ERROR", label: "Hata", color: "#dc2626" },
  { key: "FINDING", label: "Aranıyor", color: "#6b7280" },
  { key: "STOPPED", label: "Durdu", color: "#94a3b8" },
];

const COUNTRY_LABELS = {
  AE: "AE",
  AT: "AT",
  AU: "AU",
  BE: "BE",
  CH: "CH",
  CZ: "CZ",
  DE: "DE",
  DK: "DK",
  ES: "ES",
  FI: "FI",
  FR: "FR",
  HU: "HU",
  IT: "IT",
  MX: "MX",
  NL: "NL",
  PL: "PL",
  SE: "SE",
  SG: "SG",
  UK: "UK",
  US: "US",
};

const COUNTRY_FLAGS = {
  AE: "ae",
  AT: "at",
  AU: "au",
  BE: "be",
  CH: "ch",
  CZ: "cz",
  DE: "de",
  DK: "dk",
  ES: "es",
  FI: "fi",
  FR: "fr",
  HU: "hu",
  IT: "it",
  MX: "mx",
  NL: "nl",
  PL: "pl",
  SE: "se",
  SG: "sg",
  UK: "gb",
  US: "us",
};

const PLATFORM_LABELS = {
  ticketmaster: "Ticketmaster",
  eventim: "Eventim",
  fever: "Fever",
  fifa: "FIFA",
  fifa_shop: "FIFA Shop",
  stdefrance: "Stade de France",
  andre: "Andre Rieu",
  funcode: "Funcode",
  fansale: "fanSALE",
};

const TICKET_COUNT_CONFIG = [
  { key: "0", label: "0 Bilet", color: "#94a3b8" },
  { key: "1-50", label: "1-50 arası", color: "#0ea5e9" },
  { key: "50-100", label: "50-100 arası", color: "#10b981" },
  { key: "100-500", label: "100-500 arası", color: "#8b5cf6" },
  { key: "500+", label: "500+", color: "#f59e0b" },
];

function toggleInSet(set, value) {
  const next = new Set(set);
  if (next.has(value)) {
    next.delete(value);
  } else {
    next.add(value);
  }
  return next;
}

export default function MobileFilterSheet({
  isOpen,
  onClose,
  filterState,
  onFilterChange,
  matchCount = 0,
  statusCounts = {},
  countryCounts = {},
  platformCounts = null,
  saleSiteCounts = {},
  ticketCountCounts = {},
  countryExistence = new Set(),
  platformExistence = new Set(),
  saleSiteExistence = new Set(),
  ticketCountExistence = new Set(),
}) {
  const {
    selectedCountries,
    selectedSites = new Set(),
    selectedSaleSites,
    selectedTicketCounts = new Set(),
    sortDateAsc,
    selectedStatuses,
    sortByProfit,
    primarySort,
  } = filterState;

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleChange = (changes) => {
    onFilterChange((prev) => ({ ...prev, ...changes }));
  };

  const handleClear = () => {
    onFilterChange((prev) => ({
      ...prev,
      selectedCountries: new Set(),
      selectedSites: new Set(),
      selectedSaleSites: new Set(),
      selectedStatuses: new Set(),
      selectedTicketCounts: new Set(),
    }));
  };

  const isProfitActive = primarySort === "profit" || !primarySort;
  const isDateActive = primarySort === "date";

  return (
    <div className={styles.backdrop} onClick={onClose} role="dialog" aria-modal="true">
      <div className={styles.sheet} onClick={(e) => e.stopPropagation()}>
        <div className={styles.handleBar} />

        {/* Top Header */}
        <div className={styles.sheetHeader}>
          <span className={styles.title}>Filtreler</span>
          <div className={styles.headerActions}>
            <button type="button" className={styles.clearBtn} onClick={handleClear}>
              Temizle
            </button>
            <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Kapat">
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className={styles.sheetBody}>
          {/* 1. SIRALAMA */}
          <div className={styles.filterSection}>
            <div className={styles.sectionTitleGroup}>
              <span className={styles.sectionTitle}>SIRALAMA</span>
            </div>
            <div className={styles.sortRow}>
              <button
                type="button"
                className={`${styles.sortBtn} ${isProfitActive ? styles.sortBtnActive : ""}`}
                onClick={() => {
                  handleChange({
                    primarySort: "profit",
                    sortByProfit: sortByProfit === "HIGH" ? "LOW" : "HIGH",
                  });
                }}
              >
                <span>{sortByProfit === "HIGH" ? "↓ En Yüksek" : "↑ En Düşük"}</span>
                <span style={{ fontSize: "11px", opacity: 0.8 }}>Kâr</span>
              </button>

              <button
                type="button"
                className={`${styles.sortBtn} ${isDateActive ? styles.sortBtnActive : ""}`}
                onClick={() => {
                  handleChange({
                    primarySort: "date",
                    sortDateAsc: !sortDateAsc,
                  });
                }}
              >
                <span>{sortDateAsc ? "↑ Eski" : "↓ Yeni"}</span>
                <span style={{ fontSize: "11px", opacity: 0.8 }}>Tarih</span>
              </button>
            </div>
          </div>

          {/* 2. Sorgu Sitesi (KAYNAKLAR) — Primary Only */}
          {platformCounts && (
            <div className={styles.filterSection}>
              <div className={styles.sectionTitleGroup}>
                <span className={styles.sectionDot} style={{ backgroundColor: "#0ea5e9" }} />
                <span className={styles.sectionTitle}>Sorgu sitesi</span>
                <span className={styles.sectionTag}>KAYNAKLAR</span>
              </div>
              <div className={styles.badgeList}>
                {Object.entries(PLATFORM_LABELS).map(([siteKey, label]) => {
                  const count = platformCounts[siteKey] || 0;
                  const isSelected = selectedSites.has(siteKey);
                  const exists = platformExistence ? platformExistence.has(siteKey) : count > 0;

                  return (
                    <div
                      key={siteKey}
                      className={`${styles.filterBadge} ${isSelected ? styles.filterBadgeActive : ""} ${!exists && !isSelected ? styles.filterBadgeDimmed : ""}`}
                      style={{ "--badge-color": "#0ea5e9" }}
                      onClick={() => {
                        if (!exists && !isSelected) return;
                        handleChange({ selectedSites: toggleInSet(selectedSites, siteKey) });
                      }}
                    >
                      <span className={styles.badgeDot} style={{ backgroundColor: "#0ea5e9" }} />
                      <span className={styles.badgeCount}>{count}</span>
                      <span>{label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 3. Ülkeler (BÖLGE) */}
          <div className={styles.filterSection}>
            <div className={styles.sectionTitleGroup}>
              <span className={styles.sectionDot} style={{ backgroundColor: "#f59e0b" }} />
              <span className={styles.sectionTitle}>Ülkeler</span>
              <span className={styles.sectionTag}>BÖLGE</span>
            </div>
            <div className={styles.badgeList}>
              {Object.keys(COUNTRY_LABELS).map((code) => {
                const count = countryCounts[code] || 0;
                const isSelected = selectedCountries.has(code);
                const exists = countryExistence ? countryExistence.has(code) : count > 0;
                const flagClass = COUNTRY_FLAGS[code] || "fr";

                return (
                  <div
                    key={code}
                    className={`${styles.filterBadge} ${isSelected ? styles.filterBadgeActive : ""} ${!exists && !isSelected ? styles.filterBadgeDimmed : ""}`}
                    style={{ "--badge-color": "#f59e0b" }}
                    onClick={() => {
                      if (!exists && !isSelected) return;
                      handleChange({ selectedCountries: toggleInSet(selectedCountries, code) });
                    }}
                  >
                    <span className={`fi fi-${flagClass}`} style={{ borderRadius: "2px" }} />
                    <span className={styles.badgeCount}>{count}</span>
                    <span>{code}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 4. Satış Sitesi (PLATFORM) */}
          <div className={styles.filterSection}>
            <div className={styles.sectionTitleGroup}>
              <span className={styles.sectionDot} style={{ backgroundColor: "#a855f7" }} />
              <span className={styles.sectionTitle}>Satış sitesi</span>
              <span className={styles.sectionTag}>PLATFORM</span>
            </div>
            <div className={styles.badgeList}>
              {[
                "ViaGogo",
                "StubHub",
                "Gigsberg",
                "Vivid",
                "Ticombo",
                "HelloTickets",
                "LFT",
                "TixStock",
                ...(saleSiteCounts?.["Belirtilmemiş"] ? ["Belirtilmemiş"] : []),
              ].map((site) => {
                const count = saleSiteCounts[site] || 0;
                const isSelected = selectedSaleSites.has(site);
                const exists = saleSiteExistence ? saleSiteExistence.has(site) : count > 0;
                const logoSrc = SALE_SITE_LOGOS[site];

                return (
                  <div
                    key={site}
                    className={`${styles.filterBadge} ${isSelected ? styles.filterBadgeActive : ""} ${!exists && !isSelected ? styles.filterBadgeDimmed : ""}`}
                    style={{ "--badge-color": "#a855f7" }}
                    onClick={() => {
                      if (!exists && !isSelected) return;
                      handleChange({ selectedSaleSites: toggleInSet(selectedSaleSites, site) });
                    }}
                  >
                    {logoSrc && <img src={logoSrc} alt={site} className={styles.badgeLogo} />}
                    <span className={styles.badgeCount}>{count}</span>
                    <span>{site}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 5. Bilet Sayısı (ADET) */}
          <div className={styles.filterSection}>
            <div className={styles.sectionTitleGroup}>
              <span className={styles.sectionDot} style={{ backgroundColor: "#3b82f6" }} />
              <span className={styles.sectionTitle}>Bilet sayısı</span>
              <span className={styles.sectionTag}>ADET</span>
            </div>
            <div className={styles.badgeList}>
              {TICKET_COUNT_CONFIG.map(({ key, label, color }) => {
                const count = ticketCountCounts[key] || 0;
                const isSelected = selectedTicketCounts.has(key);
                const exists = ticketCountExistence ? ticketCountExistence.has(key) : count > 0;

                return (
                  <div
                    key={key}
                    className={`${styles.filterBadge} ${isSelected ? styles.filterBadgeActive : ""} ${!exists && !isSelected ? styles.filterBadgeDimmed : ""}`}
                    style={{ "--badge-color": color || "#3b82f6" }}
                    onClick={() => {
                      if (!exists && !isSelected) return;
                      handleChange({ selectedTicketCounts: toggleInSet(selectedTicketCounts, key) });
                    }}
                  >
                    <span className={styles.badgeDot} style={{ backgroundColor: color }} />
                    <span className={styles.badgeCount}>{count}</span>
                    <span>{label}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 6. Bilet Durumu (DURUM) */}
          <div className={styles.filterSection}>
            <div className={styles.sectionTitleGroup}>
              <span className={styles.sectionDot} style={{ backgroundColor: "#10b981" }} />
              <span className={styles.sectionTitle}>Bilet durumu</span>
              <span className={styles.sectionTag}>DURUM</span>
            </div>
            <div className={styles.badgeList}>
              {STATUS_COUNTER_CONFIG.map(({ key, label, color }) => {
                const count = statusCounts[key] || 0;
                const isSelected = selectedStatuses.has(key);
                const isDimmed = count === 0;

                return (
                  <div
                    key={key}
                    className={`${styles.filterBadge} ${isSelected ? styles.filterBadgeActive : ""} ${isDimmed && !isSelected ? styles.filterBadgeDimmed : ""}`}
                    style={{ "--badge-color": color || "#10b981" }}
                    onClick={() => {
                      if (isDimmed && !isSelected) return;
                      handleChange({ selectedStatuses: toggleInSet(selectedStatuses, key) });
                    }}
                  >
                    <span className={styles.badgeDot} style={{ backgroundColor: color }} />
                    <span className={styles.badgeCount}>{count}</span>
                    <span>{label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Sticky Footer */}
        <div className={styles.sheetFooter}>
          <button type="button" className={styles.applyBtn} onClick={onClose}>
            <span>{matchCount} sonucu göster</span>
          </button>
        </div>
      </div>
    </div>
  );
}
