import { useState, useCallback, useRef } from "react";
import { apiFetch } from "../api";
import Input from "../Shared/Input";
import Button from "../Shared/Button";
import SectionPicker from "../Shared/SectionPicker";
import DateRangePickerPopover from "./DateRangePickerPopover";
import GeneralSearchPanel from "./GeneralSearchPanel";
import styles from "./SecondaryHeader.module.css";

import ViagogoLogo from "../assets/ViaGogo.png";
import StubHubLogo from "../assets/StubHub.png";
import GigsbergLogo from "../assets/Gigsberg.jpg";
import VividLogo from "../assets/Vivid.png";
import TicomboLogo from "../assets/Ticombo.png";
import TixStockLogo from "../assets/TixStock.png";

const SITES = [
  { value: "viagogo", label: "Viagogo" },
  { value: "stubhub", label: "StubHub" },
  { value: "gigsberg", label: "Gigsberg" },
  { value: "vivid", label: "Vivid" },
  { value: "ticombo", label: "Ticombo" },
  { value: "tixstock", label: "TixStock" },
];

const SALE_SITES = ["ViaGogo", "StubHub", "Tixstock", "Vivid", "Gigsberg", "Ticombo"];

/** Format a date string (e.g. "2026-12-07") to Turkish locale */
function formatDateTR(dateStr) {
  if (!dateStr) return "";
  try {
    const d = new Date(dateStr + "T00:00:00");
    return d.toLocaleDateString("tr-TR", {
      day: "numeric",
      month: "long",
      year: "numeric",
      weekday: "long",
    });
  } catch {
    return dateStr;
  }
}

export default function SecondaryHeader({ onQueryCreated }) {
  /* ── Form fields ────────────────────────────────────────────── */
  const [orderNo, setOrderNo] = useState("");
  const [saleSite, setSaleSite] = useState("");
  const [note, setNote] = useState("");
  const [minSeats, setMinSeats] = useState("");
  const [salePrice, setSalePrice] = useState("");
  const [saleCurrency, setSaleCurrency] = useState("EUR");
  const [section, setSection] = useState("");
  const [maxPrice, setMaxPrice] = useState("");

  /* ── Filter state ───────────────────────────────────────────── */
  const [searchDateFrom, setSearchDateFrom] = useState("");
  const [searchDateTo, setSearchDateTo] = useState("");
  const [showDatePicker, setShowDatePicker] = useState(false);

  /* ── Search state ───────────────────────────────────────────── */
  const [site, setSite] = useState("viagogo");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeQuery, setActiveQuery] = useState("");

  /* ── Event search results ───────────────────────────────────── */
  const [events, setEvents] = useState([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [title, setTitle] = useState(null);
  const [loading, setLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  /* ── Event selection & section picker ──────────────────────── */
  const [selectedEventUrl, setSelectedEventUrl] = useState(null);
  const [selectedEventId, setSelectedEventId] = useState(null);
  const [selectedEventMapUrl, setSelectedEventMapUrl] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerError, setPickerError] = useState(null);
  const [pickerSections, setPickerSections] = useState([]);
  const [pickerSelectedCodes, setPickerSelectedCodes] = useState([]);
  const [sectionWarning, setSectionWarning] = useState(false);
  const [invalidSections, setInvalidSections] = useState([]);
  const sectionInputRef = useRef(null);

  /* ── General Search state ─────────────────────────────── */
  const [generalSearchSite, setGeneralSearchSite] = useState(null);

  const lookupTimer = useRef(null);

  /* ── Order No lookup ────────────────────────────────────────── */
  const lookupOrder = useCallback(async (orderNoValue) => {
    const trimmed = orderNoValue.trim();
    if (!trimmed) return;

    try {
      const res = await apiFetch(
        `/secondary/lookup?orderNo=${encodeURIComponent(trimmed)}`
      );
      if (res.ok) {
        const data = await res.json();
        if (data.eventName) setSearchQuery(data.eventName);
        setMinSeats(data.minSeats != null ? String(data.minSeats) : "");
        // Case-insensitive match against dropdown options
        const matchedSite = SALE_SITES.find(
          (s) => s.toLowerCase() === (data.saleSite || "").toLowerCase()
        );
        setSaleSite(matchedSite || data.saleSite || "");
        setSalePrice(data.salePrice != null ? String(data.salePrice) : "");
        if (data.salePriceCurrency || data.saleCurrency) {
          setSaleCurrency(data.salePriceCurrency || data.saleCurrency);
        }
        setSection(data.section || "");
        setNote(data.description || "");
        setMaxPrice(data.maxPrice != null ? String(data.maxPrice) : "");
        // Auto-fill date filter with ±1 day margin for timezone / local date accuracy
        if (data.eventDate) {
          const cleanDate = data.eventDate.slice(0, 10);
          const targetDate = new Date(`${cleanDate}T00:00:00`);
          if (!isNaN(targetDate.getTime())) {
            const prev = new Date(targetDate);
            prev.setDate(prev.getDate() - 1);
            const next = new Date(targetDate);
            next.setDate(next.getDate() + 1);

            const fmt = (d) => {
              const y = d.getFullYear();
              const m = String(d.getMonth() + 1).padStart(2, "0");
              const day = String(d.getDate()).padStart(2, "0");
              return `${y}-${m}-${day}`;
            };

            setSearchDateFrom(fmt(prev));
            setSearchDateTo(fmt(next));
          } else {
            setSearchDateFrom(cleanDate);
            setSearchDateTo(cleanDate);
          }
        }
      }
    } catch {
      // silently fail
    }
  }, []);

  const handleOrderNoChange = useCallback(
    (e) => {
      const val = e.target.value;
      setOrderNo(val);
      if (lookupTimer.current) clearTimeout(lookupTimer.current);
      lookupTimer.current = setTimeout(() => lookupOrder(val), 600);
    },
    [lookupOrder]
  );

  /* ── Event search ───────────────────────────────────────────── */
  const fetchEvents = useCallback(async (query, page, selectedSite, dateFrom, dateTo) => {
    setLoading(true);
    try {
      let url = `/secondary/search?query=${encodeURIComponent(query)}&page=${page}&site=${selectedSite}`;
      if (dateFrom && dateTo) {
        url += `&dateFrom=${encodeURIComponent(dateFrom)}&dateTo=${encodeURIComponent(dateTo)}`;
      }
      const res = await apiFetch(url);
      if (res.ok) {
        const data = await res.json();
        setEvents(data.events || []);
        setTotalPages(data.totalPages || 0);
        setTotalCount(data.total || 0);
        setTitle(data.title || null);
        setCurrentPage(data.currentPage || page);
      } else {
        setEvents([]);
        setTotalPages(0);
        setTotalCount(0);
      }
    } catch {
      setEvents([]);
      setTotalPages(0);
      setTotalCount(0);
    } finally {
      setLoading(false);
    }
  }, []);

  /** Build from/to ISO strings for date range filter */
  const getDateRange = useCallback(() => {
    if (!searchDateFrom && !searchDateTo) return { dateFrom: null, dateTo: null };
    let dateFrom = null;
    let dateTo = null;
    if (searchDateFrom) dateFrom = `${searchDateFrom}T00:00:00.000Z`;
    if (searchDateTo) dateTo = `${searchDateTo}T23:59:59.999Z`;
    return { dateFrom, dateTo };
  }, [searchDateFrom, searchDateTo]);

  /** Label display for date filter pill */
  const getDateLabel = () => {
    if (!searchDateFrom && !searchDateTo) return "Tarih Seç";
    const fmtShort = (dStr) => {
      const d = new Date(dStr + "T00:00:00");
      const month = d.toLocaleString("tr", { month: "short" });
      return `${d.getDate()} ${month}`;
    };
    if (searchDateFrom && searchDateTo) {
      return `${fmtShort(searchDateFrom)} - ${fmtShort(searchDateTo)}`;
    }
    if (searchDateFrom) {
      return `${fmtShort(searchDateFrom)}'den itibaren`;
    }
    return "Tarih Seç";
  };

  /** Handle date range selection from DateRangePickerPopover */
  const handleDateRangeChange = useCallback(
    (from, to) => {
      const f = from || "";
      const t = to || "";
      setSearchDateFrom(f);
      setSearchDateTo(t);

      let dateFrom = null;
      let dateTo = null;
      if (f) dateFrom = `${f}T00:00:00.000Z`;
      if (t) dateTo = `${t}T23:59:59.999Z`;

      if (activeQuery) {
        fetchEvents(activeQuery, 1, site, dateFrom, dateTo);
      }
    },
    [activeQuery, site, fetchEvents]
  );

  const handleSearch = useCallback(() => {
    const q = searchQuery.trim();
    if (!q) return;
    setHasSearched(true);
    setActiveQuery(q);
    const { dateFrom, dateTo } = getDateRange();
    fetchEvents(q, 1, site, dateFrom, dateTo);
  }, [searchQuery, site, fetchEvents, getDateRange]);

  const handleKeyDown = (e) => {
    if (e.key === "Enter") handleSearch();
  };

  const handlePageChange = useCallback(
    (page) => {
      if (!activeQuery || page < 1 || page > totalPages) return;
      const { dateFrom, dateTo } = getDateRange();
      fetchEvents(activeQuery, page, site, dateFrom, dateTo);
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    [activeQuery, totalPages, site, fetchEvents, getDateRange]
  );

  /* ── Auto-validate sections against manifest ─────────────────── */
  const validateSections = useCallback(async (eventUrl, sectionText, eventId = null, mapUrl = null) => {
    const codes = sectionText
      .split(/,+/)
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean);

    if (!codes.length || (!eventUrl && !eventId)) {
      setSectionWarning(false);
      setInvalidSections([]);
      return;
    }

    try {
      let reqUrl = `/secondary/manifest-sections?site=${encodeURIComponent(site)}&eventUrl=${encodeURIComponent(eventUrl || "")}`;
      if (eventId) reqUrl += `&eventId=${encodeURIComponent(eventId)}`;
      if (mapUrl) reqUrl += `&mapUrl=${encodeURIComponent(mapUrl)}`;

      const res = await apiFetch(reqUrl);
      if (!res.ok) return;

      const data = await res.json();
      const manifestCodes = (data.sections || []).map((s) =>
        s.code.toUpperCase()
      );

      // Cache sections for picker if not already loaded
      if (pickerSections.length === 0) {
        setPickerSections(data.sections || []);
      }

      const bad = codes.filter((c) => !manifestCodes.includes(c));
      setSectionWarning(bad.length > 0);
      setInvalidSections(bad);
    } catch {
      // Silently fail — validation is best-effort
    }
  }, [pickerSections.length]);

  /* ── Event selection (from search results) ───────────────────── */
  const handleSelectEvent = useCallback((event) => {
    if (selectedEventId === event.id) {
      // Deselect
      setSelectedEventUrl(null);
      setSelectedEventId(null);
      setSelectedEventMapUrl(null);
      setSectionWarning(false);
      setInvalidSections([]);
    } else {
      const url = event.eventUrl || null;
      setSelectedEventUrl(url);
      setSelectedEventId(event.id);
      setSelectedEventMapUrl(event.mapUrl || null);

      // Auto-validate sections if section field has content and URL/ID exists
      if (section.trim() && (url || event.id)) {
        validateSections(url, section, event.id, event.mapUrl);
      } else {
        setSectionWarning(false);
        setInvalidSections([]);
      }
    }
    setPickerOpen(false);
  }, [selectedEventId, section, validateSections]);

  const handleClear = useCallback(() => {
    setOrderNo("");
    setSaleSite("");
    setNote("");
    setMinSeats("");
    setSalePrice("");
    setSaleCurrency("EUR");
    setSection("");
    setMaxPrice("");
    setSearchDateFrom("");
    setSearchDateTo("");
    setShowDatePicker(false);
    setSelectedEventUrl(null);
    setSelectedEventId(null);
    setSectionWarning(false);
    setInvalidSections([]);
    setEvents([]);
    setSearchQuery("");
    setActiveQuery("");
    setHasSearched(false);
    setCurrentPage(1);
    setTotalPages(0);
    setTotalCount(0);
    setTitle(null);
    setPickerSections([]);
    setPickerSelectedCodes([]);
    setGeneralSearchSite(null);
  }, []);

  /* ── General Search — event selected from explore panel ────── */
  const handleGeneralSearchEventSelect = useCallback((event) => {
    // Fill search query with event name
    setSearchQuery(event.name || "");
    setActiveQuery(event.name || "");

    // Set event URL for section picker / form
    const url = event.eventUrl || null;
    setSelectedEventUrl(url);
    setSelectedEventId(event.id);

    // Mark as searched so the event appears selected visually
    setHasSearched(true);

    // Populate events list with this single event so it shows in results
    setEvents([{
      id: event.id,
      name: event.name,
      eventUrl: event.eventUrl,
      venue: event.venue || "",
      city: event.city || "",
      time: event.time || "",
      month: event.date ? event.date.split(" ").pop() : "",
      day: event.date ? event.date.split(" ")[0] : "",
      dayOfWeek: event.dayOfWeek || "",
      countryFlag: "",
      country: "",
      countdown: null,
      ticketMessage: null,
    }]);

    // Close the general search panel
    setGeneralSearchSite(null);

    // Auto-validate sections if section field has content
    if (section.trim() && url) {
      validateSections(url, section);
    }
  }, [section, validateSections]);

  /* ── General Search — StubHub performer search (multi-event) ──── */
  const handleGeneralSearchPerformer = useCallback(
    (performerName, searchDateFrom, searchDateTo) => {
      // Close general search panel
      setGeneralSearchSite(null);

      // Set search query to performer name
      setSearchQuery(performerName);
      setActiveQuery(performerName);
      setHasSearched(true);

      // Change site to stubhub and trigger search
      setSite("stubhub");

      // If date filter was applied in general search, apply it to main search
      let dateFrom = null;
      let dateTo = null;
      if (searchDateFrom && searchDateTo) {
        // Convert YYYY-MM-DD to ISO date range for StubHub search
        dateFrom = searchDateFrom + "T00:00:00";
        dateTo = searchDateTo + "T23:59:59";
      }

      fetchEvents(performerName, 1, "stubhub", dateFrom, dateTo);
    },
    [fetchEvents]
  );

  /* ── Submit — create secondary query ──────────────────────────── */
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = useCallback(async () => {
    if (!selectedEventUrl || submitting) return;

    setSubmitting(true);
    try {
      const selectedEvent = events.find((e) => e.id === selectedEventId);
      const evName = selectedEvent?.name || "";
      const evDate = selectedEvent?.eventDate || selectedEvent?.formattedDate || searchDateFrom || "";

      const res = await apiFetch("/secondary/queries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventUrl: selectedEventUrl,
          eventName: evName,
          eventDate: evDate,
          eventCountry: selectedEvent?.countryCode || "",
          orderNo: orderNo.trim(),
          section: section.trim() || "",
          minSeats: minSeats || "1",
          maxPrice: maxPrice || "",
          salePrice: salePrice || "",
          saleCurrency: saleCurrency || "EUR",
          saleSite: saleSite || "",
          description: note.trim() || "",
        }),
      });

      if (res.ok) {
        setTitle(null);
        setPickerSections([]);
        setPickerSelectedCodes([]);
        onQueryCreated?.();
      } else {
        const err = await res.json().catch(() => ({ error: "Unknown" }));
        console.error("[secondary] Create error:", err.error);
      }
    } catch (err) {
      console.error("[secondary] Submit error:", err.message);
    } finally {
      setSubmitting(false);
    }
  }, [
    selectedEventUrl, selectedEventId, events, searchDateFrom,
    orderNo, section, minSeats, maxPrice, salePrice, saleCurrency, saleSite, note,
    onQueryCreated,
  ]);

  /* ── Bölümler button click ──────────────────────────────────── */
  const handleHelperClick = useCallback(async () => {
    if (!selectedEventUrl) return;

    const currentCodes = section
      .split(/,+/)
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean);
    setPickerSelectedCodes(currentCodes);

    setPickerOpen(true);
    setPickerLoading(true);
    setPickerError(null);
    setPickerSections([]);

    try {
      let reqUrl = `/secondary/manifest-sections?site=${encodeURIComponent(site)}&eventUrl=${encodeURIComponent(selectedEventUrl || "")}`;
      if (selectedEventId) reqUrl += `&eventId=${encodeURIComponent(selectedEventId)}`;
      if (selectedEventMapUrl) reqUrl += `&mapUrl=${encodeURIComponent(selectedEventMapUrl)}`;

      const res = await apiFetch(reqUrl);

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setPickerError(data.error || `Hata: ${res.status}`);
        return;
      }

      const data = await res.json();
      setPickerSections(data.sections || []);
    } catch {
      setPickerError("Bağlantı hatası");
    } finally {
      setPickerLoading(false);
    }
  }, [selectedEventUrl, section]);

  /* ── Section picker select/close ────────────────────────────── */
  const handleSectionSelect = useCallback((code) => {
    const upperCode = code.toUpperCase();

    // If there's a warning (invalid sections), clear everything and start fresh
    if (sectionWarning) {
      setSection(upperCode);
      setPickerSelectedCodes([upperCode]);
      setSectionWarning(false);
      setInvalidSections([]);
      return;
    }

    const currentCodes = section
      .split(/,+/)
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean);

    let newCodes;

    if (currentCodes.includes(upperCode)) {
      newCodes = currentCodes.filter((c) => c !== upperCode);
      setPickerSelectedCodes((prev) => prev.filter((c) => c !== upperCode));
    } else {
      newCodes = [...currentCodes, upperCode];
      setPickerSelectedCodes((prev) => [...prev, upperCode]);
    }

    setSection(newCodes.join(", "));
  }, [section, sectionWarning]);

  const handlePickerClose = useCallback(() => {
    setPickerOpen(false);
  }, []);

  return (
    <main className={styles.pageContainer}>
      {/* ══════════ Header Section (form) ══════════ */}
      <div className={styles.headerSection}>
        <div className={styles.formGrid}>
          {/* Row 1: Satış Sitesi (1) + Açıklama/Not (3) */}
          <div className="col-span-1">
            <select
              name="saleSite"
              value={saleSite}
              onChange={(e) => setSaleSite(e.target.value)}
              className={`${styles.saleSiteSelect} ${!saleSite ? styles.placeholderActive : ""}`}
            >
              <option value="">Satış Sitesi</option>
              {SALE_SITES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div className="col-span-3">
            <Input
              type="text"
              name="sec-note"
              placeholder="Açıklama / Not"
              required={false}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          {/* Row 2: Order No (1) + Section No (2) + Bölümler (1) */}
          <div className="col-span-1">
            <Input
              type="text"
              name="sec-order-no"
              placeholder="Order No."
              required={false}
              value={orderNo}
              onChange={handleOrderNoChange}
            />
          </div>
          <div className={`col-span-2 ${sectionWarning ? styles.sectionWarnWrapper : ""}`}>
            <Input
              ref={sectionInputRef}
              type="text"
              name="sec-section"
              placeholder="Section No."
              required={false}
              value={section}
              onChange={(e) => {
                setSection(e.target.value);
                // Clear warning when user edits manually
                if (sectionWarning) {
                  setSectionWarning(false);
                  setInvalidSections([]);
                }
              }}
            />
            {sectionWarning && (
              <div className={styles.sectionWarnBadge} title={`Geçersiz: ${invalidSections.join(", ")}`}>
                ⚠
              </div>
            )}
          </div>
          <div className="col-span-1" style={{ position: "relative" }}>
            <button
              type="button"
              disabled={!selectedEventUrl || pickerLoading}
              onClick={handleHelperClick}
              className={`${styles.helperButton} ${selectedEventUrl ? styles.hasUrl : ""}`}
            >
              {pickerLoading ? (
                "Yükleniyor..."
              ) : (
                <>
                  <span className={styles.helperIcon}>☰</span>
                  <span>Bölümler</span>
                </>
              )}
            </button>

            {pickerOpen && (
              <SectionPicker
                sections={pickerSections}
                selectedCodes={pickerSelectedCodes}
                loading={pickerLoading}
                error={pickerError}
                onSelect={handleSectionSelect}
                onClose={handlePickerClose}
              />
            )}
          </div>

          {/* Row 3: Min Koltuk (1) + Satış Fiyatı (1) + Max Fiyat (2) */}
          <div className="col-span-1">
            <Input
              type="number"
              name="sec-min-seats"
              placeholder="Min. Koltuk"
              required={false}
              value={minSeats}
              onChange={(e) => setMinSeats(e.target.value)}
            />
          </div>
          <div className="col-span-1">
            <div style={{ display: "flex", gap: "6px", alignItems: "stretch" }}>
              <div style={{ flex: 1 }}>
                <Input
                  type="number"
                  name="sec-sale-price"
                  placeholder="Satış Fiyatı"
                  required={false}
                  value={salePrice}
                  onChange={(e) => setSalePrice(e.target.value)}
                />
              </div>
              <select
                value={saleCurrency}
                onChange={(e) => setSaleCurrency(e.target.value)}
                className={styles.currencySelect}
              >
                <option value="EUR">EUR</option>
                <option value="GBP">GBP</option>
                <option value="USD">USD</option>
                <option value="CHF">CHF</option>
                <option value="TRY">TRY</option>
              </select>
            </div>
          </div>
          <div className="col-span-2">
            <Input
              type="number"
              name="sec-max-price"
              placeholder="Max. Fiyat"
              required={false}
              value={maxPrice}
              onChange={(e) => setMaxPrice(e.target.value)}
            />
          </div>

          {/* Row 4: Viagogo (1) + Event search (2) + İSTEK BAŞLAT (1) */}
          <div className="col-span-1">
            <select
              value={site}
              onChange={(e) => setSite(e.target.value)}
              className={`${styles.saleSiteSelect} ${!site ? styles.placeholderActive : ""}`}
            >
              {SITES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <div className="col-span-2">
            <Input
              type="text"
              name="sec-search"
              placeholder="Event name veya arama..."
              required={false}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={handleKeyDown}
            />
          </div>
          <div className="col-span-1 flex gap-2">
            <Button disabled={!selectedEventUrl || submitting} onClick={handleSubmit}>
              {submitting ? "Gönderiliyor..." : "İstek Başlat"}
            </Button>
            <button
              type="button"
              className={styles.clearBtn}
              onClick={handleClear}
              title="Tüm form alanlarını ve aramayı temizle"
            >
              Temizle
            </button>
          </div>
        </div>
      </div>

      {/* ══════════ Filter Bar ══════════ */}
      <div className={styles.filterBar}>
        <div className={styles.filterLabel}>Filtreler:</div>
        <div style={{ position: "relative", display: "inline-block" }}>
          <button
            type="button"
            className={`${styles.filterPill} ${(searchDateFrom || searchDateTo) ? styles.filterPillActive : ""}`}
            onClick={() => setShowDatePicker((prev) => !prev)}
            title="Tarih filtresini seç / değiştir"
          >
            <span>📅 {getDateLabel()}</span>
            {(searchDateFrom || searchDateTo) && (
              <span
                style={{
                  marginLeft: "8px",
                  padding: "1px 6px",
                  borderRadius: "50%",
                  fontSize: "11px",
                  fontWeight: "800",
                  background: "rgba(255, 255, 255, 0.25)",
                  color: "#ffffff",
                  lineHeight: 1,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center"
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setSearchDateFrom("");
                  setSearchDateTo("");
                  setShowDatePicker(false);
                  if (activeQuery) {
                    fetchEvents(activeQuery, 1, site, null, null);
                  }
                }}
                title="Tarih filtresini kaldır"
              >
                ✕
              </span>
            )}
          </button>

          {showDatePicker && (
            <DateRangePickerPopover
              fromDate={searchDateFrom}
              toDate={searchDateTo}
              onChange={handleDateRangeChange}
              onClose={() => setShowDatePicker(false)}
            />
          )}
        </div>
      </div>

      {/* ══════════ Empty state — no search performed yet ══════════ */}
      {!loading && !hasSearched && events.length === 0 && !generalSearchSite && (
        <div className={styles.emptyStateContainer}>
          <p className={styles.emptyStateText}>
            Etkinlik ismi girip Enter ile arayın ya da genel arama için site seçiniz.
          </p>
          <div className={styles.generalSearchSites}>
            {[
              { key: "viagogo",  label: "Viagogo",  logo: ViagogoLogo  },
              { key: "stubhub",  label: "StubHub",  logo: StubHubLogo  },
              { key: "gigsberg", label: "Gigsberg", logo: GigsbergLogo },
              { key: "vivid",    label: "Vivid",    logo: VividLogo    },
              { key: "ticombo",  label: "Ticombo",  logo: TicomboLogo  },
              { key: "tixstock", label: "TixStock", logo: TixStockLogo },
            ].map((s) => (
              <button
                key={s.key}
                type="button"
                className={styles.generalSearchSiteBtn}
                onClick={() => setGeneralSearchSite(s.key)}
                title={`${s.label} üzerinden genel arama yap`}
              >
                <img src={s.logo} alt={s.label} className={styles.generalSearchSiteLogo} />
                <span>{s.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ══════════ General Search Panel ══════════ */}
      {generalSearchSite && !hasSearched && (
        <GeneralSearchPanel
          site={generalSearchSite}
          onSelectEvent={handleGeneralSearchEventSelect}
          onSearchPerformer={handleGeneralSearchPerformer}
          onClose={() => setGeneralSearchSite(null)}
        />
      )}

      {/* ══════════ Main Section (results) ══════════ */}
      {(loading || hasSearched || events.length > 0) && (
      <div className={styles.mainSection} style={{ position: "relative" }}>
        {/* Close button */}
        <button
          type="button"
          className={styles.closeResultsBtn}
          onClick={() => {
            setEvents([]);
            setHasSearched(false);
          }}
          title="Aramayı kapat"
        >
          ✕
        </button>

        {/* Loading */}
        {loading && (
          <div className={styles.statusMessage}>
            <span className={styles.loadingDot}>Searching</span>
            <span className={styles.loadingDot}>&nbsp;.</span>
            <span className={styles.loadingDot}>.</span>
            <span className={styles.loadingDot}>.</span>
          </div>
        )}

        {/* No results */}
        {!loading && hasSearched && events.length === 0 && (
          <div className={styles.statusMessage}>No events found.</div>
        )}

        {/* Results */}
        {!loading && events.length > 0 && (
          <>
            {totalCount > 0 && (
              <div className={styles.resultsHeader}>
                {title && (
                  <span className={styles.resultsTitle}>{title}</span>
                )}
                <span className={styles.resultsCount}>
                  {totalCount} events in all locations
                </span>
              </div>
            )}

            <div className={styles.resultsContainer}>
              {events.map((event) => {
                const isSelected = selectedEventId === event.id;
                return (
                <div
                  key={event.id}
                  className={`${styles.eventCard} ${isSelected ? styles.selectedEventCard : ""}`}
                >
                  <div className={styles.dateBadge}>
                    <div className={styles.dateBadgeTop}>
                      <span className={styles.dateBadgeMonth}>
                        {event.month}
                      </span>
                      <span className={styles.dateBadgeDay}>{event.day}</span>
                    </div>
                    <div className={styles.dateBadgeBottom}>
                      {event.dayOfWeek}
                    </div>
                  </div>

                  <div className={styles.eventInfo}>
                    <span className={styles.eventTitle}>{event.name}</span>
                    <span className={styles.eventMeta}>
                      {event.time} · {event.countryFlag} {event.city},{" "}
                      {event.country} · {event.venue}
                    </span>
                    {event.countdown && (
                      <span className={styles.eventCountdown}>
                        {event.countdown}
                      </span>
                    )}
                  </div>

                  {event.ticketMessage && (
                    <div className={styles.warningBadge}>
                      {event.ticketMessage}
                    </div>
                  )}

                  <div className={styles.eventActions}>
                    {event.eventUrl && (
                      <a
                        href={event.eventUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.seeTicketsBtn}
                      >
                        See Tickets
                      </a>
                    )}
                    <button
                      type="button"
                      className={`${styles.selectEventBtn} ${isSelected ? styles.selectedBtn : ""}`}
                      onClick={() => handleSelectEvent(event)}
                    >
                      {isSelected ? "✓ Seçildi" : "Seç"}
                    </button>
                  </div>
                </div>
                );
              })}
            </div>

            {totalPages > 1 && (
              <Pagination
                currentPage={currentPage}
                totalPages={totalPages}
                onPageChange={handlePageChange}
              />
            )}
          </>
        )}
      </div>
      )}
    </main>
  );
}

/* ===== Pagination Component ===== */
function Pagination({ currentPage, totalPages, onPageChange }) {
  const pages = buildPageNumbers(currentPage, totalPages);

  return (
    <nav className={styles.pagination} aria-label="Pagination">
      <button
        type="button"
        className={styles.pageBtn}
        disabled={currentPage === 1}
        onClick={() => onPageChange(currentPage - 1)}
      >
        ‹
      </button>

      {pages.map((p, i) =>
        p === "..." ? (
          <span key={`ellipsis-${i}`} className={styles.pageEllipsis}>
            …
          </span>
        ) : (
          <button
            key={p}
            type="button"
            className={`${styles.pageBtn} ${
              p === currentPage ? styles.pageBtnActive : ""
            }`}
            onClick={() => onPageChange(p)}
          >
            {p}
          </button>
        )
      )}

      <button
        type="button"
        className={styles.pageBtn}
        disabled={currentPage === totalPages}
        onClick={() => onPageChange(currentPage + 1)}
      >
        ›
      </button>
    </nav>
  );
}

function buildPageNumbers(current, total) {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }

  const pages = new Set([
    1,
    2,
    current - 1,
    current,
    current + 1,
    total - 1,
    total,
  ]);
  const sorted = [...pages]
    .filter((p) => p >= 1 && p <= total)
    .sort((a, b) => a - b);

  const result = [];
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0 && sorted[i] - sorted[i - 1] > 1) {
      result.push("...");
    }
    result.push(sorted[i]);
  }
  return result;
}
