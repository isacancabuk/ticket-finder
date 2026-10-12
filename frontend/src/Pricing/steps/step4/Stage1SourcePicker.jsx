import { useMemo } from "react";
import Input from "../../../Shared/Input";
import { PLATFORM_META } from "../../utils/platformMatching";
import { flattenTree } from "../../utils/sectionMatching";
import { newCategoryId } from "../../utils/step4";
import SectionChecklist from "./SectionChecklist";
import SiteLink from "./SiteLink";
import stepStyles from "../Steps.module.css";
import styles from "./Step4.module.css";

/**
 * Aşama 1 — Kaynak platform (Konser: Viagogo, Futbol: StubHub IE) kategori ve blok seçimi (§2.4.2-A)
 */
export default function Stage1SourcePicker({ step4, source, siteUrl, onChange, onRetry }) {
  const meta = PLATFORM_META[source];
  const manifest = step4.manifests[source];
  const rows = useMemo(() => flattenTree(manifest?.tree), [manifest?.tree]);

  const categories = step4.categories;
  const active = categories.find((c) => c.id === step4.activeCategoryId) || null;

  const patchCategory = (id, patch) =>
    onChange((prev) => ({
      ...prev,
      categories: prev.categories.map((c) => (c.id === id ? { ...c, ...patch(c) } : c)),
    }));

  const setActive = (id) => onChange((prev) => ({ ...prev, activeCategoryId: id }));

  const addCategory = () => {
    const id = newCategoryId();
    onChange((prev) => ({
      ...prev,
      activeCategoryId: id,
      categories: [...prev.categories, { id, sourceName: null, name: "Yeni Kategori", included: true, sections: [], targets: {} }],
    }));
  };

  const removeCategory = (id) =>
    onChange((prev) => {
      const categories = prev.categories.filter((c) => c.id !== id);
      return { ...prev, categories, activeCategoryId: categories[0]?.id || null };
    });

  const toggleSection = (code) =>
    patchCategory(active.id, (c) => ({
      sections: c.sections.includes(code) ? c.sections.filter((x) => x !== code) : [...c.sections, code],
    }));

  if (manifest?.status === "loading") {
    return (
      <div className={stepStyles.stepRoot}>
        <div className={styles.loadingBox}>
          <span className={styles.spinner} aria-hidden="true" /> {meta.label} kategorileri ve blokları yükleniyor…
        </div>
      </div>
    );
  }

  if (manifest?.status === "error") {
    return (
      <div className={stepStyles.stepRoot}>
        <div className={styles.errorBox}>
          <span>{meta.label} manifesti alınamadı: {manifest.error}</span>
          <button type="button" className={styles.textBtn} onClick={onRetry}>
            Tekrar Dene
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={stepStyles.stepRoot}>
      <div className={styles.stageIntro}>
        <img src={meta.logo} alt="" className={styles.logo} />
        <span>
          <b>{meta.label}</b> kategorilerini ve bloklarını belirleyin. İstemediğiniz kategorilerin tikini kaldırın; isimleri
          düzenleyebilir veya yeni kategori ekleyebilirsiniz.
        </span>
        <SiteLink url={siteUrl} />
      </div>

      {/* ── Kategoriler ── */}
      <div className={styles.categoryGrid}>
        {categories.map((c) => (
          <div
            key={c.id}
            className={`${styles.categoryChip} ${c.id === active?.id ? styles.categoryChipActive : ""} ${c.included ? "" : styles.categoryChipExcluded}`}
            onClick={() => setActive(c.id)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === "Enter" && setActive(c.id)}
          >
            <input
              type="checkbox"
              className={styles.chipCheck}
              checked={c.included}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => patchCategory(c.id, () => ({ included: e.target.checked }))}
              aria-label={`${c.name} kategorisini dahil et`}
            />
            <span className={styles.chipText}>
              <span className={styles.chipName}>{c.name || "İsimsiz"}</span>
              <span className={styles.chipMeta}>{c.sections.length} blok</span>
            </span>
          </div>
        ))}
        <button type="button" className={styles.addChip} onClick={addCategory}>
          + Yeni Kategori
        </button>
      </div>

      {/* ── Aktif kategori: ad + blok seçici ── */}
      {active ? (
        <div className={styles.pickerPanel}>
          <div className={styles.pickerHeader}>
            <div className={`${stepStyles.accentInput} ${styles.nameInput}`}>
              <Input
                type="text"
                name="wizard-category-name"
                placeholder="Kategori Adı (kartta görünecek)"
                value={active.name}
                onChange={(e) => patchCategory(active.id, () => ({ name: e.target.value }))}
              />
            </div>
            <div className={styles.pickerHeaderMeta}>
              {active.sourceName ? (
                <span>
                  {meta.label}&apos;daki adı: <b>{active.sourceName}</b>
                </span>
              ) : (
                <span>Özel kategori</span>
              )}
              {!active.sourceName && (
                <button type="button" className={styles.dangerTextBtn} onClick={() => removeCategory(active.id)}>
                  Kategoriyi Sil
                </button>
              )}
            </div>
          </div>

          <SectionChecklist
            key={active.id}
            rows={rows}
            selected={active.sections}
            onToggle={toggleSection}
            onClearAll={() => patchCategory(active.id, () => ({ sections: [] }))}
            homeCategory={active.sourceName}
            searchName="wizard-section-search"
          />
        </div>
      ) : (
        <div className={stepStyles.hint}>Bir kategori seçin veya yeni kategori ekleyin.</div>
      )}
    </div>
  );
}
