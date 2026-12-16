import { Fragment, useState } from "react";
import { defaultQuantities, freeSeatIn, newListingRow, qtyLabel } from "./prepUtils";
import ui from "./EventPrepPage.module.css";
import s from "./ListingRows.module.css";

const cx = (...c) => c.filter(Boolean).join(" ");

export function EuroInput({ value, onChange, invalid, placeholder = "0", id }) {
  return (
    <div className={ui.euroWrap}>
      <input
        id={id}
        className={cx(ui.input, ui.num, invalid && ui.invalid)}
        inputMode="decimal"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
      <span className={ui.euroSign}>€</span>
    </div>
  );
}

/**
 * Grubun ilan satırları, adede göre bölümlü; her adedin kendi ekleme butonu var.
 * Normal kategoride alt alta, floor'da aynı adetler yan yana.
 */
export default function ListingRows({ group, isFloor, bad, conflicts, set }) {
  // Adet yazılırken satır yerinde kalır ("10" yazarken 1'li bölümüne atlamasın), alandan çıkınca taşınır
  const [editing, setEditing] = useState(null); // { key, quantity }

  const rows = group.listings.map((l, i) => ({
    l,
    conflict: conflicts.has(i),
    quantity: editing?.key === l.key ? editing.quantity : Number(l.quantity) || 0,
  }));
  const quantities = [...new Set([...defaultQuantities(isFloor), ...rows.map((r) => r.quantity)])]
    .sort((a, b) => (a || Infinity) - (b || Infinity)); // adedi boş olanlar sonda

  const setRow = (key, fn) => set((g) => fn(g.listings.find((x) => x.key === key), g));

  function changeQuantity(key, text) {
    const v = text.replace(/\D/g, "");
    setRow(key, (l, g) => {
      l.quantity = v;
      if (Number(v) > 0) l.firstSeat = freeSeatIn(g.listings, Number(v), key);
    });
  }

  function endQuantityEdit(e) {
    setEditing(null);
    // Satır başka bölüme taşınırsa input yeniden oluşur: geçilen alanın odağı korunur
    const nextId = e.relatedTarget?.id;
    if (nextId) requestAnimationFrame(() => document.getElementById(nextId)?.focus());
  }

  const head = (
    <div className={cx(s.row, s.head)} aria-hidden="true">
      <span>Adet</span>
      <span>First seat</span>
      <span>Fiyat</span>
    </div>
  );

  return (
    <div className={cx(s.listings, isFloor && s.floor, bad(`group:${group.key}:listings`) && s.invalid)}>
      <div className={cx(s.section, s.headSection)}>
        <span />
        <div className={s.rows}>
          {head}
          {isFloor && head}
        </div>
      </div>
      {quantities.map((q) => (
        <div key={q} className={s.section}>
          <span className={s.qty}>{q ? qtyLabel(q) : "Adet?"}</span>
          <div className={s.rows}>
            {rows.filter((r) => r.quantity === q).map(({ l, conflict }) => (
              <div key={l.key} className={s.row}>
                <input
                  id={`ep-l-${l.key}-qty`}
                  className={cx(ui.input, ui.num, bad(`listing:${l.key}:quantity`) && ui.invalid)}
                  inputMode="numeric"
                  value={l.quantity}
                  onFocus={() => setEditing({ key: l.key, quantity: q })}
                  onChange={(e) => changeQuantity(l.key, e.target.value)}
                  onBlur={endQuantityEdit}
                  onKeyDown={(e) => e.key === "Enter" && document.getElementById(`ep-l-${l.key}-price`)?.focus()}
                  aria-label="Adet"
                />
                <input
                  id={`ep-l-${l.key}-seat`}
                  className={cx(ui.input, ui.num, (bad(`listing:${l.key}:seat`) || conflict) && ui.invalid)}
                  inputMode="numeric"
                  value={l.firstSeat}
                  onChange={(e) => setRow(l.key, (x) => { x.firstSeat = e.target.value.replace(/\D/g, ""); })}
                  title={conflict ? "Bu gruptaki başka bir satırla koltuk çakışıyor" : undefined}
                  aria-label="First seat"
                />
                <EuroInput
                  id={`ep-l-${l.key}-price`}
                  value={l.price}
                  invalid={bad(`listing:${l.key}:price`)}
                  onChange={(v) => setRow(l.key, (x) => { x.price = v; })}
                />
                <button
                  type="button"
                  className={ui.iconBtn}
                  aria-label="Satırı sil"
                  onClick={() => set((g) => { g.listings = g.listings.filter((x) => x.key !== l.key); })}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </button>
              </div>
            ))}
          </div>
          {q > 0 && (
            <button type="button" className={s.add} onClick={() => set((g) => { g.listings.push(newListingRow(g.listings, q)); })}>
              + {qtyLabel(q)} ekle
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
