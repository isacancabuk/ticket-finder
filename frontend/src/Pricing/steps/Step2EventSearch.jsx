import { useState, useCallback, useRef } from "react";
import { apiFetch } from "../../api";
import Input from "../../Shared/Input";
import DateRangePickerPopover from "../../Secondary/DateRangePickerPopover";
import AnchoredPopover from "../components/AnchoredPopover";
import SingleDatePopover from "../components/SingleDatePopover";
import { SEARCH_PROVIDER } from "../useWizardState";
import { buildMasterEvent } from "../utils/eventNaming";
import ViagogoLogo from "../../assets/ViaGogo.png";
import StubHubLogo from "../../assets/StubHub.png";
import secStyles from "../../Secondary/SecondaryHeader.module.css";
import styles from "./Steps.module.css";

const PROVIDER_META = {
  viagogo: { logo: ViagogoLogo, label: "Viagogo", placeholder: "Sanatçı / etkinlik adı (örn. Muse)" },
  stubhub: { logo: StubHubLogo, label: "StubHub", placeholder: "Takım adı (örn. Bayern)" },
};

function formatShortTR(dateStr) {
  const d = new Date(dateStr + "T00:00:00");
  return `${d.getDate()} ${d.toLocaleString("tr", { month: "short" })}`;
}

const CalendarIcon = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
    <line x1="16" y1="2" x2="16" y2="6" />
    <line x1="8" y1="2" x2="8" y2="6" />
    <line x1="3" y1="10" x2="21" y2="10" />
  </svg>
);

export default function Step2EventSearch({ state, dispatch }) {
  const { eventType, search, event } = state;
  const provider = SEARCH_PROVIDER[eventType];
  const meta = PROVIDER_META[provider];
  const isFootball = eventType === "FOOTBALL";

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  // Popover, modal gövdesinin overflow'una takılmasın diye butonun ekran konumuna sabitlenir
  const [datePickerRect, setDatePickerRect] = useState(null);
  const requestSeq = useRef(0);

  const toggleDatePicker = (e) =>
    setDatePickerRect(datePickerRect ? null : e.currentTarget.getBoundingClientRect());

  const updateSearch = useCallback((patch) => dispatch({ type: "UPDATE_SEARCH", patch }), [dispatch]);

  /* ── Arama (Secondary sayfasıyla aynı /secondary/search sözleşmesi) ── */
  const runSearch = useCallback(
    async ({ query, page = 1, dateFrom, dateTo }) => {
      const q = (query || "").trim();
      if (!q) return;

      const seq = ++requestSeq.current;
      setLoading(true);
      setError(null);
      if (event) dispatch({ type: "CLEAR_EVENT" });

      let url = `/secondary/search?query=${encodeURIComponent(q)}&page=${page}&site=${provider}`;
      if (dateFrom && dateTo) {
        url += `&dateFrom=${encodeURIComponent(`${dateFrom}T00:00:00.000Z`)}&dateTo=${encodeURIComponent(`${dateTo}T23:59:59.999Z`)}`;
      }

      try {
        const res = await apiFetch(url);
        if (seq !== requestSeq.current) return; // daha yeni bir arama başladı
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        updateSearch({
          results: data.events || [],
          // StubHub IE başlığı bulunan performer'dır; Viagogo ise ilk etkinliğin adını döner
          title: provider === "stubhub" && data.title ? data.title : `“${q}” için sonuçlar`,
          total: data.total || 0,
          page: data.currentPage || page,
          totalPages: data.totalPages || 0,
          hasSearched: true,
        });
      } catch {
        if (seq !== requestSeq.current) return;
        setError("Arama sırasında bir hata oluştu. Lütfen tekrar deneyin.");
        updateSearch({ results: [], total: 0, totalPages: 0, hasSearched: true });
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [provider, event, dispatch, updateSearch]
  );

  const handleSearch = () =>
    runSearch({ query: search.query, dateFrom: search.dateFrom, dateTo: search.dateTo });

  const handleDateRangeChange = (from, to) => {
    const dateFrom = from || "";
    const dateTo = to || "";
    updateSearch({ dateFrom, dateTo });
    // Yalnızca "from" seçildiğinde (aralık yarım) yeniden arama yapma
    const rangeSettled = Boolean(dateFrom) === Boolean(dateTo);
    if (search.hasSearched && rangeSettled) runSearch({ query: search.query, dateFrom, dateTo });
  };

  const clearDates = (e) => {
    e.stopPropagation();
    setDatePickerRect(null);
    updateSearch({ dateFrom: "", dateTo: "" });
    if (search.hasSearched) runSearch({ query: search.query });
  };

  const handlePageChange = (page) => {
    if (page < 1 || page > search.totalPages) return;
    runSearch({ query: search.query, page, dateFrom: search.dateFrom, dateTo: search.dateTo });
  };

  const handleSelect = (ev) => dispatch({ type: "SELECT_EVENT", event: buildMasterEvent(eventType, ev) });

  const dateLabel =
    search.dateFrom && search.dateTo
      ? `${formatShortTR(search.dateFrom)} - ${formatShortTR(search.dateTo)}`
      : search.dateFrom
        ? `${formatShortTR(search.dateFrom)}'den itibaren`
        : "Tarih Seç";
  const hasDate = Boolean(search.dateFrom || search.dateTo);

  return (
    <div className={styles.stepRoot}>
      {/* ── Arama çubuğu ── */}
      <div className={styles.searchBar}>
        <span className={styles.sourceBox} title="Arama kaynağı">
          <img src={meta.logo} alt="" className={styles.sourceBoxLogo} />
          {meta.label}
        </span>

        <div className={`${styles.searchInput} ${styles.accentInput}`}>
          <Input
            type="text"
            name="wizard-event-search"
            placeholder={meta.placeholder}
            required={false}
            value={search.query}
            onChange={(e) => updateSearch({ query: e.target.value })}
            onKeyDown={(e) => e.key === "Enter" && handleSearch()}
            autoFocus={!event}
          />
        </div>

        <button
          type="button"
          className={`${styles.dateBtn} ${hasDate ? styles.dateBtnActive : ""}`}
          onClick={toggleDatePicker}
          title="Tarih aralığı filtresi (opsiyonel)"
        >
          <CalendarIcon />
          <span>{dateLabel}</span>
          {hasDate && (
            <span className={styles.dateBtnClear} onClick={clearDates} title="Tarih filtresini kaldır">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </span>
          )}
        </button>

        <AnchoredPopover rect={datePickerRect}>
          <DateRangePickerPopover
            fromDate={search.dateFrom}
            toDate={search.dateTo}
            onChange={handleDateRangeChange}
            onClose={() => setDatePickerRect(null)}
          />
        </AnchoredPopover>

        <button
          type="button"
          className={styles.searchBtn}
          onClick={handleSearch}
          disabled={!search.query.trim() || loading}
        >
          {loading ? "Aranıyor..." : "Ara"}
        </button>
      </div>

      {/* ── Onay kartı veya sonuç listesi ── */}
      {event ? (
        <ConfirmCard
          event={event}
          isFootball={isFootball}
          sourceLabel={meta.label}
          sourceLogo={meta.logo}
          onChange={(patch) => dispatch({ type: "UPDATE_EVENT", patch })}
          onClear={() => dispatch({ type: "CLEAR_EVENT" })}
        />
      ) : (
        <Results
          search={search}
          loading={loading}
          error={error}
          onSelect={handleSelect}
          onPageChange={handlePageChange}
        />
      )}
    </div>
  );
}

/* ======================================================================
 * Sonuç listesi — SecondaryHeader resultsContainer ile birebir aynı görünüm
 * ====================================================================== */
function Results({ search, loading, error, onSelect, onPageChange }) {
  if (loading) {
    return (
      <div className={secStyles.statusMessage}>
        <span className={secStyles.loadingDot}>Aranıyor</span>
        <span className={secStyles.loadingDot}>&nbsp;.</span>
        <span className={secStyles.loadingDot}>.</span>
        <span className={secStyles.loadingDot}>.</span>
      </div>
    );
  }

  if (error) return <div className={`${secStyles.statusMessage} ${styles.errorText}`}>{error}</div>;

  if (!search.hasSearched) {
    return (
      <div className={styles.hint}>
        Etkinliği aratın. Tarih seçmezseniz sonuçlar en yakın tarihten itibaren sıralanır.
      </div>
    );
  }

  if (search.results.length === 0) {
    return <div className={secStyles.statusMessage}>Etkinlik bulunamadı.</div>;
  }

  return (
    <>
      <div className={styles.resultsHeader}>
        <span className={styles.resultsTitle}>{search.title || "Arama Sonuçları"}</span>
        {search.total > 0 && <span className={styles.resultsCount}>({search.total} etkinlik bulundu)</span>}
      </div>

      <div className={secStyles.resultsContainer}>
        {search.results.map((ev) => (
          <div key={ev.id} className={secStyles.eventCard}>
            <div className={secStyles.dateBadge}>
              <div className={secStyles.dateBadgeTop}>
                <span className={secStyles.dateBadgeMonth}>{ev.month}</span>
                <span className={secStyles.dateBadgeDay}>{ev.day}</span>
              </div>
              <div className={`${secStyles.dateBadgeBottom} ${styles.dayBadge}`}>{ev.dayOfWeek}</div>
            </div>

            <div className={secStyles.eventInfo}>
              <span className={secStyles.eventTitle}>{ev.name}</span>
              <span className={secStyles.eventMeta}>
                {ev.time} · {ev.countryFlag} {ev.city}, {ev.country} · {ev.venue}
              </span>
              {ev.countdown && <span className={secStyles.eventCountdown}>{ev.countdown}</span>}
            </div>

            {ev.ticketMessage && <div className={secStyles.warningBadge}>{ev.ticketMessage}</div>}

            <div className={secStyles.eventActions}>
              {ev.eventUrl && (
                <a href={ev.eventUrl} target="_blank" rel="noopener noreferrer" className={secStyles.seeTicketsBtn}>
                  See Tickets
                </a>
              )}
              <button type="button" className={secStyles.selectEventBtn} onClick={() => onSelect(ev)}>
                Seç
              </button>
            </div>
          </div>
        ))}
      </div>

      {search.totalPages > 1 && (
        <nav className={secStyles.pagination} aria-label="Sayfalama">
          <button type="button" className={secStyles.pageBtn} disabled={search.page <= 1} onClick={() => onPageChange(search.page - 1)}>
            ‹
          </button>
          <span className={styles.pageInfo}>
            {search.page} / {search.totalPages}
          </span>
          <button
            type="button"
            className={secStyles.pageBtn}
            disabled={search.page >= search.totalPages}
            onClick={() => onPageChange(search.page + 1)}
          >
            ›
          </button>
        </nav>
      )}
    </>
  );
}

/* ======================================================================
 * Önizleme / Düzenleme / Onay kartı (§2.2 "Önizleme, Düzenleme ve Onay")
 * ====================================================================== */
function ConfirmCard({ event, isFootball, sourceLabel, sourceLogo, onChange, onClear }) {
  const [datePickerRect, setDatePickerRect] = useState(null);

  const sourceUrl = isFootball ? event.stubhubEventUrl : event.viagogoEventUrl;
  const sourceId = isFootball ? event.stubhubEventId : event.viagogoEventId;
  const { display } = event;

  const facts = [
    ["Etkinlik Adı", event.eventName],
    ["Şehir", event.eventLocation],
    ["Ülke", [display.countryFlag, event.eventCountry].filter(Boolean).join(" ")],
    ["Mekan", display.venue],
    ["Saat", display.time],
    ...(isFootball
      ? [
          ["Lig / Turnuva", event.eventFootballLeague],
          ["Sezon", event.eventFootballSeason],
        ]
      : []),
    ["Event ID", sourceId],
  ];

  return (
    <div className={styles.confirmCard}>
      <div className={styles.confirmHeader}>
        <div className={styles.confirmHeading}>
          <span className={styles.confirmKicker}>Seçilen Etkinlik</span>
          <span className={styles.confirmHint}>
            Adı ve tarihi kontrol edin, gerekirse düzenleyin. Ardından <b>Onayla ve Devam Et</b>.
          </span>
        </div>
        <div className={styles.confirmActions}>
          {sourceUrl && (
            <a href={sourceUrl} target="_blank" rel="noopener noreferrer" className={styles.linkBtn} title={sourceUrl}>
              <img src={sourceLogo} alt="" className={styles.linkBtnLogo} />
              {sourceLabel}&apos;da Aç
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M7 17 17 7" />
                <path d="M8 7h9v9" />
              </svg>
            </a>
          )}
          <button type="button" className={styles.clearBtn} onClick={onClear}>
            Temizle / Değiştir
          </button>
        </div>
      </div>

      <div className={styles.confirmFields}>
        <div className={styles.accentInput}>
          <Input
            type="text"
            name="wizard-event-fullname"
            placeholder="Etkinlik Tam Adı"
            value={event.eventFullName}
            onChange={(e) => onChange({ eventFullName: e.target.value })}
          />
        </div>
        <div className={styles.dateField}>
          <button
            type="button"
            id="wizard-event-date"
            className={`${styles.dateFieldBtn} ${datePickerRect ? styles.dateFieldBtnOpen : ""}`}
            onClick={(e) => setDatePickerRect(datePickerRect ? null : e.currentTarget.getBoundingClientRect())}
          >
            <span>{event.eventDate ? event.eventDate.split("-").reverse().join(".") : "Tarih seçin"}</span>
            <CalendarIcon size={18} />
          </button>
          <label htmlFor="wizard-event-date" className={styles.dateFieldLabel}>
            Etkinlik Tarihi
          </label>
          <AnchoredPopover rect={datePickerRect} estimatedHeight={400}>
            <SingleDatePopover
              title="Etkinlik Tarihi"
              value={event.eventDate}
              onChange={(eventDate) => onChange({ eventDate })}
              onClose={() => setDatePickerRect(null)}
            />
          </AnchoredPopover>
        </div>
      </div>

      <dl className={styles.factGrid}>
        {facts.map(([label, val]) => (
          <div key={label} className={styles.fact}>
            <dt>{label}</dt>
            <dd>{val || "—"}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
