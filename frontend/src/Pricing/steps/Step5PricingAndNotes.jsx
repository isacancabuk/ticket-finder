import { pricedCategories, parseEuroToCents, parsePercent, isValidRange, rangeFor } from "../utils/listingPayload";
import { PLATFORM_META, sourceOf } from "../utils/platformMatching";
import stepStyles from "./Steps.module.css";
import styles from "./Step56.module.css";

/**
 * Adım 5 — İlan fiyatları, referans aralığı ve açıklama (§2.5, source-site.md §6): kart başına tek açıklama,
 * kategori başına 2'li ve 4'lü ilan fiyatı (EUR; DB'ye cent olarak yazılır) ve referans aralığı.
 * Referans aralığı: kaynak ortalamasının yüzde kaç fazlası normal (75–125 → × 1,75 – × 2,25). Üstteki genel
 * aralık değişince tüm kategoriler birlikte değişir; tek bir hücre kendi yerinden değiştirilir.
 */
export default function Step5PricingAndNotes({ state, dispatch }) {
  const rows = pricedCategories(state);
  const { step5 } = state;
  const { description, prices, suggestions = {} } = step5;
  const sourceLabel = PLATFORM_META[sourceOf(state)]?.label || "Kaynak";
  const setPrice = (categoryId, field, value) => dispatch({ type: "SET_PRICE", categoryId, field, value });
  const setRange = (categoryId, qty, field, value) => dispatch({ type: "SET_RANGE", categoryId, qty, field, value });
  const setGlobal = (field, value) => dispatch({ type: "SET_GLOBAL_RANGE", field, value });

  return (
    <div className={stepStyles.stepRoot}>
      <label className={styles.field}>
        <span className={styles.fieldLabel}>İlan Açıklaması</span>
        <textarea
          className={styles.textarea}
          rows={3}
          value={description}
          onChange={(e) => dispatch({ type: "UPDATE_STEP5", patch: { description: e.target.value } })}
          placeholder="Bu ilana ait notlarınızı girebilirsiniz…"
        />
      </label>

      <GlobalRange range={step5.globalRange} sourceLabel={sourceLabel} onChange={setGlobal} />

      <div className={styles.priceTable}>
        <div className={`${styles.priceRow} ${styles.priceHead}`}>
          <span className={styles.priceCell}>Kategori</span>
          <span className={`${styles.priceCell} ${styles.dualCol}`}>2&apos;li İlan Fiyatı</span>
          <span className={`${styles.priceCell} ${styles.quadCol}`}>4&apos;lü İlan Fiyatı</span>
        </div>

        {rows.map((r) => {
          const p = prices[r.id] || { dual: "", quad: "" };
          return (
            <div key={r.id} className={styles.priceRow}>
              <span className={`${styles.priceCell} ${styles.categoryName}`}>{r.category}</span>
              {[
                ["dual", "2'li", styles.dualCol],
                ["quad", "4'lü", styles.quadCol],
              ].map(([field, label, colClass]) => {
                const range = rangeFor(step5, r.id, field);
                const custom = Boolean(step5.ranges?.[r.id]?.[field]) && !sameRange(range, step5.globalRange);
                return (
                  <div key={field} className={`${styles.priceCell} ${colClass}`}>
                    <span className={styles.mobileColLabel}>{label}</span>
                    <PriceInput
                      label={`${r.category} ${label} ilan fiyatı`}
                      value={p[field]}
                      onChange={(value) => setPrice(r.id, field, value)}
                    />
                    <RangeInputs
                      label={`${r.category} ${label}`}
                      range={range}
                      custom={custom}
                      onChange={(f, value) => setRange(r.id, field, f, value)}
                    />
                    <Suggestion
                      marketReference={suggestions[r.id]?.[field]}
                      range={range}
                      onApply={(value) => setPrice(r.id, field, value)}
                    />
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const sameRange = (a, b) => String(a?.low).trim() === String(b?.low).trim() && String(a?.high).trim() === String(b?.high).trim();

const euro = (cents) => `${Math.round(cents / 100).toLocaleString("tr-TR")} €`;
const factor = (pct) => (1 + pct / 100).toLocaleString("tr-TR", { maximumFractionDigits: 2 });

/** Genel referans aralığı: değişince tüm kategoriler ve 2'li / 4'lü birlikte değişir */
function GlobalRange({ range, sourceLabel, onChange }) {
  const valid = isValidRange(range);
  const low = parsePercent(range.low);
  const high = parsePercent(range.high);
  return (
    <section className={styles.globalRange} aria-label="Referans aralığı">
      <div className={styles.globalRangeText}>
        <span className={styles.fieldLabel}>Referans Aralığı · Tümü</span>
        <span className={styles.globalRangeHint}>
          {valid ? (
            <>
              {sourceLabel} ortalamasının <b>%{low} – %{high}</b> fazlası normal sayılır (× {factor(low)} – × {factor(high)}). Altı{" "}
              <b>FİYAT ARTTIR</b>, üstü <b>FİYAT AZALT</b>; alt sınır aynı zamanda <b>FIRSAT VAR</b> sınırı. Değiştirince tüm
              kategoriler güncellenir; tek bir kategoriyi kendi hücresinden değiştirebilirsiniz.
            </>
          ) : (
            <span className={styles.rangeError}>Alt sınır üst sınırdan küçük olmalı (0–1000 arası tam sayı).</span>
          )}
        </span>
      </div>
      <div className={`${styles.rangeInputs} ${styles.rangeInputsLarge} ${valid ? "" : styles.rangeInvalid}`}>
        <PercentInput label="Genel referans aralığı alt sınır" value={range.low} onChange={(v) => onChange("low", v)} />
        <span className={styles.rangeDash}>–</span>
        <PercentInput label="Genel referans aralığı üst sınır" value={range.high} onChange={(v) => onChange("high", v)} />
      </div>
    </section>
  );
}

/** Hücredeki referans aralığı (genelden farklıysa "özel" işaretli) */
function RangeInputs({ label, range, custom, onChange }) {
  const valid = isValidRange(range);
  return (
    <div className={`${styles.rangeInputs} ${custom ? styles.rangeCustom : ""} ${valid ? "" : styles.rangeInvalid}`}>
      <span className={styles.rangeLabel} title="Referans aralığı: kaynak ortalamasının yüzde kaç fazlası normal">
        Aralık{custom ? " · özel" : ""}
      </span>
      <PercentInput label={`${label} referans aralığı alt sınır`} value={range.low} onChange={(v) => onChange("low", v)} />
      <span className={styles.rangeDash}>–</span>
      <PercentInput label={`${label} referans aralığı üst sınır`} value={range.high} onChange={(v) => onChange("high", v)} />
    </div>
  );
}

function PercentInput({ label, value, onChange }) {
  return (
    <span className={styles.percentWrap}>
      <span className={styles.percentSign}>%</span>
      <input
        className={styles.percentInput}
        inputMode="numeric"
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, "").slice(0, 4))}
      />
    </span>
  );
}

/**
 * Önerilen fiyat (yalnızca düzenlemede, kaynak ortalaması varsa): referans aralığının ortası; aralık değişince
 * anında yeniden hesaplanır. Tıklanınca kutuya yazılır.
 */
function Suggestion({ marketReference, range, onApply }) {
  if (marketReference == null || !isValidRange(range)) return null;
  const low = parsePercent(range.low);
  const high = parsePercent(range.high);
  const at = (pct) => Math.round((marketReference * (100 + pct)) / 100);
  const suggested = at((low + high) / 2);
  return (
    <button
      type="button"
      className={styles.suggestion}
      onClick={() => onApply(String(Math.round(suggested / 100)))}
      title="Önerilen fiyatı kutuya yaz"
    >
      Önerilen: <b>{euro(suggested)}</b>
      <span className={styles.suggestionRange}>
        {" "}
        ({euro(at(low))} – {euro(at(high))})
      </span>
    </button>
  );
}

function PriceInput({ label, value, onChange }) {
  const invalid = value.trim() !== "" && !parseEuroToCents(value);
  return (
    <div className={`${styles.priceInputWrap} ${invalid ? styles.priceInvalid : ""}`}>
      <input
        className={styles.priceInput}
        inputMode="decimal"
        aria-label={label}
        placeholder="0"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <span className={styles.currency}>€</span>
    </div>
  );
}
