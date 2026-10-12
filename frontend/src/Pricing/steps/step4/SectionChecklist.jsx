import { useState } from "react";
import Input from "../../../Shared/Input";
import stepStyles from "../Steps.module.css";
import styles from "./Step4.module.css";

/**
 * Aşama 1 ve 2'de ortak blok seçici: seçili bloklar üstte (tikli), diğerleri altta.
 *
 * @param {object} props
 * @param {Array<{code, name, category}>} props.rows - manifestteki tüm bloklar
 * @param {string[]} props.selected - seçili blok kodları (manifest dışı manuel kodlar da olabilir)
 * @param {(code: string) => void} props.onToggle
 * @param {string|null} [props.homeCategory] - bu kategorideki satırlarda kategori etiketi gösterilmez
 * @param {boolean} [props.allowManual] - listede olmayan kodu elle eklemeye izin ver
 * @param {() => void} [props.onClearAll] - verilirse "Tümünü kaldır" butonu gösterilir
 * @param {string} props.searchName - Input id'si
 */
export default function SectionChecklist({ rows, selected, onToggle, onClearAll, homeCategory = null, allowManual = false, searchName }) {
  const [query, setQuery] = useState("");
  const [manual, setManual] = useState("");

  const q = query.trim().toLowerCase();
  const matches = (r) => !q || r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q);

  const byCode = new Map(rows.map((r) => [r.code, r]));
  const selectedRows = selected.map((code) => byCode.get(code) || { code, name: code, category: null, manual: true });
  const otherRows = rows.filter((r) => !selected.includes(r.code));

  const shownSelected = selectedRows.filter(matches);
  const shownOthers = otherRows.filter(matches);

  const addManual = (e) => {
    e.preventDefault();
    const code = manual.trim();
    if (code && !selected.includes(code)) onToggle(code);
    setManual("");
  };

  return (
    <div className={styles.checklist}>
      <div className={styles.checklistTools}>
        <div className={`${stepStyles.accentInput} ${styles.searchBox}`}>
          <Input
            type="text"
            name={searchName}
            placeholder="Blok ara…"
            required={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {allowManual && (
          <form className={styles.manualForm} onSubmit={addManual}>
            <input
              className={styles.manualInput}
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              placeholder="Listede yoksa blok kodu yazın"
            />
            <button type="submit" className={styles.manualBtn} disabled={!manual.trim()}>
              Ekle
            </button>
          </form>
        )}
      </div>

      <div className={styles.sectionList} role="listbox" aria-multiselectable="true">
        {shownSelected.length > 0 && (
          <div className={`${styles.listGroupLabel} ${styles.listGroupLabelRow}`}>
            <span>Seçili bloklar ({selected.length})</span>
            {onClearAll && (
              <button type="button" className={styles.clearAllBtn} onClick={onClearAll}>
                Tümünü kaldır
              </button>
            )}
          </div>
        )}
        {shownSelected.map((r) => (
          <SectionRow key={`s-${r.code}`} row={r} checked onToggle={() => onToggle(r.code)} showCategory={r.category && r.category !== homeCategory} />
        ))}

        {shownOthers.length > 0 && <div className={styles.listGroupLabel}>Salonun diğer blokları</div>}
        {shownOthers.map((r) => (
          <SectionRow key={`o-${r.code}`} row={r} checked={false} onToggle={() => onToggle(r.code)} showCategory />
        ))}

        {!shownSelected.length && !shownOthers.length && (
          <div className={styles.listEmpty}>{q ? "Aramaya uyan blok yok." : "Bu sitede blok listesi yok."}</div>
        )}
      </div>
    </div>
  );
}

function SectionRow({ row, checked, onToggle, showCategory }) {
  return (
    <label className={`${styles.sectionRow} ${checked ? styles.sectionRowChecked : ""}`}>
      <input type="checkbox" checked={checked} onChange={onToggle} />
      <span className={styles.sectionName}>{row.name}</span>
      {row.code !== row.name && <span className={styles.sectionCode}>{row.code}</span>}
      {row.manual && <span className={styles.sectionCat}>manuel</span>}
      {showCategory && row.category && <span className={styles.sectionCat}>{row.category}</span>}
    </label>
  );
}
