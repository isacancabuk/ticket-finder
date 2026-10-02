import { pricedCategories, parseEuroToCents } from "../utils/listingPayload";
import stepStyles from "./Steps.module.css";
import styles from "./Step56.module.css";

/**
 * Adım 5 — İlan fiyatları ve açıklama (§2.5): kart başına tek açıklama,
 * kategori başına 2'li ve 4'lü ilan fiyatı (EUR; DB'ye cent olarak yazılır).
 */
export default function Step5PricingAndNotes({ state, dispatch }) {
  const rows = pricedCategories(state);
  const { description, prices } = state.step5;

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
              <div className={`${styles.priceCell} ${styles.dualCol}`}>
                <span className={styles.mobileColLabel}>2&apos;li</span>
                <PriceInput
                  label={`${r.category} 2'li ilan fiyatı`}
                  value={p.dual}
                  onChange={(value) => dispatch({ type: "SET_PRICE", categoryId: r.id, field: "dual", value })}
                />
              </div>
              <div className={`${styles.priceCell} ${styles.quadCol}`}>
                <span className={styles.mobileColLabel}>4&apos;lü</span>
                <PriceInput
                  label={`${r.category} 4'lü ilan fiyatı`}
                  value={p.quad}
                  onChange={(value) => dispatch({ type: "SET_PRICE", categoryId: r.id, field: "quad", value })}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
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
