import { useEffect } from "react";
import { useAuth } from "../../AuthContext";
import { BROKERS, pricedCategories, parseEuroToCents, rangeFor } from "../utils/listingPayload";
import { PLATFORM_META, sourceOf } from "../utils/platformMatching";
import { targetPlatforms } from "../utils/step4";
import stepStyles from "./Steps.module.css";
import styles from "./Step56.module.css";

const formatEur = (cents) =>
  cents == null
    ? "—"
    : `${(cents / 100).toLocaleString("tr-TR", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })} €`;

/**
 * Adım 6 — Operasyonel sorumlu (broker) seçimi ve onay (§2.6).
 * Kayıt butonu modal footer'ındadır; broker seçilmeden aktif olmaz.
 */
export default function Step6BrokerSelection({ state, dispatch }) {
  const { brooker, error, submitting } = state.step6;
  const rows = pricedCategories(state);
  const { user } = useAuth();
  // Broker hesabıyla girişte ilan broker'ın kendi adına kaydedilir (backend-scheduler.md §12 Karar 7)
  const lockedBroker = user?.role === "broker" ? user.name : null;

  useEffect(() => {
    if (lockedBroker && brooker !== lockedBroker && !state.editing) {
      dispatch({ type: "UPDATE_STEP6", patch: { brooker: lockedBroker, error: null } });
    }
  }, [lockedBroker, brooker, state.editing, dispatch]);

  return (
    <div className={stepStyles.stepRoot}>
      <p className={stepStyles.stepIntro}>
        {lockedBroker
          ? "Broker hesabıyla giriş yaptınız; ilan sizin adınıza kaydedilir. İlanı başka broker'a yalnızca admin verebilir."
          : "Bu ilandan sorumlu broker'ı seçin."}
      </p>

      <div className={styles.brokerGrid} role="radiogroup" aria-label="Broker seçimi">
        {BROKERS.map((name) => {
          const selected = brooker === name;
          return (
            <button
              key={name}
              type="button"
              role="radio"
              aria-checked={selected}
              className={`${styles.brokerCard} ${selected ? styles.brokerCardSelected : ""}`}
              onClick={() => dispatch({ type: "UPDATE_STEP6", patch: { brooker: name, error: null } })}
              disabled={submitting || (lockedBroker != null && name !== lockedBroker)}
            >
              <span className={styles.brokerAvatar} aria-hidden="true">
                {name[0]}
              </span>
              <span className={styles.brokerName}>{name}</span>
            </button>
          );
        })}
      </div>

      {/* Kayıt öncesi özet */}
      <ListingSummary state={state} rows={rows} />

      {error && (
        <div className={styles.errorBox} role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

const formatDate = (iso) => {
  if (!iso) return null;
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric", weekday: "long" });
};

function ListingSummary({ state, rows }) {
  const { event, eventType, step5 } = state;
  const source = sourceOf(state);
  const platforms = [source, ...targetPlatforms(state)];
  const rangeText = (id, field) => {
    const r = rangeFor(step5, id, field);
    return `%${r.low} – %${r.high}`;
  };
  const meta = [formatDate(event?.eventDate), event?.eventLocation].filter(Boolean);

  return (
    <section className={styles.summary} aria-label="İlan özeti">
      <header className={styles.summaryHead}>
        <div className={styles.summaryHeadText}>
          <span className={styles.summaryEyebrow}>
            İlan Özeti · {eventType === "FOOTBALL" ? "Futbol" : eventType === "OTHER" ? "Diğer" : "Konser"} · Kaynak:{" "}
            {PLATFORM_META[source].label}
          </span>
          <span className={styles.summaryTitle}>{event?.eventFullName}</span>
          {meta.length > 0 && <span className={styles.summaryMeta}>{meta.join(" · ")}</span>}
        </div>
        <div className={styles.summaryPlatforms} aria-label="Eşleşen platformlar">
          {platforms.map((p) => (
            <span key={p} className={styles.summaryPlatform} title={PLATFORM_META[p].label}>
              <img src={PLATFORM_META[p].logo} alt={PLATFORM_META[p].label} />
            </span>
          ))}
        </div>
      </header>

      {step5.description?.trim() && <p className={styles.summaryNote}>{step5.description.trim()}</p>}

      <div className={styles.summaryTable}>
        <div className={`${styles.summaryRow} ${styles.summaryRowHead}`}>
          <span>Kategori · {rows.length}</span>
          <span className={styles.dualCol}>2&apos;li</span>
          <span className={styles.quadCol}>4&apos;lü</span>
        </div>
        {rows.map((r) => {
          const p = step5.prices[r.id] || {};
          return (
            <div key={r.id} className={styles.summaryRow}>
              <span className={styles.summaryCat}>{r.category}</span>
              <span className={`${styles.summaryPrice} ${styles.dualCol}`}>
                {formatEur(parseEuroToCents(p.dual))}
                <small className={styles.summaryRange}>{rangeText(r.id, "dual")}</small>
              </span>
              <span className={`${styles.summaryPrice} ${styles.quadCol}`}>
                {formatEur(parseEuroToCents(p.quad))}
                <small className={styles.summaryRange}>{rangeText(r.id, "quad")}</small>
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
