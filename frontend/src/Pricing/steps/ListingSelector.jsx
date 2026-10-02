import { useEffect, useMemo, useState } from "react";
import { apiFetch } from "../../api";
import Input from "../../Shared/Input";
import { buildEditState } from "../utils/editListing";
import stepStyles from "./Steps.module.css";
import styles from "./ListingSelector.module.css";

const formatDate = (iso) => (iso ? iso.split("-").reverse().join(".") : "");

const fold = (s) =>
  (s || "")
    .toLocaleLowerCase("tr-TR")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

/**
 * İlan Düzenle — kayıtlı ilanı arama ve seçme (§3.1.1).
 * Seçilen ilan GET /api/pricing-listings/:listingId ile yüklenip sihirbaz state'ine aktarılır.
 */
export default function ListingSelector({ dispatch }) {
  const [listings, setListings] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [query, setQuery] = useState("");
  const [openingId, setOpeningId] = useState(null);
  const [openError, setOpenError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch("/pricing-listings")
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => !cancelled && setListings(data))
      .catch((err) => !cancelled && setLoadError(err.message));
    return () => {
      cancelled = true;
    };
  }, []);

  // Etkinlik adı, şehir, tarih (YYYY-MM-DD veya GG.AA.YYYY) veya broker ile anlık arama
  const shown = useMemo(() => {
    const q = fold(query.trim());
    if (!listings || !q) return listings || [];
    return listings.filter((l) =>
      [l.eventFullName, l.eventName, l.eventLocation, l.eventDate, formatDate(l.eventDate), l.brooker]
        .some((v) => fold(v).includes(q))
    );
  }, [listings, query]);

  const open = async (listingId) => {
    setOpeningId(listingId);
    setOpenError(null);
    try {
      const res = await apiFetch(`/pricing-listings/${encodeURIComponent(listingId)}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      dispatch({ type: "LOAD_LISTING", state: buildEditState(body) });
    } catch (err) {
      setOpenError(`İlan yüklenemedi: ${err.message}`);
      setOpeningId(null);
    }
  };

  return (
    <div className={stepStyles.stepRoot}>
      <div className={`${stepStyles.accentInput} ${styles.search}`}>
        <Input
          type="text"
          name="listing-selector-search"
          placeholder="Etkinlik, şehir, tarih veya broker ara…"
          required={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {openError && (
        <div className={styles.error} role="alert">
          {openError}
        </div>
      )}

      {loadError ? (
        <div className={styles.error}>İlanlar yüklenemedi: {loadError}</div>
      ) : !listings ? (
        <div className={styles.empty}>
          <span className={styles.spinner} aria-hidden="true" /> İlanlar yükleniyor…
        </div>
      ) : listings.length === 0 ? (
        <div className={styles.empty}>Henüz kayıtlı ilan yok.</div>
      ) : shown.length === 0 ? (
        <div className={styles.empty}>Aramaya uyan ilan bulunamadı.</div>
      ) : (
        <div className={styles.list}>
          <span className={styles.count}>{shown.length} ilan</span>
          {shown.map((l) => {
            const opening = openingId === l.listingId;
            return (
              <button
                key={l.listingId}
                type="button"
                className={styles.row}
                onClick={() => open(l.listingId)}
                disabled={Boolean(openingId)}
              >
                <span className={styles.dateBox}>
                  <b>{l.eventDate?.slice(8, 10)}</b>
                  <span>{formatDate(l.eventDate).slice(3)}</span>
                </span>
                <span className={styles.main}>
                  <span className={styles.name}>{l.eventFullName}</span>
                  <span className={styles.meta}>
                    {[l.eventLocation, `${l.categories.length} kategori`, l.description].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className={styles.badges}>
                  <span className={styles.typeBadge}>{l.eventType === "FOOTBALL" ? "Futbol" : "Konser"}</span>
                  <span className={styles.broker}>{l.brooker}</span>
                </span>
                <span className={styles.chevron} aria-hidden="true">
                  {opening ? (
                    <span className={styles.spinner} />
                  ) : (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="m9 6 6 6-6 6" />
                    </svg>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
