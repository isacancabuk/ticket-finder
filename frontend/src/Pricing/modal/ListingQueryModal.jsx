import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import "/node_modules/flag-icons/css/flag-icons.min.css";
import { apiFetch } from "../../api";
import { PLATFORM_META } from "../utils/platformMatching";
import { STATUS, SITE_COLUMNS, FLAG_CODE_MAP, CONDITION_GLYPH, formatDate, displayStatus, sourceSiteFor } from "../card/listingMeta";
import styles from "./ListingQueryModal.module.css";

/* ======================================================================
 * İlan kartı query modal'ı (docs/listing-pricing/query-modal.md)
 *
 * Üst şerit: durum, etkinlik, aksiyonlar. Sol panel: site durumları, ilan bilgisi, "Kontrol geçmişi".
 * Sağ taraf: grafikler (fiyat ve bilet sayısı ayrı bölümler) ya da kontrol geçmişi.
 * Tarihi geçmiş ilanda yalnızca grafikler. Durdur / devam ettir / sil yalnızca admin.
 * Veri: GET /pricing-listings/:id (30 sn'de bir), GET /pricing-listings/:id/checks
 * ====================================================================== */

// Grafikler (ECharts) yalnızca modal açılınca yüklenir; ana paket büyümez
const ListingCharts = lazy(() => import("./charts/ListingCharts"));

const REFRESH_MS = 30 * 1000;
const MOBILE_QUERY = "(max-width: 768px)";

const timeFmt = new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const formatTime = (iso) => (iso ? timeFmt.format(new Date(iso)) : "–");

/** 95 dk → "1 sa 35 dk"; 3 gün → "3 gün 2 sa" */
function formatDuration(ms) {
  if (ms == null) return "–";
  const min = Math.round(Math.abs(ms) / 60000);
  if (min < 60) return `${min} dk`;
  const h = Math.floor(min / 60);
  if (h < 48) return min % 60 ? `${h} sa ${min % 60} dk` : `${h} sa`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} gün ${h % 24} sa` : `${d} gün`;
}

/** Şimdiye göre: "2 sa önce" / "40 dk sonra" */
function relative(iso) {
  if (!iso) return "";
  const diff = new Date(iso) - Date.now();
  if (Math.abs(diff) < 60000) return "şimdi";
  return diff < 0 ? `${formatDuration(diff)} önce` : `${formatDuration(diff)} sonra`;
}

function useIsMobile() {
  const [mobile, setMobile] = useState(() => typeof window !== "undefined" && window.matchMedia(MOBILE_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(MOBILE_QUERY);
    const onChange = (e) => setMobile(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return mobile;
}

/** Bir sitenin modal'daki durumu */
function siteInfo(listing, site) {
  const url = listing[site.urlField] || null;
  const state = listing.sitesState?.[site.key] || null;
  if (!url) return { url, tone: "none", text: "Link yok" };
  if (!state) return { url, tone: "none", text: site.key === "ticketmaster" ? "Desteklenmiyor" : "İş satırı yok" };
  if (state.lastError) return { url, state, tone: "error", text: `Hata · ${state.consecutiveErrors}. deneme` };
  if (!state.lastCheckedAt) return { url, state, tone: "waiting", text: "İlk kontrol bekleniyor" };
  return { url, state, tone: "ok", text: "Çalışıyor" };
}

export default function ListingQueryModal({ listingId, initialListing, canModify, isAdmin, onClose, onEditPrices, onChanged }) {
  const isMobile = useIsMobile();
  const [listing, setListing] = useState(initialListing || null);
  const [loadError, setLoadError] = useState(null);
  const [view, setView] = useState("charts"); // charts | checks
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [message, setMessage] = useState(null);

  const fetchDetail = useCallback(async () => {
    try {
      const res = await apiFetch(`/pricing-listings/${encodeURIComponent(listingId)}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setListing(body);
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
    }
  }, [listingId]);

  useEffect(() => {
    fetchDetail();
    const timer = setInterval(fetchDetail, REFRESH_MS);
    return () => clearInterval(timer);
  }, [fetchDetail]);

  // Esc kapatır; açıkken sayfa kaymaz
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  const runAction = useCallback(
    async (path, options, successMessage, { close = false } = {}) => {
      setBusy(true);
      setMessage(null);
      try {
        const res = await apiFetch(`/pricing-listings/${encodeURIComponent(listingId)}${path}`, options);
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
        onChanged?.(successMessage);
        if (close) return onClose();
        setMessage({ text: successMessage });
        await fetchDetail();
      } catch (err) {
        setMessage({ text: `İşlem başarısız: ${err.message}`, error: true });
      } finally {
        setBusy(false);
        setConfirmDelete(false);
      }
    },
    [listingId, onChanged, onClose, fetchDetail]
  );

  if (!listing) {
    return createPortal(
      <div className={styles.overlay} onClick={onClose}>
        <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
          <p className={styles.placeholder}>{loadError ? `İlan yüklenemedi: ${loadError}` : "Yükleniyor…"}</p>
        </div>
      </div>,
      document.body
    );
  }

  const status = displayStatus(listing);
  const expired = status === "EXPIRED";
  const stopped = status === "STOPPED";
  const showSidebar = !expired;
  const showChecks = !expired && view === "checks";

  const actions = (
    <div className={styles.actions}>
      {canModify && !expired && !stopped && (
        <button type="button" className={`${styles.btn} ${styles.btnCheck}`} disabled={busy} onClick={() => runAction("/check-now", { method: "POST" }, "Kontrol sıraya alındı")}>
          <Icon name="refresh" />
          Şimdi kontrol et
        </button>
      )}
      {canModify && !expired && (
        <button type="button" className={`${styles.btn} ${styles.btnEdit}`} onClick={() => onEditPrices(listingId)}>
          <Icon name="edit" />
          İlan fiyatı / referans aralığı düzenle
        </button>
      )}
      {isAdmin && !expired && (
        <button
          type="button"
          className={`${styles.btn} ${stopped ? styles.btnResume : styles.btnStop}`}
          disabled={busy}
          onClick={() =>
            stopped
              ? runAction("/resume", { method: "PATCH" }, "İlan devam ettirildi")
              : runAction("/stop", { method: "PATCH" }, "İlan durduruldu")
          }
        >
          <Icon name={stopped ? "play" : "pause"} />
          {stopped ? "Devam ettir" : "Durdur"}
        </button>
      )}
      {isAdmin &&
        (confirmDelete ? (
          <span className={styles.confirm}>
            Kalıcı olarak silinsin mi?
            <button type="button" className={`${styles.btn} ${styles.btnDanger}`} disabled={busy} onClick={() => runAction("", { method: "DELETE" }, "İlan silindi", { close: true })}>
              <Icon name="trash" />
              Evet, sil
            </button>
            <button type="button" className={styles.btn} onClick={() => setConfirmDelete(false)}>
              Vazgeç
            </button>
          </span>
        ) : (
          <button type="button" className={`${styles.btn} ${styles.btnDelete}`} onClick={() => setConfirmDelete(true)}>
            <Icon name="trash" />
            Sil
          </button>
        ))}
    </div>
  );

  return createPortal(
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} data-tone={STATUS[status].tone} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={listing.eventFullName}>
        <Header listing={listing} status={status} onClose={onClose} actions={actions} />
        {message && <div className={`${styles.message} ${message.error ? styles.messageError : ""}`}>{message.text}</div>}

        <div className={`${styles.body} ${showSidebar ? "" : styles.bodyFull}`}>
          {showSidebar && (
            <Sidebar listing={listing} isMobile={isMobile} view={view} onToggleView={() => setView((v) => (v === "checks" ? "charts" : "checks"))} />
          )}
          <main className={styles.main}>
            {showChecks ? <CheckHistory listingId={listingId} isMobile={isMobile} /> : (
              <Suspense fallback={<p className={styles.placeholder}>Grafikler yükleniyor…</p>}>
                <ListingCharts listingId={listingId} expired={expired} />
              </Suspense>
            )}
          </main>
        </div>
      </div>
    </div>,
    document.body
  );
}

function Header({ listing, status, onClose, actions }) {
  const { label, tone } = STATUS[status];
  const inactive = status === "STOPPED" || status === "EXPIRED";
  const badges = inactive ? [] : (listing.badges || []).filter((b) => STATUS[b] && b !== status);
  const rawCC = (listing.eventCountry || "").toLowerCase();
  const flag = FLAG_CODE_MAP[rawCC] || rawCC;
  return (
    <header className={styles.header}>
      <div className={styles.headMain}>
        <div className={styles.statusRow}>
          <span className={styles.statusPill} data-tone={tone}>
            {label}
          </span>
          {badges.map((b) => (
            <span key={b} className={styles.badge} data-tone={STATUS[b].tone}>
              <span aria-hidden="true">{CONDITION_GLYPH[b]}</span>
              {STATUS[b].label}
            </span>
          ))}
        </div>
        <h2 className={styles.title}>{listing.eventFullName}</h2>
        <div className={styles.meta}>
          <span>{formatDate(listing.eventDate)}</span>
          {listing.eventLocation && <span>{listing.eventLocation}</span>}
          {flag && (
            <span className={styles.metaFlag}>
              <span className={`fi fi-${flag}`} aria-hidden="true" /> {listing.eventCountry}
            </span>
          )}
          <span>
            Broker <b>{listing.brooker}</b>
          </span>
        </div>
      </div>
      {actions}
      <button type="button" className={styles.close} onClick={onClose} aria-label="Kapat">
        ×
      </button>
    </header>
  );
}

function Sidebar({ listing, isMobile, view, onToggleView }) {
  const source = listing.sourceSite || sourceSiteFor(listing.eventType);
  const sites = SITE_COLUMNS.filter((s) => listing.eventType !== "FOOTBALL" || s.key !== "ticketmaster");
  const content = (
    <>
      <ul className={styles.siteList}>
        {sites.map((site) => {
          const info = siteInfo(listing, site);
          return (
            <li key={site.key} className={styles.siteItem} data-tone={info.tone}>
              <div className={styles.siteHead}>
                <img src={PLATFORM_META[site.key].logo} alt="" className={styles.siteLogo} />
                {info.url ? (
                  <a href={info.url} target="_blank" rel="noopener noreferrer" className={styles.siteName}>
                    {site.label}
                  </a>
                ) : (
                  <span className={styles.siteName}>{site.label}</span>
                )}
                {site.key === source && <span className={styles.sourceTag}>kaynak</span>}
                <span className={styles.siteState} title={info.state?.lastError || undefined}>
                  <span className={styles.dot} aria-hidden="true" />
                  {info.text}
                </span>
              </div>
              {info.state && (
                <div className={styles.siteTimes}>
                  <span>Son: {info.state.lastCheckedAt ? `${formatTime(info.state.lastCheckedAt)} · ${relative(info.state.lastCheckedAt)}` : "–"}</span>
                  <span>
                    Sonraki: {formatTime(info.state.nextCheckAt)} ·{" "}
                    {new Date(info.state.nextCheckAt) < Date.now() ? "sırada (gecikmiş)" : relative(info.state.nextCheckAt)}
                  </span>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <dl className={`${styles.facts} ${styles.factsCard}`}>
        <dt>Not</dt>
        <dd>{listing.description || "—"}</dd>
        <dt>Etkinliğe kalan</dt>
        <dd>{listing.daysToEvent != null ? `${listing.daysToEvent} gün` : "–"}</dd>
        <dt>Kontrol aralığı</dt>
        <dd>{listing.checkIntervalMs ? `${formatDuration(listing.checkIntervalMs)} (+10–20 dk)` : "–"}</dd>
        <dt>Durum değişti</dt>
        <dd>{listing.statusChangedAt ? formatTime(listing.statusChangedAt) : "–"}</dd>
        <dt>Son hesaplama</dt>
        <dd>{listing.lastDecisionAt ? formatTime(listing.lastDecisionAt) : "–"}</dd>
      </dl>
    </>
  );

  return (
    <aside className={styles.sidebar}>
      {isMobile ? (
        <details className={styles.mobileDetails}>
          <summary>Site durumları ve ilan bilgisi</summary>
          {content}
        </details>
      ) : (
        content
      )}
      <button type="button" className={`${styles.btn} ${styles.historyBtn}`} onClick={onToggleView} aria-pressed={view === "checks"}>
        <Icon name={view === "checks" ? "chart" : "list"} />
        {view === "checks" ? "Grafiklere dön" : "Kontrol geçmişi"}
      </button>
    </aside>
  );
}

/** Kontrol geçmişi: son 30 gün, en yeni önce; site filtresi ve önceki kontrolden geçen süre */
function CheckHistory({ listingId, isMobile }) {
  const [checks, setChecks] = useState(null);
  const [error, setError] = useState(null);
  const [site, setSite] = useState("all");

  useEffect(() => {
    let cancelled = false;
    setChecks(null);
    apiFetch(`/pricing-listings/${encodeURIComponent(listingId)}/checks${site === "all" ? "" : `?site=${site}`}`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
        if (!cancelled) setChecks(body.checks || []);
      })
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [listingId, site]);

  const labelOf = useMemo(() => Object.fromEntries(SITE_COLUMNS.map((s) => [s.key, s.label])), []);

  return (
    <div className={styles.checks}>
      <div className={styles.toolbar}>
        <h3 className={styles.checksTitle}>Kontrol geçmişi</h3>
        <div className={styles.chips} role="group" aria-label="Site">
          {[{ key: "all", label: "Tümü" }, ...SITE_COLUMNS].map((s) => (
            <button key={s.key} type="button" className={styles.chip} aria-pressed={site === s.key} onClick={() => setSite(s.key)}>
              {s.label}
            </button>
          ))}
        </div>
      </div>
      <p className={styles.checksNote}>Son 30 gün. "Önceki kontrol" aynı sitenin bir önceki kontrolünden geçen süredir.</p>

      {error ? (
        <p className={styles.placeholder}>Kontrol geçmişi alınamadı: {error}</p>
      ) : checks === null ? (
        <p className={styles.placeholder}>Yükleniyor…</p>
      ) : checks.length === 0 ? (
        <p className={styles.placeholder}>Henüz kontrol yok.</p>
      ) : isMobile ? (
        <ul className={styles.checkCards}>
          {checks.map((c) => (
            <li key={c.id} className={styles.checkCard} data-ok={c.success}>
              <div>
                <b>{labelOf[c.site] || c.site}</b> · {formatTime(c.checkedAt)}
                <span className={styles.checkResult}>{c.success ? "Başarılı" : "Hata"}</span>
              </div>
              <div className={styles.checkSub}>
                Önceki kontrol: {formatDuration(c.gapMs)} · {c.latencyMs != null ? `${(c.latencyMs / 1000).toFixed(1)} sn` : "–"}
              </div>
              {c.errorMessage && <div className={styles.checkError}>{c.errorMessage}</div>}
            </li>
          ))}
        </ul>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Zaman</th>
                <th>Site</th>
                <th>Sonuç</th>
                <th>Önceki kontrol</th>
                <th>Süre</th>
                <th>İstek</th>
                <th>Hata</th>
              </tr>
            </thead>
            <tbody>
              {checks.map((c) => (
                <tr key={c.id} data-ok={c.success}>
                  <td>{formatTime(c.checkedAt)}</td>
                  <td>{labelOf[c.site] || c.site}</td>
                  <td className={styles.checkResult}>{c.success ? "Başarılı" : "Hata"}</td>
                  <td>{formatDuration(c.gapMs)}</td>
                  <td>{c.latencyMs != null ? `${(c.latencyMs / 1000).toFixed(1)} sn` : "–"}</td>
                  <td>{c.requestCount ?? "–"}</td>
                  <td className={styles.checkError}>{c.errorMessage || "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const ICON_PATHS = {
  refresh: ["M21 12a9 9 0 0 1-15.5 6.2L3 16", "M3 12a9 9 0 0 1 15.5-6.2L21 8", "M21 3v5h-5", "M3 21v-5h5"],
  edit: ["M12 20h9", "M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"],
  pause: ["M9 5v14", "M15 5v14"],
  play: ["M7 4.5v15l12-7.5Z"],
  trash: ["M3 6h18", "M8 6V4h8v2", "M6 6l1 14h10l1-14", "M10 11v6", "M14 11v6"],
  list: ["M8 6h13", "M8 12h13", "M8 18h13", "M3.5 6h.01", "M3.5 12h.01", "M3.5 18h.01"],
  chart: ["M3 3v18h18", "M7 15l4-4 3 3 5-6"],
};

/** Butonlardaki küçük ikonlar (kart ile aynı çizgi stili) */
function Icon({ name }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICON_PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
