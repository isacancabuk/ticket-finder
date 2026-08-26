import { useState, useMemo } from "react";
import SecondaryCard from "./SecondaryCard";
import SecondaryQueryModal from "./SecondaryQueryModal";
import SecondaryFilterBar from "./SecondaryFilterBar";
import styles from "./SecondaryMain.module.css";

// ── Helpers ────────────────────────────────────────────────────────

function parseDate(dateStr) {
  if (!dateStr) return 0;
  try {
    const str = String(dateStr).trim();
    if (!str || str.toUpperCase() === "NULL") return 0;
    // DD.MM.YYYY or DD.MM.YYYY - HH:MM
    const dotMatch = str.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
    if (dotMatch) {
      const [, day, month, year] = dotMatch;
      const timeMatch = str.match(/(\d{1,2}):(\d{2})$/);
      const hours = timeMatch ? parseInt(timeMatch[1], 10) : 0;
      const mins = timeMatch ? parseInt(timeMatch[2], 10) : 0;
      return new Date(parseInt(year), parseInt(month) - 1, parseInt(day), hours, mins).getTime();
    }
    // DD/MM/YYYY or DD/MM/YYYY - HH:MM
    const slashMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (slashMatch) {
      const [, day, month, year] = slashMatch;
      const timeMatch = str.match(/(\d{1,2}):(\d{2})$/);
      const hours = timeMatch ? parseInt(timeMatch[1], 10) : 0;
      const mins = timeMatch ? parseInt(timeMatch[2], 10) : 0;
      return new Date(parseInt(year), parseInt(month) - 1, parseInt(day), hours, mins).getTime();
    }
    // YYYY-MM-DD or full ISO string
    const date = new Date(str);
    if (!isNaN(date.getTime())) return date.getTime();
    return 0;
  } catch {
    return 0;
  }
}

function getDisplayStatus(query) {
  if (query.status === "PURCHASED") return "PURCHASED";
  if (query.status === "STOPPED") return "STOPPED";
  if (query.status === "ERROR") return "ERROR";
  if (query.priceExceeded && query.foundPrice != null) return "PRICE_EXCEEDED";
  if (query.status === "FOUND") return "FOUND";
  return "FINDING";
}

function getQuerySaleSite(q) {
  if (!q.saleSite || q.saleSite.trim() === "") return "Belirtilmemiş";
  return q.saleSite;
}

function getQueryCountry(q) {
  return (q.eventCountry || "").toUpperCase() || "Bilinmiyor";
}

function getTicketCountGroup(count) {
  const val = count ?? 0;
  if (val === 0) return "0";
  if (val >= 1 && val <= 50) return "1-50";
  if (val >= 51 && val <= 100) return "50-100";
  if (val >= 101 && val <= 500) return "100-500";
  return "500+";
}

const SORT_PRIORITY = {
  FOUND: 1,
  PRICE_EXCEEDED: 2,
  ERROR: 3,
  FINDING: 4,
  PURCHASED: 5,
  STOPPED: 6,
};

// ── Cross-filter logic (same pattern as primary MainSection) ──

function applyFilters(mapped, filterState, excludeFilter) {
  return mapped.filter((q) => {
    // Search filter (order no + event name)
    if (excludeFilter !== "search" && filterState.searchQuery.trim()) {
      const query = filterState.searchQuery.toLowerCase();
      const matchesOrderNo = q.orderNo && q.orderNo.toLowerCase().includes(query);
      const matchesEventName = q.eventName && q.eventName.toLowerCase().includes(query);
      if (!matchesOrderNo && !matchesEventName) return false;
    }

    // Status filter
    if (excludeFilter !== "status" && filterState.selectedStatuses.size > 0) {
      if (!filterState.selectedStatuses.has(q.displayStatus)) return false;
    }

    // Country filter (eventCountry)
    if (excludeFilter !== "country" && filterState.selectedCountries.size > 0) {
      const country = getQueryCountry(q);
      if (!filterState.selectedCountries.has(country)) return false;
    }

    // Sale Site filter
    if (excludeFilter !== "saleSite" && filterState.selectedSaleSites.size > 0) {
      const qSaleSite = getQuerySaleSite(q);
      if (!filterState.selectedSaleSites.has(qSaleSite)) return false;
    }

    // Ticket Count filter
    if (excludeFilter !== "ticketCount" && filterState.selectedTicketCounts && filterState.selectedTicketCounts.size > 0) {
      const group = getTicketCountGroup(q.totalPlacesCount);
      if (!filterState.selectedTicketCounts.has(group)) return false;
    }

    return true;
  });
}

// ── Component ─────────────────────────────────────────────────────

export default function SecondaryMain({ queries = [], onRefresh }) {
  const [selectedQuery, setSelectedQuery] = useState(null);

  const [filterState, setFilterState] = useState({
    searchQuery: "",
    selectedCountries: new Set(),
    selectedSaleSites: new Set(),
    selectedStatuses: new Set(),
    selectedTicketCounts: new Set(),
    sortDateAsc: false,
    sortByProfit: "HIGH",
    primarySort: "profit",
  });

  // Pre-compute displayStatus and isExpired for all queries
  const mappedQueries = useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

    return queries.map((q) => {
      const displayStatus = getDisplayStatus(q);

      // Determine if this stopped query was auto-expired (date has passed)
      let isExpired = false;
      if (displayStatus === "STOPPED" && q.eventDate) {
        const parsedTime = parseDate(q.eventDate);
        if (parsedTime > 0 && parsedTime < todayStart) {
          isExpired = true;
        }
      }

      return {
        ...q,
        displayStatus,
        isExpired,
      };
    });
  }, [queries]);

  // Statuses excluded from badge counts (but still filterable)
  const EXCLUDED_FROM_COUNTS = new Set(["STOPPED", "PURCHASED"]);

  // ── Cross-filter counts ──

  const statusCounts = useMemo(() => {
    const filtered = applyFilters(mappedQueries, filterState, "status");
    const counts = {};
    filtered.forEach((q) => {
      counts[q.displayStatus] = (counts[q.displayStatus] || 0) + 1;
    });
    return counts;
  }, [mappedQueries, filterState]);

  const { countryCounts, countryExistence } = useMemo(() => {
    const filtered = applyFilters(mappedQueries, filterState, "country");
    const counts = {};
    const existence = new Set();
    filtered.forEach((q) => {
      const country = getQueryCountry(q);
      if (country !== "Bilinmiyor") {
        existence.add(country);
        if (!EXCLUDED_FROM_COUNTS.has(q.displayStatus)) {
          counts[country] = (counts[country] || 0) + 1;
        }
      }
    });
    return { countryCounts: counts, countryExistence: existence };
  }, [mappedQueries, filterState]);

  const { saleSiteCounts, saleSiteExistence } = useMemo(() => {
    const filtered = applyFilters(mappedQueries, filterState, "saleSite");
    const counts = {};
    const existence = new Set();
    filtered.forEach((q) => {
      const saleSite = getQuerySaleSite(q);
      existence.add(saleSite);
      if (!EXCLUDED_FROM_COUNTS.has(q.displayStatus)) {
        counts[saleSite] = (counts[saleSite] || 0) + 1;
      }
    });
    return { saleSiteCounts: counts, saleSiteExistence: existence };
  }, [mappedQueries, filterState]);

  const { ticketCountCounts, ticketCountExistence } = useMemo(() => {
    const filtered = applyFilters(mappedQueries, filterState, "ticketCount");
    const counts = { "0": 0, "1-50": 0, "50-100": 0, "100-500": 0, "500+": 0 };
    const existence = new Set();
    filtered.forEach((q) => {
      const group = getTicketCountGroup(q.totalPlacesCount);
      existence.add(group);
      if (!EXCLUDED_FROM_COUNTS.has(q.displayStatus)) {
        counts[group] = (counts[group] || 0) + 1;
      }
    });
    return { ticketCountCounts: counts, ticketCountExistence: existence };
  }, [mappedQueries, filterState]);

  // ── Final displayed queries: apply ALL filters + sorting ──

  const displayedQueries = useMemo(() => {
    if (mappedQueries.length === 0) return [];

    let filtered = applyFilters(mappedQueries, filterState, null);

    // Sort: first by status priority, then by active sort mode
    filtered.sort((a, b) => {
      const pA = SORT_PRIORITY[a.displayStatus] || 99;
      const pB = SORT_PRIORITY[b.displayStatus] || 99;
      if (pA !== pB) return pA - pB;

      if (filterState.primarySort === "date") {
        const timeA = a.eventDate ? parseDate(a.eventDate) : new Date(a.updatedAt || a.createdAt).getTime();
        const timeB = b.eventDate ? parseDate(b.eventDate) : new Date(b.updatedAt || b.createdAt).getTime();
        return filterState.sortDateAsc ? timeA - timeB : timeB - timeA;
      } else {
        // Profit sorting: (salePrice - foundPrice) — higher profit first
        const profitA = (a.salePrice != null && a.foundPrice != null) ? a.salePrice - a.foundPrice : -Infinity;
        const profitB = (b.salePrice != null && b.foundPrice != null) ? b.salePrice - b.foundPrice : -Infinity;
        return filterState.sortByProfit === "HIGH" ? profitB - profitA : profitA - profitB;
      }
    });

    return filtered;
  }, [mappedQueries, filterState]);

  // Keep selectedQuery in sync after data refresh
  const activeQuery = selectedQuery
    ? queries.find((q) => q.id === selectedQuery.id) || selectedQuery
    : null;

  if (queries.length === 0) {
    return (
      <section className={styles.mainSection}>
        <div className={styles.emptyState}>
          <span className={styles.emptyIcon}>📋</span>
          <p className={styles.emptyTitle}>Henüz aktif sorgu yok</p>
          <p className={styles.emptySubtitle}>
            Yukarıdan istek başlattığınızda sorgularınız burada görünecek.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className={styles.mainSection}>
      <SecondaryFilterBar
        filterState={filterState}
        onFilterChange={setFilterState}
        matchCount={displayedQueries.length}
        totalCount={mappedQueries.length}
        statusCounts={statusCounts}
        countryCounts={countryCounts}
        saleSiteCounts={saleSiteCounts}
        ticketCountCounts={ticketCountCounts}
        countryExistence={countryExistence}
        saleSiteExistence={saleSiteExistence}
        ticketCountExistence={ticketCountExistence}
      />

      <div className="flex flex-col items-center w-full">
        {displayedQueries.map((query) => (
          <SecondaryCard
            key={query.id}
            query={query}
            onRefresh={onRefresh}
            onClick={() => setSelectedQuery(query)}
          />
        ))}
        {displayedQueries.length === 0 && (
          <p className="text-gray-400 mt-8">Bu filtrelerle eşleşen kart yok.</p>
        )}
      </div>

      {activeQuery && (
        <SecondaryQueryModal
          query={activeQuery}
          onClose={() => setSelectedQuery(null)}
          onRefresh={onRefresh}
        />
      )}
    </section>
  );
}
