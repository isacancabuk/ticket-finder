import { useCallback, useEffect, useMemo, useRef } from "react";
import { apiFetch } from "../../api";
import Input from "../../Shared/Input";
import {
  PLATFORM_META,
  platformOrder,
  sourceOf,
  pickAutoMatch,
  searchPlatform,
  initialPlatformState,
  platformSearchKey,
  isValidPlatformUrl,
  isFrenchTicketmaster,
  cleanPlatformUrl,
  pickSeance,
  seanceDate,
} from "../utils/platformMatching";
import stepStyles from "./Steps.module.css";
import styles from "./Step3.module.css";

function formatDateTR(dateStr) {
  return dateStr ? dateStr.split("-").reverse().join(".") : "—";
}

export default function Step3CrossPlatformLinks({ state, dispatch }) {
  const { eventType, event, platforms, platformsKey } = state;
  const sourcePlatform = sourceOf(state);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- sıra yalnızca tip ve kaynağa bağlı
  const order = useMemo(() => platformOrder(state), [eventType, sourcePlatform]);
  const currentKey = platformSearchKey(state);
  const query = state.search.query.trim() || event.eventName;
  const startedKeyRef = useRef(null);

  const update = useCallback(
    (platform, patch, key = platformsKey) => dispatch({ type: "PLATFORM_UPDATE", key, platform, patch }),
    [dispatch, platformsKey]
  );

  /* ── Platform araması ── */
  const runSearch = useCallback(
    (key, platform) => {
      dispatch({ type: "PLATFORM_UPDATE", key, platform, patch: { status: "loading", error: null } });
      searchPlatform(platform, { query, master: event })
        .then((candidates) => {
          const auto = pickAutoMatch(platform, candidates);
          dispatch({
            type: "PLATFORM_UPDATE",
            key,
            platform,
            // Kullanıcı arama sürerken elle URL girdiyse onu ezme
            patch: (prev) =>
              prev.manual
                ? { status: auto ? "found" : "notfound", candidates }
                : {
                    status: auto ? "found" : "notfound",
                    candidates,
                    selectedId: auto?.id || null,
                    url: auto?.url || "",
                    mapUrl: auto?.mapUrl || null,
                    enabled: Boolean(auto),
                  },
          });
        })
        .catch((err) =>
          dispatch({ type: "PLATFORM_UPDATE", key, platform, patch: { status: "error", error: err.message } })
        );
    },
    [dispatch, query, event]
  );

  const searchAll = useCallback(() => {
    startedKeyRef.current = currentKey;
    dispatch({
      type: "PLATFORMS_RESET",
      key: currentKey,
      platforms: Object.fromEntries(order.map((p) => [p, initialPlatformState()])),
    });
    order.forEach((p) => runSearch(currentKey, p));
  }, [currentKey, order, dispatch, runSearch]);

  // İlk giriş veya etkinlik/tarih değişti → tüm platformları paralel ara
  useEffect(() => {
    if (platformsKey === currentKey || startedKeyRef.current === currentKey) return;
    searchAll();
  }, [platformsKey, currentKey, searchAll]);

  /* ── Ticketmaster FR: seans listesi (§2.3.4) ── */
  const tm = platforms.ticketmaster;
  const tmNeedsSeances =
    tm?.enabled && isValidPlatformUrl("ticketmaster", tm.url) && isFrenchTicketmaster(tm.url) && tm.seancesUrl !== tm.url;

  useEffect(() => {
    if (!tmNeedsSeances) return;
    const url = tm.url;
    const urlSeance = /\/idseance\/(\d+)/.exec(url)?.[1] || null;
    const timer = setTimeout(() => {
      update("ticketmaster", { seancesUrl: url, seanceStatus: "loading", seances: null, seanceId: null, seanceError: null });
      apiFetch(`/queries/seances?url=${encodeURIComponent(url)}`)
        .then(async (res) => {
          const body = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
          const seances = body.seances || [];
          const inList = urlSeance && seances.some((s) => String(s.idseanc) === urlSeance);
          update("ticketmaster", {
            seances,
            seanceStatus: "ready",
            seanceId: inList ? urlSeance : pickSeance(seances, event.eventDate) || (seances.length ? null : urlSeance),
          });
        })
        // Liste alınamazsa (örn. FR çerezleri eski) URL'deki seans ID'si yedek olarak kullanılır
        .catch((err) =>
          update("ticketmaster", { seanceStatus: "error", seanceError: err.message, seanceId: urlSeance })
        );
    }, 500); // elle yazılan URL'de her tuşta istek atmamak için
    return () => clearTimeout(timer);
  }, [tmNeedsSeances, tm?.url, update, event.eventDate]);

  const sourceMeta = PLATFORM_META[sourcePlatform];
  const sourceUrl = event[sourceMeta.urlField];
  const pending = order.filter((p) => platforms[p]?.status === "loading").length;

  return (
    <div className={stepStyles.stepRoot}>
      {/* ── Özet ve kaynak ── */}
      <div className={styles.summary}>
        <div className={styles.summaryMain}>
          <span className={styles.summaryTitle}>{event.eventFullName}</span>
          <span className={styles.summaryMeta}>
            {formatDateTR(event.eventDate)} · {event.display?.countryFlag} {event.eventLocation}
            {event.display?.venue ? ` · ${event.display.venue}` : ""}
          </span>
        </div>
        <button type="button" className={styles.refreshBtn} onClick={searchAll} disabled={pending > 0}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
            <path d="M21 3v6h-6" />
          </svg>
          {pending > 0 ? `Aranıyor (${pending})` : "Tümünü Yeniden Ara"}
        </button>
      </div>

      <div className={styles.sourceRow}>
        <img src={sourceMeta.logo} alt="" className={styles.logo} />
        <span className={styles.sourceLabel}>Kaynak · {sourceMeta.label}</span>
        <a href={sourceUrl} target="_blank" rel="noopener noreferrer" className={styles.sourceUrl} title={sourceUrl}>
          {sourceUrl}
        </a>
      </div>

      {eventType === "FOOTBALL" && (
        <div className={styles.note}>Futbol etkinliklerinde Ticketmaster (Primary) aranmaz.</div>
      )}

      {/* ── Platform kartları ── */}
      <div className={styles.cardList}>
        {order.map((key) =>
          platforms[key] ? (
            <PlatformCard
              key={key}
              platformKey={key}
              p={platforms[key]}
              eventDate={event.eventDate}
              onPatch={(patch) => update(key, patch)}
              onRetry={() => runSearch(platformsKey, key)}
            />
          ) : null
        )}
      </div>
    </div>
  );
}

/* ======================================================================
 * Tek platform kartı
 * ====================================================================== */
function PlatformCard({ platformKey, p, eventDate, onPatch, onRetry }) {
  const meta = PLATFORM_META[platformKey];
  const selected = p.candidates.find((c) => c.id === p.selectedId) || null;
  const urlValid = isValidPlatformUrl(platformKey, p.url);
  const showUrlError = p.url && !urlValid;

  const handleUrlChange = (value) => {
    const url = cleanPlatformUrl(platformKey, value);
    const match = p.candidates.find((c) => c.url === url);
    onPatch({
      url: value,
      manual: !match,
      selectedId: match?.id || null,
      mapUrl: match?.mapUrl || null,
      enabled: isValidPlatformUrl(platformKey, url) ? true : p.enabled,
    });
  };

  const handleCandidate = (id) => {
    const c = p.candidates.find((x) => x.id === id);
    if (c) onPatch({ selectedId: c.id, url: c.url, mapUrl: c.mapUrl, manual: false, enabled: true });
  };

  let pill;
  if (p.status === "loading") pill = { text: "Aranıyor", cls: styles.pillLoading };
  else if (p.status === "error") pill = { text: "Hata", cls: styles.pillError };
  else if (p.manual && urlValid) pill = { text: "Manuel", cls: styles.pillManual };
  else if (selected) pill = { text: `Eşleşti · %${selected.score}`, cls: styles.pillFound };
  else pill = { text: "Bulunamadı", cls: styles.pillMissing };

  return (
    <div className={`${styles.card} ${p.enabled ? styles.cardEnabled : styles.cardDisabled}`}>
      <div className={styles.cardHeader}>
        <img src={meta.logo} alt="" className={styles.logo} />
        <span className={styles.platformName}>{meta.label}</span>
        <span className={styles.kind}>{meta.kind}</span>
        <span className={`${styles.pill} ${pill.cls}`}>{pill.text}</span>

        <label className={styles.toggle} title={p.enabled ? "Bu platform takip edilecek" : "Bu platform takip edilmeyecek"}>
          <input
            type="checkbox"
            checked={p.enabled}
            disabled={p.status === "loading"}
            onChange={(e) => onPatch({ enabled: e.target.checked })}
          />
          <span className={styles.toggleTrack} aria-hidden="true" />
          <span>Dahil Et</span>
        </label>
      </div>

      {p.status === "loading" ? (
        <div className={styles.loadingRow}>
          <span className={styles.spinner} aria-hidden="true" /> Etkinlik aranıyor…
        </div>
      ) : (
        <div className={styles.cardBody}>
          {p.status === "error" && (
            <div className={styles.errorRow}>
              <span>Arama başarısız: {p.error}</span>
              <button type="button" className={styles.linkBtn} onClick={onRetry}>
                Tekrar Dene
              </button>
            </div>
          )}

          {selected && !p.manual && (
            <div className={styles.matchInfo}>
              <span className={styles.matchName}>{selected.name}</span>
              <span className={styles.matchMeta}>
                {formatDateTR(selected.eventDate)}
                {selected.time ? ` ${selected.time}` : ""} · {selected.countryFlag} {selected.city}
                {selected.venue ? ` · ${selected.venue}` : ""}
                {selected.eventDate !== eventDate && <span className={styles.dateWarn}> · tarih 1 gün farklı</span>}
              </span>
            </div>
          )}

          {p.candidates.length > (selected ? 1 : 0) && (
            <SelectField
              label={selected ? "Alternatif eşleşmeler" : "Olası eşleşmeler"}
              value={p.manual ? "" : p.selectedId || ""}
              onChange={(e) => handleCandidate(e.target.value)}
            >
              <option value="" disabled>
                {selected ? "Farklı bir etkinlik seç…" : `Olası eşleşmeler (${p.candidates.length})…`}
              </option>
              {p.candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {formatDateTR(c.eventDate)} {c.time} · {c.name} · {c.city}
                  {/* Aynı FR konserinin birden fazla linki: idmanif ile ayırt edilir */}
                  {/idmanif\/(\d+)/.exec(c.url)?.[1] ? ` · idmanif ${/idmanif\/(\d+)/.exec(c.url)[1]}` : ""} (%{c.score})
                </option>
              ))}
            </SelectField>
          )}

          <div className={stepStyles.accentInput}>
            <Input
              type="url"
              name={`wizard-url-${platformKey}`}
              placeholder={`${meta.label} etkinlik URL'si`}
              required={false}
              value={p.url}
              onChange={(e) => handleUrlChange(e.target.value)}
            />
          </div>

          {showUrlError && <span className={styles.hintError}>Geçerli bir {meta.label} etkinlik linki değil. Örn: {meta.placeholder}</span>}
          {!p.url && p.enabled && (
            <span className={styles.hintError}>URL girin veya platformu &quot;Dahil Et&quot;ten kapatın.</span>
          )}
          {!p.url && !p.enabled && p.status !== "error" && (
            <span className={styles.hint}>Otomatik eşleşme bulunamadı. Linki tarayıcıdan kopyalayıp yapıştırabilirsiniz.</span>
          )}

          {platformKey === "ticketmaster" && p.enabled && isFrenchTicketmaster(p.url) && urlValid && (
            <SeancePicker p={p} eventDate={eventDate} onPatch={onPatch} />
          )}
        </div>
      )}
    </div>
  );
}

/* ── Stilli açılır liste: üstte küçük etiket, sağda ok ── */
function SelectField({ label, children, ...props }) {
  return (
    <label className={styles.selectField}>
      <span className={styles.selectLabel}>{label}</span>
      <span className={styles.selectWrap}>
        <select className={styles.select} {...props}>
          {children}
        </select>
        <svg className={styles.selectChevron} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </span>
    </label>
  );
}

/* ── Ticketmaster Fransa seans seçici ── */
function SeancePicker({ p, eventDate, onPatch }) {
  if (p.seanceStatus === "loading" || p.seanceStatus === "idle") {
    return (
      <div className={styles.seanceBox}>
        <span className={styles.spinner} aria-hidden="true" /> Ticketmaster Fransa seansları alınıyor…
      </div>
    );
  }
  if (p.seanceStatus === "error") {
    return (
      <div className={`${styles.seanceBox} ${styles.seanceError}`}>
        <span>Seanslar alınamadı: {p.seanceError}</span>
        <span className={styles.seanceFallback}>
          {p.seanceId
            ? `URL'deki seans kullanılacak (idseance ${p.seanceId}).`
            : "Seans ID'si içeren bir Ticketmaster FR linki (…/idseance/…) yapıştırabilirsiniz."}
        </span>
      </div>
    );
  }
  if (!p.seances?.length) {
    return <div className={styles.seanceBox}>Bu etkinlik için seans bilgisi dönmedi.</div>;
  }

  const autoPicked = p.seances.length === 1;
  return (
    <div className={styles.seanceBox}>
      <span className={styles.seanceTitle}>🇫🇷 Ticketmaster Fransa seansı {autoPicked ? "(otomatik seçildi)" : ""}</span>
      <SelectField
        label="Seans"
        value={p.seanceId || ""}
        onChange={(e) => onPatch({ seanceId: e.target.value })}
      >
        <option value="" disabled>
          Seans seçin…
        </option>
        {p.seances.map((s) => (
          <option key={s.idseanc} value={String(s.idseanc)}>
            {s.dateSeance} {s.llgseanc ? `· ${s.llgseanc}` : ""}
            {seanceDate(s) === eventDate ? " · önerilen" : ""}
            {s.hasPlacesDispo === false ? " · tükendi" : ""}
          </option>
        ))}
      </SelectField>
      {!p.seanceId && <span className={styles.hintError}>Devam etmek için bir seans seçin.</span>}
    </div>
  );
}
