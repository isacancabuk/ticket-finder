import { useState, useCallback, useRef, useEffect } from "react";
import { apiFetch } from "../api";
import DateRangePickerPopover from "./DateRangePickerPopover";
import styles from "./GeneralSearchPanel.module.css";

/**
 * GeneralSearchPanel — City-based general event search for a given site.
 *
 * Currently supports: Viagogo
 *
 * Props:
 *   site            - "viagogo" (which site to search)
 *   onSelectEvent   - (event: {name, eventUrl, ...}) => void — called when user selects an event
 *   onClose         - () => void — close the panel
 */
export default function GeneralSearchPanel({ site, onSelectEvent, onClose }) {
  /* ── City autocomplete ─────────────────────────────────── */
  const [cityQuery, setCityQuery] = useState("");
  const [citySuggestions, setCitySuggestions] = useState([]);
  const [showCitySuggestions, setShowCitySuggestions] = useState(false);
  const [selectedCity, setSelectedCity] = useState(null);
  const [cityLoading, setCityLoading] = useState(false);
  const cityInputRef = useRef(null);
  const cityDebounceRef = useRef(null);
  const suggestionsRef = useRef(null);

  /* ── Date range ────────────────────────────────────────── */
  const [dateFrom, setDateFrom] = useState(null); // "YYYY-MM-DD" or null
  const [dateTo, setDateTo] = useState(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const datePickerAnchorRef = useRef(null);

  /* ── Events ────────────────────────────────────────────── */
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [currentPage, setCurrentPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [selectedEventId, setSelectedEventId] = useState(null);

  // Close city suggestions on outside click
  useEffect(() => {
    function handleClick(e) {
      if (
        suggestionsRef.current &&
        !suggestionsRef.current.contains(e.target) &&
        cityInputRef.current &&
        !cityInputRef.current.contains(e.target)
      ) {
        setShowCitySuggestions(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  /* ── City search (debounced) ───────────────────────────── */
  const handleCityInput = useCallback((e) => {
    const val = e.target.value;
    setCityQuery(val);
    setSelectedCity(null);

    if (cityDebounceRef.current) clearTimeout(cityDebounceRef.current);

    if (val.trim().length < 3) {
      setCitySuggestions([]);
      setShowCitySuggestions(false);
      return;
    }

    setCityLoading(true);
    cityDebounceRef.current = setTimeout(async () => {
      try {
        const res = await apiFetch(
          `/secondary/general-search/geocode?q=${encodeURIComponent(val.trim())}`
        );
        if (res.ok) {
          const data = await res.json();
          setCitySuggestions(data.cities || []);
          setShowCitySuggestions(true);
        }
      } catch {
        // silently fail
      } finally {
        setCityLoading(false);
      }
    }, 400);
  }, []);

  const handleSelectCity = useCallback((city) => {
    setSelectedCity(city);
    setCityQuery(city.name + ", " + city.country);
    setShowCitySuggestions(false);
  }, []);

  /* ── Date range handler ────────────────────────────────── */
  const handleDateChange = useCallback((from, to) => {
    setDateFrom(from);
    setDateTo(to);
  }, []);

  const getDateLabel = () => {
    if (!dateFrom && !dateTo) return "Tüm Tarihler";
    if (dateFrom && dateTo) {
      const fmtShort = (str) => {
        const d = new Date(str + "T00:00:00");
        return `${d.getDate()} ${["Oca","Şub","Mar","Nis","May","Haz","Tem","Ağu","Eyl","Eki","Kas","Ara"][d.getMonth()]}`;
      };
      return `${fmtShort(dateFrom)} - ${fmtShort(dateTo)}`;
    }
    if (dateFrom) return `${dateFrom}'den itibaren`;
    return "Tüm Tarihler";
  };

  /* ── Fetch explore events ──────────────────────────────── */
  // Viagogo: page 0-indexed, from/to as Unix ms
  // Vivid:   page 1-indexed, startDate/endDate as YYYY-MM-DD
  const isVivid = site === "vivid";
  const initialPage = isVivid ? 1 : 0;

  const fetchExploreEvents = useCallback(
    async (page) => {
      if (!selectedCity) return;
      setLoading(true);

      try {
        let url = `/secondary/general-search/${site}/explore?lat=${selectedCity.lat}&lon=${selectedCity.lon}&page=${page}`;

        if (isVivid) {
          // Vivid: startDate/endDate as YYYY-MM-DD
          if (dateFrom) url += `&startDate=${dateFrom}`;
          if (dateTo) url += `&endDate=${dateTo}`;
        } else {
          // Viagogo: from/to as Unix ms timestamps
          if (dateFrom) {
            const fromMs = new Date(dateFrom + "T00:00:00").getTime();
            url += `&from=${fromMs}`;
          }
          if (dateTo) {
            const toMs = new Date(dateTo + "T23:59:59.999").getTime();
            url += `&to=${toMs}`;
          }
        }

        const res = await apiFetch(url);
        if (res.ok) {
          const data = await res.json();
          if (page === initialPage) {
            setEvents(data.events || []);
          } else {
            setEvents((prev) => [...prev, ...(data.events || [])]);
          }
          setCurrentPage(data.page ?? page);
          setHasMore(data.hasMore || false);
        }
      } catch {
        // silently fail
      } finally {
        setLoading(false);
        setHasSearched(true);
      }
    },
    [selectedCity, site, dateFrom, dateTo, isVivid, initialPage]
  );

  const handleSearch = useCallback(() => {
    if (!selectedCity) return;
    setEvents([]);
    setCurrentPage(initialPage);
    setSelectedEventId(null);
    fetchExploreEvents(initialPage);
  }, [selectedCity, fetchExploreEvents, initialPage]);

  const handleLoadMore = useCallback(() => {
    if (!hasMore || loading) return;
    fetchExploreEvents(currentPage + 1);
  }, [hasMore, loading, currentPage, fetchExploreEvents]);

  /* ── Event selection ───────────────────────────────────── */
  const handleEventSelect = useCallback(
    (event) => {
      if (selectedEventId === event.eventId) {
        setSelectedEventId(null);
        return;
      }
      setSelectedEventId(event.eventId);
      // Notify parent — provide event in the format expected by SecondaryHeader
      onSelectEvent?.({
        id: event.eventId,
        name: event.name,
        eventUrl: event.url,
        venue: event.venueName,
        city: event.venueLocation,
        time: event.formattedTime,
        date: event.formattedDate,
        dayOfWeek: event.dayOfWeek,
        imageUrl: event.imageUrl,
      });
    },
    [selectedEventId, onSelectEvent]
  );

  const siteLabel = site === "viagogo" ? "Viagogo" : site;

  return (
    <div className={styles.panel}>
      {/* ── Header ── */}
      <div className={styles.panelHeader}>
        <h3 className={styles.panelTitle}>
          🌍 {siteLabel} Genel Arama
        </h3>
        <button type="button" className={styles.panelCloseBtn} onClick={onClose}>
          ✕
        </button>
      </div>

      {/* ── Filters Row ── */}
      <div className={styles.filtersRow}>
        {/* City input */}
        <div className={styles.cityInputWrapper}>
          <span className={styles.cityIcon}>📍</span>
          <input
            ref={cityInputRef}
            type="text"
            className={styles.cityInput}
            placeholder="Şehir adı girin..."
            value={cityQuery}
            onChange={handleCityInput}
            onFocus={() => {
              if (citySuggestions.length > 0) setShowCitySuggestions(true);
            }}
          />
          {cityLoading && <span className={styles.citySpinner}>⟳</span>}
          {selectedCity && (
            <span className={styles.cityCheck}>✓</span>
          )}

          {/* City suggestions dropdown */}
          {showCitySuggestions && citySuggestions.length > 0 && (
            <div className={styles.cityDropdown} ref={suggestionsRef}>
              {citySuggestions.map((city, idx) => (
                <button
                  key={`${city.lat}-${city.lon}-${idx}`}
                  type="button"
                  className={styles.cityOption}
                  onClick={() => handleSelectCity(city)}
                >
                  <span className={styles.cityOptionName}>{city.name}</span>
                  <span className={styles.cityOptionCountry}>
                    {city.country}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Date filter button */}
        <div className={styles.dateFilterWrapper} ref={datePickerAnchorRef}>
          <button
            type="button"
            className={`${styles.dateFilterBtn} ${dateFrom ? styles.dateFilterBtnActive : ""}`}
            onClick={() => setShowDatePicker((p) => !p)}
          >
            📅 {getDateLabel()}
            <span className={styles.dateChevron}>{showDatePicker ? "▴" : "▾"}</span>
          </button>

          {showDatePicker && (
            <DateRangePickerPopover
              fromDate={dateFrom}
              toDate={dateTo}
              onChange={handleDateChange}
              onClose={() => setShowDatePicker(false)}
            />
          )}
        </div>

        {/* Search button */}
        <button
          type="button"
          className={styles.searchBtn}
          disabled={!selectedCity || loading}
          onClick={handleSearch}
        >
          {loading ? "Aranıyor..." : "🔍 Ara"}
        </button>
      </div>

      {/* ── Results ── */}
      {hasSearched && !loading && events.length === 0 && (
        <div className={styles.noResults}>Etkinlik bulunamadı.</div>
      )}

      {events.length > 0 && (
        <>
          <div className={styles.resultsInfo}>
            <span>
              📍 <strong>{selectedCity?.name}</strong> yakınında{" "}
              {dateFrom ? `(${getDateLabel()})` : ""} — {events.length} etkinlik
            </span>
          </div>

          <div className={styles.eventsGrid}>
            {events.map((event) => {
              const isSelected = selectedEventId === event.eventId;
              return (
                <div
                  key={event.eventId}
                  className={`${styles.eventCard} ${isSelected ? styles.eventCardSelected : ""}`}
                  onClick={() => handleEventSelect(event)}
                >
                  {event.imageUrl && (
                    <div className={styles.eventImageWrapper}>
                      <img
                        src={event.imageUrl}
                        alt={event.name}
                        className={styles.eventImage}
                        loading="lazy"
                        onError={(e) => {
                          e.target.style.display = "none";
                        }}
                      />
                      {isSelected && (
                        <div className={styles.selectedOverlay}>✓</div>
                      )}
                    </div>
                  )}
                  <div className={styles.eventContent}>
                    <span className={styles.eventName}>{event.name}</span>
                    <span className={styles.eventDetails}>
                      {event.dayOfWeek}, {event.formattedDate} • {event.formattedTime}
                    </span>
                    <span className={styles.eventVenue}>
                      {event.venueName}
                    </span>
                    {event.venueLocation && (
                      <span className={styles.eventLocation}>
                        📍 {event.venueLocation}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Load More / Pagination */}
          {hasMore && (
            <button
              type="button"
              className={styles.loadMoreBtn}
              onClick={handleLoadMore}
              disabled={loading}
            >
              {loading ? "Yükleniyor..." : "Daha Fazla Göster"}
            </button>
          )}
        </>
      )}

      {/* Loading indicator */}
      {loading && events.length === 0 && (
        <div className={styles.loadingState}>
          <span className={styles.loadingDot}>Etkinlikler aranıyor</span>
          <span className={styles.loadingDot}>&nbsp;.</span>
          <span className={styles.loadingDot}>.</span>
          <span className={styles.loadingDot}>.</span>
        </div>
      )}
    </div>
  );
}
