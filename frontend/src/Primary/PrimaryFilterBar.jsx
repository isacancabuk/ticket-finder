import { useState, useCallback, useMemo } from "react";
import styles from "../Shared/FilterBar.module.css";

const STATUS_COUNTER_CONFIG = [
  { key: "FOUND", label: "Bulundu", color: "#16a34a" },
  { key: "PRICE_EXCEEDED", label: "Fiyat Aşıldı", color: "#ea580c" },
  { key: "PURCHASED", label: "Alındı", color: "#2563eb" },
  { key: "ERROR", label: "Hata", color: "#dc2626" },
  { key: "FINDING", label: "Aranıyor", color: "#6b7280" },
  { key: "STOPPED", label: "Durdu", color: "#94a3b8" },
];

const COUNTRY_LABELS = {
  BE: "🇧🇪 BE",
  CH: "🇨🇭 CH",
  DE: "🇩🇪 DE",
  ES: "🇪🇸 ES",
  FR: "🇫🇷 FR",
  HU: "🇭🇺 HU",
  IT: "🇮🇹 IT",
  MX: "🇲🇽 MX",
  NL: "🇳🇱 NL",
  PL: "🇵🇱 PL",
  SE: "🇸🇪 SE",
  UK: "🇬🇧 UK",
};

const PLATFORM_LABELS = {
  ticketmaster: "Ticketmaster",
  fifa: "FIFA",
  fifa_shop: "FIFA Shop",
  andre: "Andre Rieu",
  funcode: "Funcode",
  fansale: "fanSALE",
  stdefrance: "Stade de France",
};

const TICKET_COUNT_CONFIG = [
  { key: "0", label: "0 Bilet", color: "#94a3b8" },
  { key: "1-50", label: "1-50 arası", color: "#0ea5e9" },
  { key: "50-100", label: "50-100 arası", color: "#10b981" },
  { key: "100-500", label: "100-500 arası", color: "#8b5cf6" },
  { key: "500+", label: "500+", color: "#f59e0b" },
];

// Helper to toggle a value in a Set (immutable)
function toggleInSet(set, value) {
  const next = new Set(set);
  if (next.has(value)) {
    next.delete(value);
  } else {
    next.add(value);
  }
  return next;
}

export default function FilterBar({
  filterState,
  onFilterChange,
  matchCount = 0,
  totalCount = 0,
  statusCounts = {},
  countryCounts = {},
  platformCounts = {},
  saleSiteCounts = {},
  ticketCountCounts = {},
  countryExistence,
  platformExistence,
  saleSiteExistence,
  ticketCountExistence,
}) {
  const {
    searchQuery,
    selectedCountries,
    selectedSites,
    selectedSaleSites,
    selectedTicketCounts,
    sortDateAsc,
    selectedStatuses,
    sortByProfit,
    primarySort,
  } = filterState;

  // Collapsible state persisted in localStorage (closed by default)
  const [isOpen, setIsOpen] = useState(() => {
    try {
      return localStorage.getItem("primary_filters_open") === "true";
    } catch {
      return false;
    }
  });

  const toggleOpen = useCallback(() => {
    setIsOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("primary_filters_open", String(next));
      } catch {}
      return next;
    });
  }, []);

  const handleChange = (changes) => {
    onFilterChange((prev) => ({ ...prev, ...changes }));
  };

  const handleClearFilters = () => {
    onFilterChange({
      searchQuery: "",
      selectedCountries: new Set(),
      selectedSites: new Set(),
      selectedSaleSites: new Set(),
      selectedStatuses: new Set(),
      selectedTicketCounts: new Set(),
      sortDateAsc: false,
      sortByProfit: "HIGH",
      primarySort: "profit",
    });
  };

  const ALL_COUNTRIES = ["BE", "CH", "DE", "ES", "FR", "HU", "IT", "MX", "NL", "PL", "SE", "UK"];
  const ALL_PLATFORMS = ["ticketmaster", "fifa", "fifa_shop", "andre", "funcode", "fansale", "stdefrance"];
  const ALL_SALE_SITES = ["ViaGogo", "TixStock", "Vivid", "Gigsberg", "StubHub", "Ticombo", "Belirtilmemiş"];

  // Merge known keys with any extra from data
  const sortedCountryKeys = useMemo(() => {
    return [...new Set([...ALL_COUNTRIES, ...Object.keys(countryCounts)])]
      .filter((k) => k !== "FIFA" && k !== "FIFA_SHOP" && k !== "ANDRE" && k !== "STDEFRANCE")
      .sort((a, b) => {
        const iA = ALL_COUNTRIES.indexOf(a);
        const iB = ALL_COUNTRIES.indexOf(b);
        if (iA !== -1 && iB !== -1) return iA - iB;
        if (iA !== -1) return -1;
        if (iB !== -1) return 1;
        return a.localeCompare(b);
      });
  }, [countryCounts]);

  const sortedPlatformKeys = useMemo(() => {
    return [...new Set([...ALL_PLATFORMS, ...Object.keys(platformCounts)])].sort((a, b) => {
      const iA = ALL_PLATFORMS.indexOf(a);
      const iB = ALL_PLATFORMS.indexOf(b);
      if (iA !== -1 && iB !== -1) return iA - iB;
      if (iA !== -1) return -1;
      if (iB !== -1) return 1;
      return a.localeCompare(b);
    });
  }, [platformCounts]);

  const sortedSaleSiteKeys = useMemo(() => {
    return [...new Set([...ALL_SALE_SITES, ...Object.keys(saleSiteCounts)])].sort((a, b) => {
      const iA = ALL_SALE_SITES.indexOf(a);
      const iB = ALL_SALE_SITES.indexOf(b);
      if (iA !== -1 && iB !== -1) return iA - iB;
      if (iA !== -1) return -1;
      if (iB !== -1) return 1;
      return a.localeCompare(b);
    });
  }, [saleSiteCounts]);

  // Compute active filters list for the "GÖSTERİLİYOR" summary bar
  const activeFilters = useMemo(() => {
    const list = [];

    if (searchQuery.trim()) {
      list.push({
        id: "search",
        label: `"${searchQuery.trim()}"`,
        color: "#38bdf8",
        onRemove: () => handleChange({ searchQuery: "" }),
      });
    }

    selectedSites.forEach((siteKey) => {
      list.push({
        id: `site-${siteKey}`,
        label: PLATFORM_LABELS[siteKey] || siteKey,
        color: "#06b6d4",
        onRemove: () => handleChange({ selectedSites: toggleInSet(selectedSites, siteKey) }),
      });
    });

    selectedCountries.forEach((cKey) => {
      list.push({
        id: `country-${cKey}`,
        label: COUNTRY_LABELS[cKey] || cKey,
        color: "#f59e0b",
        onRemove: () => handleChange({ selectedCountries: toggleInSet(selectedCountries, cKey) }),
      });
    });

    selectedSaleSites.forEach((sKey) => {
      list.push({
        id: `salesite-${sKey}`,
        label: sKey,
        color: "#a855f7",
        onRemove: () => handleChange({ selectedSaleSites: toggleInSet(selectedSaleSites, sKey) }),
      });
    });

    selectedTicketCounts.forEach((tKey) => {
      const found = TICKET_COUNT_CONFIG.find((c) => c.key === tKey);
      list.push({
        id: `ticket-${tKey}`,
        label: found ? found.label : `${tKey} Bilet`,
        color: found ? found.color : "#3b82f6",
        onRemove: () => handleChange({ selectedTicketCounts: toggleInSet(selectedTicketCounts, tKey) }),
      });
    });

    selectedStatuses.forEach((stKey) => {
      const found = STATUS_COUNTER_CONFIG.find((c) => c.key === stKey);
      list.push({
        id: `status-${stKey}`,
        label: found ? found.label : stKey,
        color: found ? found.color : "#10b981",
        onRemove: () => handleChange({ selectedStatuses: toggleInSet(selectedStatuses, stKey) }),
      });
    });

    return list;
  }, [
    searchQuery,
    selectedSites,
    selectedCountries,
    selectedSaleSites,
    selectedTicketCounts,
    selectedStatuses,
  ]);

  const activeFilterCount = activeFilters.length;

  return (
    <div className={styles.filterContainer}>
      {/* Top Section: Search, Sorts, Clear & Showing Bar */}
      <div className={styles.filterTopSection}>
        {/* Row 1: Search + Sort Toggles + Clear + Toggle Button */}
        <div className={styles.topRow}>
          <input
            type="text"
            className={styles.searchInput}
            placeholder="Order No. veya Etkinlik Adı ile ara..."
            value={searchQuery}
            onChange={(e) => handleChange({ searchQuery: e.target.value })}
          />

          <button
            type="button"
            className={`${styles.sortToggle} ${primarySort === "date" ? styles.sortToggleActive : ""}`}
            onClick={() => {
              if (primarySort === "date") {
                handleChange({ sortDateAsc: !sortDateAsc });
              } else {
                handleChange({ primarySort: "date" });
              }
            }}
            title="Tarihe göre sırala"
          >
            <span className={styles.sortToggleIcon}>{sortDateAsc ? "↑" : "↓"}</span>
            <span className={styles.sortToggleLabel}>
              {sortDateAsc ? "Eski" : "Yeni"}
            </span>
          </button>

          <button
            type="button"
            className={`${styles.sortToggle} ${primarySort === "profit" ? styles.sortTogglePrimary : ""}`}
            onClick={() => {
              if (primarySort === "profit") {
                handleChange({ sortByProfit: sortByProfit === "HIGH" ? "LOW" : "HIGH" });
              } else {
                handleChange({ primarySort: "profit" });
              }
            }}
            title="Kâra göre sırala"
          >
            <span className={styles.sortToggleIcon}>
              {sortByProfit === "HIGH" ? "↓" : "↑"}
            </span>
            <span className={styles.sortToggleLabel}>
              {sortByProfit === "HIGH" ? "En Yüksek" : "En Düşük"}
            </span>
          </button>

          <button
            type="button"
            className={styles.clearButton}
            onClick={handleClearFilters}
            title="Filtreleri Temizle"
          >
            Temizle
          </button>

          <button
            type="button"
            className={`${styles.filterToggleBtn} ${isOpen ? styles.filterToggleBtnActive : ""}`}
            onClick={toggleOpen}
            title={isOpen ? "Filtreleri Gizle" : "Filtreleri Göster"}
            aria-label={isOpen ? "Filtreleri Gizle" : "Filtreleri Göster"}
          >
            <span>Filtreler</span>
            {activeFilterCount > 0 && !isOpen && (
              <span className={styles.activeBadgeCount}>({activeFilterCount})</span>
            )}
            <svg
              className={`${styles.toggleIcon} ${isOpen ? styles.toggleIconOpen : ""}`}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
        </div>

        {/* Showing / Active Filters Bar */}
        <div className={styles.showingBar}>
          <div className={styles.showingLeft}>
            <span className={styles.showingTitle}>GÖSTERİLİYOR</span>
            {activeFilters.length === 0 ? (
              <span className={styles.showingEmptyText}>Tüm sorgular listeleniyor</span>
            ) : (
              activeFilters.map((filter, index) => (
                <span key={filter.id} style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                  {index > 0 && <span className={styles.plusSeparator}>+</span>}
                  <button
                    type="button"
                    className={styles.activeTag}
                    onClick={filter.onRemove}
                    title="Filtreyi kaldır"
                  >
                    <span className={styles.activeTagDot} style={{ background: filter.color }} />
                    <span>{filter.label}</span>
                    <span className={styles.activeTagRemove}>✕</span>
                  </button>
                </span>
              ))
            )}
          </div>

          <div className={styles.showingRight}>
            <span>{matchCount} sonuç eşleşti</span>
          </div>
        </div>
      </div>

      {/* Collapsible Category Cards Breakdown */}
      {isOpen && (
        <div className={styles.categorySection}>
          {/* 1. Sorgu Siteleri / Platformlar */}
          <div className={styles.categoryCard}>
            <div className={styles.categoryHeader}>
              <span className={styles.categoryDot} style={{ background: "#06b6d4" }} />
              <span className={styles.categoryTitle}>Sorgu sitesi</span>
              <span className={styles.categoryTag}>KAYNAKLAR</span>
            </div>
            <div className={styles.categoryBadges}>
              {sortedPlatformKeys.map((key) => {
                const count = platformCounts[key] || 0;
                const isActive = selectedSites.has(key);
                const isDisabled = platformExistence ? !platformExistence.has(key) : count === 0;
                return (
                  <button
                    key={key}
                    className={`${styles.filterBadge} ${isActive ? styles.filterBadgeActive : ""} ${isDisabled ? styles.filterBadgeDisabled : ""}`}
                    style={{ "--badge-color": "#06b6d4" }}
                    onClick={() => {
                      if (isDisabled) return;
                      handleChange({ selectedSites: toggleInSet(selectedSites, key) });
                    }}
                  >
                    <span className={styles.filterBadgeDot} style={{ background: "#06b6d4" }} />
                    <span className={styles.filterBadgeCount}>{count}</span>
                    <span className={styles.filterBadgeLabel}>
                      {PLATFORM_LABELS[key] || key}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Ülkeler */}
          <div className={styles.categoryCard}>
            <div className={styles.categoryHeader}>
              <span className={styles.categoryDot} style={{ background: "#f59e0b" }} />
              <span className={styles.categoryTitle}>Ülkeler</span>
              <span className={styles.categoryTag}>BÖLGE</span>
            </div>
            <div className={styles.categoryBadges}>
              {sortedCountryKeys.map((key) => {
                const count = countryCounts[key] || 0;
                const isActive = selectedCountries.has(key);
                const isDisabled = countryExistence ? !countryExistence.has(key) : count === 0;
                return (
                  <button
                    key={key}
                    className={`${styles.filterBadge} ${isActive ? styles.filterBadgeActive : ""} ${isDisabled ? styles.filterBadgeDisabled : ""}`}
                    style={{ "--badge-color": "#f59e0b" }}
                    onClick={() => {
                      if (isDisabled) return;
                      handleChange({ selectedCountries: toggleInSet(selectedCountries, key) });
                    }}
                  >
                    <span className={styles.filterBadgeDot} style={{ background: "#f59e0b" }} />
                    <span className={styles.filterBadgeCount}>{count}</span>
                    <span className={styles.filterBadgeLabel}>
                      {COUNTRY_LABELS[key] || key}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Satış Sitesi */}
          <div className={styles.categoryCard}>
            <div className={styles.categoryHeader}>
              <span className={styles.categoryDot} style={{ background: "#a855f7" }} />
              <span className={styles.categoryTitle}>Satış sitesi</span>
              <span className={styles.categoryTag}>PLATFORM</span>
            </div>
            <div className={styles.categoryBadges}>
              {sortedSaleSiteKeys.map((key) => {
                const count = saleSiteCounts[key] || 0;
                const isActive = selectedSaleSites.has(key);
                const isDisabled = saleSiteExistence ? !saleSiteExistence.has(key) : count === 0;
                return (
                  <button
                    key={key}
                    className={`${styles.filterBadge} ${isActive ? styles.filterBadgeActive : ""} ${isDisabled ? styles.filterBadgeDisabled : ""}`}
                    style={{ "--badge-color": "#a855f7" }}
                    onClick={() => {
                      if (isDisabled) return;
                      handleChange({ selectedSaleSites: toggleInSet(selectedSaleSites, key) });
                    }}
                  >
                    <span className={styles.filterBadgeDot} style={{ background: "#a855f7" }} />
                    <span className={styles.filterBadgeCount}>{count}</span>
                    <span className={styles.filterBadgeLabel}>{key}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 4. Bilet Sayısı */}
          <div className={styles.categoryCard}>
            <div className={styles.categoryHeader}>
              <span className={styles.categoryDot} style={{ background: "#3b82f6" }} />
              <span className={styles.categoryTitle}>Bilet sayısı</span>
              <span className={styles.categoryTag}>ADET</span>
            </div>
            <div className={styles.categoryBadges}>
              {TICKET_COUNT_CONFIG.map(({ key, label, color }) => {
                const count = ticketCountCounts[key] || 0;
                const isActive = selectedTicketCounts?.has(key) || false;
                const isDisabled = ticketCountExistence ? !ticketCountExistence.has(key) : count === 0;
                return (
                  <button
                    key={key}
                    className={`${styles.filterBadge} ${isActive ? styles.filterBadgeActive : ""} ${isDisabled ? styles.filterBadgeDisabled : ""}`}
                    style={{ "--badge-color": color }}
                    onClick={() => {
                      if (isDisabled) return;
                      handleChange({ selectedTicketCounts: toggleInSet(selectedTicketCounts, key) });
                    }}
                  >
                    <span className={styles.filterBadgeDot} style={{ background: color }} />
                    <span className={styles.filterBadgeCount}>{count}</span>
                    <span className={styles.filterBadgeLabel}>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 5. Bilet Durumu */}
          <div className={styles.categoryCard}>
            <div className={styles.categoryHeader}>
              <span className={styles.categoryDot} style={{ background: "#10b981" }} />
              <span className={styles.categoryTitle}>Bilet durumu</span>
              <span className={styles.categoryTag}>DURUM</span>
            </div>
            <div className={styles.categoryBadges}>
              {STATUS_COUNTER_CONFIG.map(({ key, label, color }) => {
                const count = statusCounts[key] || 0;
                const isActive = selectedStatuses.has(key);
                const isDisabled = count === 0;
                return (
                  <button
                    key={key}
                    className={`${styles.filterBadge} ${isActive ? styles.filterBadgeActive : ""} ${isDisabled ? styles.filterBadgeDisabled : ""}`}
                    style={{ "--badge-color": color }}
                    onClick={() => {
                      if (isDisabled) return;
                      handleChange({ selectedStatuses: toggleInSet(selectedStatuses, key) });
                    }}
                  >
                    <span className={styles.filterBadgeDot} style={{ background: color }} />
                    <span className={styles.filterBadgeCount}>{count}</span>
                    <span className={styles.filterBadgeLabel}>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
