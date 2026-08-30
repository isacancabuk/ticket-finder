import { useState, useCallback, useRef, useEffect } from "react";
import { apiFetch } from "../api";
import DateRangePickerPopover from "./DateRangePickerPopover";
import styles from "./GeneralSearchPanel.module.css";

import ViagogoLogo from "../assets/ViaGogo.png";
import StubHubLogo from "../assets/StubHub.png";
import GigsbergLogo from "../assets/Gigsberg.jpg";
import VividLogo from "../assets/Vivid.png";
import TicomboLogo from "../assets/Ticombo.png";
import TixStockLogo from "../assets/TixStock.png";

const SITE_META = {
  viagogo:  { label: "Viagogo",  logo: ViagogoLogo,  color: "#50b848", placeholder: "Şehir adı girin (örn: Londra, Paris)..." },
  stubhub:  { label: "StubHub",  logo: StubHubLogo,  color: "#a855f7", placeholder: "Şehir adı girin (örn: New York, Madrid)..." },
  gigsberg: { label: "Gigsberg", logo: GigsbergLogo, color: "#3b82f6", placeholder: "Ülke seçin veya şehir arayın..." },
  vivid:    { label: "Vivid",    logo: VividLogo,    color: "#ec4899", placeholder: "Şehir adı girin (örn: Los Angeles, Chicago)..." },
  ticombo:  { label: "Ticombo",  logo: TicomboLogo,  color: "#14b8a6", placeholder: "Şehir adı girin (örn: Berlin, Milano)..." },
  tixstock: { label: "TixStock", logo: TixStockLogo, color: "#10b981", placeholder: "Şehir adı girin (örn: Amsterdam, Roma)..." },
};

/**
 * GeneralSearchPanel — City-based general event search for a given site.
 *
 * Supports: Viagogo, Vivid, StubHub, Ticombo, Gigsberg
 *
 * Props:
 *   site              - "viagogo" | "vivid" | "stubhub" | "ticombo" | "gigsberg"
 *   onSelectEvent     - (event) => void — called when user selects a specific event
 *   onSearchPerformer - (performerName, dateFrom, dateTo) => void — StubHub: search performer by name
 *   onClose           - () => void — close the panel
 */
/* ─── Modern Minimalist SVG Icons ─── */
const LocationPinIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
    <circle cx="12" cy="10" r="3" />
  </svg>
);

const GlobeIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10" />
    <line x1="2" y1="12" x2="22" y2="12" />
    <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
  </svg>
);

const BuildingIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="4" y="2" width="16" height="20" rx="2" ry="2" />
    <line x1="9" y1="6" x2="9.01" y2="6" />
    <line x1="15" y1="6" x2="15.01" y2="6" />
    <line x1="9" y1="10" x2="9.01" y2="10" />
    <line x1="15" y1="10" x2="15.01" y2="10" />
    <line x1="9" y1="14" x2="9.01" y2="14" />
    <line x1="15" y1="14" x2="15.01" y2="14" />
    <line x1="9" y1="18" x2="15" y2="18" />
  </svg>
);

const CalendarIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
    <line x1="16" y1="2" x2="16" y2="6" />
    <line x1="8" y1="2" x2="8" y2="6" />
    <line x1="3" y1="10" x2="21" y2="10" />
  </svg>
);

const SearchIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11" cy="11" r="8" />
    <line x1="21" y1="21" x2="16.65" y2="16.65" />
  </svg>
);

const SpinnerIcon = () => (
  <svg className={styles.spinnerSvg} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
    <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
  </svg>
);

function parseDateBadge(formattedDate) {
  if (!formattedDate) return { month: "ETK", day: "•" };
  try {
    const str = String(formattedDate).trim();
    if (str.includes(".") || str.includes("-")) {
      const sep = str.includes(".") ? "." : "-";
      const parts = str.split(sep);
      if (parts.length >= 3) {
        let day = parts[0];
        let mNum = parseInt(parts[1], 10);
        if (parts[0].length === 4) {
          day = parts[2];
          mNum = parseInt(parts[1], 10);
        }
        const months = ["OCA", "ŞUB", "MAR", "NİS", "MAY", "HAZ", "TEM", "AĞU", "EYL", "EKİ", "KAS", "ARA"];
        return { month: months[mNum - 1] || "ETK", day: parseInt(day, 10) || day };
      }
    }
    const parts = str.split(/[\s,]+/);
    const dayPart = parts.find((p) => /^\d{1,2}$/.test(p));
    const monthPart = parts.find(
      (p) =>
        /^[a-zA-ZçğıöşüÇĞİÖŞÜ]{3,9}$/.test(p) &&
        !/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun|Pzt|Sal|Çar|Per|Cum|Cmt|Paz)/i.test(p)
    );
    if (dayPart && monthPart) {
      return { month: monthPart.toUpperCase().slice(0, 3), day: dayPart };
    }
    const d = new Date(str);
    if (!isNaN(d.getTime())) {
      const month = d.toLocaleDateString("en-US", { month: "short" }).toUpperCase();
      const day = d.getDate();
      return { month, day };
    }
  } catch {
    /* ignore */
  }
  return { month: "ETK", day: "•" };
}

export default function GeneralSearchPanel({
  site,
  onSelectEvent,
  onSearchPerformer,
  onClose,
}) {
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

  /* ── Events / Groups ───────────────────────────────────── */
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [currentPage, setCurrentPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [selectedEventId, setSelectedEventId] = useState(null);

  const isStubhub = site === "stubhub";
  const isVivid = site === "vivid";
  const isTicombo = site === "ticombo";
  const isGigsberg = site === "gigsberg";
  const isTixstock = site === "tixstock";

  /* ── Gigsberg: Country → City dropdowns ─────────────────── */
  const [gigsbergCountries, setGigsbergCountries] = useState([]);
  const [gigsbergCities, setGigsbergCities] = useState([]);
  const [selectedCountry, setSelectedCountry] = useState(null);
  const [selectedGigsbergCity, setSelectedGigsbergCity] = useState(null);
  const [citiesLoading, setCitiesLoading] = useState(false);
  const [countrySearch, setCountrySearch] = useState("");
  const [citySearch, setCitySearch] = useState("");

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

  /* ── Gigsberg: fetch countries on mount ─────────────────── */
  useEffect(() => {
    if (!isGigsberg) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch("/secondary/general-search/gigsberg/countries");
        if (res.ok && !cancelled) {
          const data = await res.json();
          setGigsbergCountries(data.countries || []);
        }
      } catch { /* ignore */ }
    })();
    return () => { cancelled = true; };
  }, [isGigsberg]);

  /* ── Gigsberg: fetch cities when country changes ────────── */
  useEffect(() => {
    if (!isGigsberg || !selectedCountry) {
      setGigsbergCities([]);
      setSelectedGigsbergCity(null);
      return;
    }
    let cancelled = false;
    setCitiesLoading(true);
    (async () => {
      try {
        const res = await apiFetch(
          `/secondary/general-search/gigsberg/cities?countryId=${selectedCountry.id}`
        );
        if (res.ok && !cancelled) {
          const data = await res.json();
          setGigsbergCities(data.cities || []);
        }
      } catch { /* ignore */ }
      finally { if (!cancelled) setCitiesLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [isGigsberg, selectedCountry]);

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
  // StubHub: startIndex-based (0, 12, 24), eventStartDate/eventEndDate as YYYY-MM-DD
  // Gigsberg: page 1-indexed, countryId/cityId + fromDate/toDate
  const initialPage = (isVivid || isGigsberg) ? 1 : 0;

  const fetchExploreEvents = useCallback(
    async (page) => {
      // Gigsberg uses countryId+cityId; others use selectedCity (lat/lon)
      if (!isGigsberg && !selectedCity) return;
      if (isGigsberg && !selectedCountry) return;
      setLoading(true);

      try {
        let url;

        if (isStubhub) {
          // StubHub: uses startIndex instead of page
          const startIndex = page * 12; // PAGE_SIZE = 12
          url = `/secondary/general-search/stubhub/explore?lat=${selectedCity.lat}&lon=${selectedCity.lon}&startIndex=${startIndex}`;
          if (dateFrom) url += `&eventStartDate=${dateFrom}`;
          if (dateTo) url += `&eventEndDate=${dateTo}`;
        } else if (isGigsberg) {
          // Gigsberg: countryId + cityId + fromDate/toDate (page is 1-indexed)
          url = `/secondary/general-search/gigsberg/explore?countryId=${selectedCountry.id}&page=${page}`;
          if (selectedGigsbergCity) url += `&cityId=${selectedGigsbergCity.id}`;
          if (dateFrom) url += `&fromDate=${dateFrom}`;
          if (dateTo) url += `&toDate=${dateTo}`;
        } else if (isVivid || isTicombo) {
          // Vivid & Ticombo: startDate/endDate as YYYY-MM-DD
          url = `/secondary/general-search/${site}/explore?lat=${selectedCity.lat}&lon=${selectedCity.lon}&page=${page}`;
          if (dateFrom) url += `&startDate=${dateFrom}`;
          if (dateTo) url += `&endDate=${dateTo}`;
        } else if (isTixstock) {
          // TixStock: cityName + lat/lon + startDate/endDate
          url = `/secondary/general-search/tixstock/explore?cityName=${encodeURIComponent(selectedCity.name)}&lat=${selectedCity.lat}&lon=${selectedCity.lon}&page=${page}`;
          if (dateFrom) url += `&startDate=${dateFrom}`;
          if (dateTo) url += `&endDate=${dateTo}`;
        } else {
          // Viagogo: from/to as Unix ms timestamps
          url = `/secondary/general-search/${site}/explore?lat=${selectedCity.lat}&lon=${selectedCity.lon}&page=${page}`;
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
    [selectedCity, selectedCountry, selectedGigsbergCity, site, dateFrom, dateTo, isVivid, isStubhub, isTicombo, isGigsberg, initialPage]
  );

  const handleSearch = useCallback(() => {
    if (!isGigsberg && !selectedCity) return;
    if (isGigsberg && !selectedCountry) return;
    setEvents([]);
    setCurrentPage(initialPage);
    setSelectedEventId(null);
    fetchExploreEvents(isGigsberg ? 1 : initialPage);
  }, [selectedCity, selectedCountry, isGigsberg, fetchExploreEvents, initialPage]);

  const handleLoadMore = useCallback(() => {
    if (!hasMore || loading) return;
    fetchExploreEvents(currentPage + 1);
  }, [hasMore, loading, currentPage, fetchExploreEvents]);

  /* ── Event selection (Viagogo / Vivid) ─────────────────── */
  const handleEventSelect = useCallback(
    (event) => {
      if (selectedEventId === event.eventId) {
        setSelectedEventId(null);
        return;
      }
      setSelectedEventId(event.eventId);
      onSelectEvent?.({
        id: event.eventId || event.id,
        name: event.name,
        eventUrl: event.eventUrl || event.url,
        mapUrl: event.mapUrl || null,
        venue: event.venueName || event.venue,
        city: event.venueLocation || event.city,
        time: event.formattedTime || event.time,
        date: event.formattedDate || event.date,
        dayOfWeek: event.dayOfWeek,
        imageUrl: event.imageUrl,
      });
    },
    [selectedEventId, onSelectEvent]
  );

  /* ── StubHub: Performer card click ─────────────────────── */
  const handlePerformerClick = useCallback(
    (group) => {
      if (group.eventCount === 1 && group.events?.length === 1) {
        // Single event — select it directly
        const e = group.events[0];
        setSelectedEventId(e.eventId);
        onSelectEvent?.({
          id: e.eventId,
          name: e.name,
          eventUrl: e.url,
          venue: e.venueName,
          city: e.venueLocation,
          time: e.formattedTime,
          date: e.formattedDate,
          dayOfWeek: e.dayOfWeek,
          imageUrl: group.imageUrl,
        });
      } else {
        // Multiple events — trigger performer search
        onSearchPerformer?.(group.performerName, dateFrom, dateTo);
      }
    },
    [onSelectEvent, onSearchPerformer, dateFrom, dateTo]
  );

  const meta = SITE_META[site] || { label: site, logo: null, color: "#305bce", placeholder: "Şehir adı girin..." };
  const siteLabel = meta.label;

  return (
    <div className={styles.panel}>
      {/* ── Sub Header Bar ── */}
      <div className={styles.panelHeader}>
        <div className={styles.headerInfoGroup}>
          <div className={styles.activeSiteBadge} style={{ "--site-accent": meta.color }}>
            {meta.logo && <img src={meta.logo} alt={meta.label} className={styles.activeSiteLogo} />}
            <span className={styles.activeSiteName}>{meta.label}</span>
          </div>
          <span className={styles.headerSubtitle}>
            {isGigsberg
              ? "Ülke ve şehir seçerek bölgedeki etkinlikleri tarayın"
              : "Şehir adı girerek yaklaşan etkinlikleri listeleyin"}
          </span>
        </div>
        <button type="button" className={styles.panelCloseBtn} onClick={onClose} title="Genel aramayı kapat">
          ✕
        </button>
      </div>

      {/* ── Filters Row ── */}
      <div className={styles.filtersRow}>
        {/* Gigsberg: Country → City dropdowns */}
        {isGigsberg ? (
          <>
            {/* Country dropdown */}
            <div className={styles.cityInputWrapper}>
              <span className={styles.cityIcon}><GlobeIcon /></span>
              <input
                type="text"
                className={styles.cityInput}
                placeholder="Ülke ara (örn: İngiltere, Almanya)..."
                value={countrySearch}
                onChange={(e) => setCountrySearch(e.target.value)}
                onFocus={() => setShowCitySuggestions(true)}
              />
              {selectedCountry && (
                <span className={styles.cityCheck}>✓ {selectedCountry.name}</span>
              )}
              {showCitySuggestions && countrySearch.length > 0 && (
                <div className={styles.cityDropdown} ref={suggestionsRef}>
                  {gigsbergCountries
                    .filter((c) =>
                      c.name.toLowerCase().includes(countrySearch.toLowerCase())
                    )
                    .slice(0, 15)
                    .map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className={styles.cityOption}
                        onClick={() => {
                          setSelectedCountry(c);
                          setCountrySearch(c.name);
                          setSelectedGigsbergCity(null);
                          setCitySearch("");
                          setShowCitySuggestions(false);
                        }}
                      >
                        <span className={styles.cityOptionName}>{c.name}</span>
                        <span className={styles.cityOptionCountry}>{c.code}</span>
                      </button>
                    ))}
                </div>
              )}
            </div>

            {/* City dropdown (appears after country selected) */}
            {selectedCountry && (
              <div className={styles.cityInputWrapper}>
                <span className={styles.cityIcon}><BuildingIcon /></span>
                <input
                  type="text"
                  className={styles.cityInput}
                  placeholder={citiesLoading ? "Şehirler yükleniyor..." : "Şehir ara (opsiyonel)..."}
                  value={citySearch}
                  onChange={(e) => { setCitySearch(e.target.value); setSelectedGigsbergCity(null); }}
                  disabled={citiesLoading}
                />
                {selectedGigsbergCity && (
                  <span className={styles.cityCheck}>✓</span>
                )}
                {citySearch.length > 0 && !selectedGigsbergCity && gigsbergCities.length > 0 && (
                  <div className={styles.cityDropdown}>
                    {gigsbergCities
                      .filter((c) =>
                        c.name.toLowerCase().includes(citySearch.toLowerCase())
                      )
                      .slice(0, 15)
                      .map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          className={styles.cityOption}
                          onClick={() => {
                            setSelectedGigsbergCity(c);
                            setCitySearch(c.name);
                          }}
                        >
                          <span className={styles.cityOptionName}>{c.name}</span>
                        </button>
                      ))}
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          /* Standard city input (geocode) — non-Gigsberg sites */
          <div className={styles.cityInputWrapper}>
            <span className={styles.cityIcon}><LocationPinIcon /></span>
            <input
              ref={cityInputRef}
              type="text"
              className={styles.cityInput}
              placeholder={meta.placeholder}
              value={cityQuery}
              onChange={handleCityInput}
              onFocus={() => {
                if (citySuggestions.length > 0) setShowCitySuggestions(true);
              }}
            />
            {cityLoading && <span className={styles.citySpinner}><SpinnerIcon /></span>}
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
        )}

        {/* Date filter button */}
        <div className={styles.dateFilterWrapper} ref={datePickerAnchorRef}>
          <button
            type="button"
            className={`${styles.dateFilterBtn} ${dateFrom ? styles.dateFilterBtnActive : ""}`}
            onClick={() => setShowDatePicker((p) => !p)}
            title="Tarih aralığı filtrele"
          >
            <span className={styles.dateIcon}><CalendarIcon /></span>
            <span>{getDateLabel()}</span>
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
          disabled={isGigsberg ? (!selectedCountry || loading) : (!selectedCity || loading)}
          onClick={handleSearch}
        >
          {loading ? (
            <>
              <SpinnerIcon />
              <span>Aranıyor...</span>
            </>
          ) : (
            <>
              <SearchIcon />
              <span>Ara</span>
            </>
          )}
        </button>
      </div>

      {/* ── Results ── */}
      {hasSearched && !loading && events.length === 0 && (
        <div className={styles.noResults}>Etkinlik bulunamadı.</div>
      )}

      {events.length > 0 && (
        <>
          <div className={styles.resultsInfo}>
            <span className={styles.resultsInfoText}>
              <LocationPinIcon />
              <span>
                <strong>{isGigsberg ? (selectedGigsbergCity?.name || selectedCountry?.name) : selectedCity?.name}</strong> yakınında{" "}
                {dateFrom ? `(${getDateLabel()})` : ""} — {events.length}{" "}
                {isStubhub ? "sanatçı/takım" : "etkinlik"}
              </span>
            </span>
          </div>

          <div className={styles.eventsGrid}>
            {isStubhub
              ? /* ── StubHub: Performer/Grouping Cards ────────── */
                events.map((group) => {
                  const firstEvent = group.events?.[0];
                  const isSelected =
                    selectedEventId === firstEvent?.eventId &&
                    group.eventCount === 1;
                  const dateInfo = parseDateBadge(firstEvent?.formattedDate || group.date);
                  return (
                    <div
                      key={`${group.performerId}-${group.type}`}
                      className={`${styles.eventCard} ${isSelected ? styles.eventCardSelected : ""}`}
                      onClick={() => handlePerformerClick(group)}
                    >
                      {group.imageUrl && (
                        <div className={styles.eventImageWrapper}>
                          <img
                            src={group.imageUrl}
                            alt={group.performerName}
                            className={styles.eventImage}
                            loading="lazy"
                            onError={(e) => {
                              e.target.style.display = "none";
                            }}
                          />
                          {isSelected && (
                            <div className={styles.selectedOverlay}>✓</div>
                          )}
                          {group.eventCount > 1 && (
                            <div className={styles.eventCountBadge}>
                              {group.eventCount} etkinlik
                            </div>
                          )}
                        </div>
                      )}

                      {/* Mobile Date Badge */}
                      <div className={styles.mobileEventDateBadge}>
                        <span className={styles.mobileEventDateMonth}>{dateInfo.month}</span>
                        <span className={styles.mobileEventDateDay}>{dateInfo.day}</span>
                      </div>

                      <div className={styles.eventContent}>
                        <span className={styles.eventName}>
                          {group.performerName}
                        </span>
                        {firstEvent && (
                          <>
                            <span className={styles.eventDetails}>
                              {firstEvent.dayOfWeek}, {firstEvent.formattedDate}{" "}
                              • {firstEvent.formattedTime}
                            </span>
                            <span className={styles.eventVenue}>
                              {firstEvent.formattedTime ? `${firstEvent.formattedTime} · ` : ""}
                              {firstEvent.venueLocation || ""}
                              {firstEvent.venueName ? ` · ${firstEvent.venueName}` : ""}
                            </span>
                            {firstEvent.venueLocation && (
                              <span className={styles.eventLocation}>
                                <LocationPinIcon />
                                <span>{firstEvent.venueLocation}</span>
                              </span>
                            )}
                          </>
                        )}
                        {group.eventCount > 1 && (
                          <span className={styles.eventCountLabel}>
                            {group.eventCount} etkinlik · Tümünü gör →
                          </span>
                        )}
                      </div>

                      {/* Mobile Action Button */}
                      <button
                        type="button"
                        className={`${styles.mobileEventSelectBtn} ${isSelected ? styles.mobileEventSelectBtnActive : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handlePerformerClick(group);
                        }}
                      >
                        {group.eventCount > 1 ? (
                          "Gör →"
                        ) : isSelected ? (
                          <span className="flex items-center gap-1">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                            <span>Seçildi</span>
                          </span>
                        ) : (
                          "Seç"
                        )}
                      </button>
                    </div>
                  );
                })
              : /* ── Viagogo / Vivid / Gigsberg / Ticombo / TixStock: Direct Event Cards ──────── */
                events.map((event) => {
                  const isSelected = selectedEventId === event.eventId;
                  const dateInfo = parseDateBadge(event.formattedDate || event.date);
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

                      {/* Mobile Date Badge */}
                      <div className={styles.mobileEventDateBadge}>
                        <span className={styles.mobileEventDateMonth}>{dateInfo.month}</span>
                        <span className={styles.mobileEventDateDay}>{dateInfo.day}</span>
                      </div>

                      <div className={styles.eventContent}>
                        <span className={styles.eventName}>{event.name}</span>
                        <span className={styles.eventDetails}>
                          {event.dayOfWeek}, {event.formattedDate} •{" "}
                          {event.formattedTime}
                        </span>
                        <span className={styles.eventVenue}>
                          {event.formattedTime ? `${event.formattedTime} · ` : ""}
                          {event.venueLocation || event.city || ""}
                          {event.venueName ? ` · ${event.venueName}` : ""}
                        </span>
                        {event.venueLocation && (
                          <span className={styles.eventLocation}>
                            <LocationPinIcon />
                            <span>{event.venueLocation}</span>
                          </span>
                        )}
                      </div>

                      {/* Mobile Action Button */}
                      <button
                        type="button"
                        className={`${styles.mobileEventSelectBtn} ${isSelected ? styles.mobileEventSelectBtnActive : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleEventSelect(event);
                        }}
                      >
                        {isSelected ? (
                          <span className="flex items-center gap-1">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                            <span>Seçildi</span>
                          </span>
                        ) : (
                          "Seç"
                        )}
                      </button>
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
