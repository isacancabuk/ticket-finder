import { useState } from "react";
import RestrictionPicker from "./RestrictionPicker";
import { newGroup, newListingRow } from "./prepUtils";
import ui from "./EventPrepPage.module.css";
import s from "./TemplateEditor.module.css";

const cx = (...c) => c.filter(Boolean).join(" ");

function EuroInput({ value, onChange, invalid, placeholder = "0", id }) {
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

/** Blok seçimi: kategori section'ları; başka grupta / satılmayacakta olanlar pasif */
export function SectionPills({ sections, selected, takenBy, onToggle, onSetMany, invalid }) {
  const [q, setQ] = useState("");
  const term = q.trim().toLowerCase();
  const shown = term ? sections.filter((n) => n.toLowerCase().includes(term)) : sections;
  const free = shown.filter((n) => !takenBy.has(n) && !selected.includes(n));

  return (
    <div className={cx(s.pillsBox, invalid && s.pillsInvalid)}>
      {sections.length > 14 && (
        <div className={s.pillsTools}>
          <input className={s.pillsSearch} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Blok ara" />
          <button type="button" className={s.addLink} onClick={() => onSetMany([...selected, ...free])} disabled={!free.length}>
            Görünen boşları seç
          </button>
          {selected.length > 0 && (
            <button type="button" className={s.addLink} onClick={() => onSetMany([])}>Temizle</button>
          )}
        </div>
      )}
      <div className={s.pills}>
        {shown.map((n) => {
          const on = selected.includes(n);
          const owner = !on && takenBy.get(n);
          return (
            <button
              key={n}
              type="button"
              className={cx(s.pill, on && s.pillOn, owner && s.pillTaken)}
              onClick={() => !owner && onToggle(n)}
              disabled={Boolean(owner)}
              title={owner ? `${owner} içinde` : undefined}
              aria-pressed={on}
            >
              {n}
            </button>
          );
        })}
        {!shown.length && <span className={s.pillsEmpty}>{sections.length ? "Eşleşen blok yok" : "Bu kategoride blok yok"}</span>}
      </div>
    </div>
  );
}

function GroupCard({ group, index, sections, takenBy, restrictions, bad, onChange, onRemove, conflicts, onOpenMap }) {
  const set = (fn) => onChange((g) => fn(g));
  return (
    <div id={`ep-group-${group.key}`} className={s.group}>
      <div className={s.groupHead}>
        <span className={s.groupIndex}>{index + 1}</span>
        <input
          className={cx(ui.input, s.groupName, bad(`group:${group.key}:name`) && ui.invalid)}
          value={group.name}
          placeholder="Grup adı (ör. Lower 1)"
          onChange={(e) => set((g) => { g.name = e.target.value; })}
        />
        <span className={s.groupCount}>{group.sections.length} blok</span>
        {onOpenMap && (
          <button type="button" className={cx(ui.btn, s.mapBtn)} onClick={onOpenMap}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z" />
              <path d="M9 4v14M15 6v14" />
            </svg>
            Haritadan seç
          </button>
        )}
        <button type="button" className={ui.btnDanger} onClick={onRemove}>Grubu sil</button>
      </div>

      <div className={s.groupBody}>
        <div className={s.groupRow}>
          <span className={s.rowLabel}>Bloklar</span>
          <SectionPills
            sections={sections}
            selected={group.sections}
            takenBy={takenBy}
            invalid={bad(`group:${group.key}:sections`)}
            onToggle={(n) => set((g) => {
              g.sections = g.sections.includes(n) ? g.sections.filter((x) => x !== n) : [...g.sections, n];
            })}
            onSetMany={(list) => set((g) => { g.sections = [...new Set(list)]; })}
          />
        </div>

        <div className={s.groupRow}>
          <span className={s.rowLabel}>Restrictions</span>
          <RestrictionPicker
            options={restrictions}
            value={group.restrictionIds}
            onChange={(ids) => set((g) => { g.restrictionIds = ids; })}
          />
        </div>

        <div className={s.groupRow}>
          <span className={s.rowLabel}>İlanlar</span>
          <div className={cx(s.listings, bad(`group:${group.key}:listings`) && s.pillsInvalid)}>
            <div className={s.listingHead}>
              <span>Adet</span>
              <span>First seat</span>
              <span>Fiyat</span>
              <span />
            </div>
            {group.listings.map((l, i) => (
              <div key={l.key} className={s.listingRow}>
                <input
                  className={cx(ui.input, ui.num, bad(`listing:${l.key}:quantity`) && ui.invalid)}
                  inputMode="numeric"
                  value={l.quantity}
                  onChange={(e) => set((g) => { g.listings[i].quantity = e.target.value.replace(/\D/g, ""); })}
                  aria-label="Adet"
                />
                <input
                  className={cx(ui.input, ui.num, (bad(`listing:${l.key}:seat`) || conflicts.has(i)) && ui.invalid)}
                  inputMode="numeric"
                  value={l.firstSeat}
                  onChange={(e) => set((g) => { g.listings[i].firstSeat = e.target.value.replace(/\D/g, ""); })}
                  title={conflicts.has(i) ? "Bu gruptaki başka bir satırla koltuk çakışıyor" : undefined}
                  aria-label="First seat"
                />
                <EuroInput
                  value={l.price}
                  invalid={bad(`listing:${l.key}:price`)}
                  onChange={(v) => set((g) => { g.listings[i].price = v; })}
                />
                <button
                  type="button"
                  className={ui.iconBtn}
                  aria-label="Satırı sil"
                  onClick={() => set((g) => { g.listings.splice(i, 1); })}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </button>
              </div>
            ))}
            <button type="button" className={s.addLink} onClick={() => set((g) => { g.listings.push(newListingRow(g)); })}>
              + Satır ekle
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Kategori: ad / face value / floor + fiyat grupları */
export default function CategoryBlock({ category, sections, restrictions, bad, onChange, conflictsOf, onOpenMap }) {
  const takenFor = (groupKey) => {
    const m = new Map();
    for (const g of category.groups) {
      if (g.key === groupKey) continue;
      for (const n of g.sections) m.set(n, g.name || "Adsız grup");
    }
    for (const n of category.excluded) m.set(n, "Satılmayacak");
    return m;
  };
  const used = category.groups.length > 0;
  const assigned = new Set(category.groups.flatMap((g) => g.sections));

  return (
    <div id={`ep-cat-${category.id}`} className={cx(s.category, used && s.categoryUsed)}>
      <div className={s.categoryHead}>
        <div className={s.categoryTitle}>
          <span className={s.categoryName}>{category.tixstockName}</span>
          <span className={s.categoryMeta}>
            {sections.length} blok
            {used && ` · ${assigned.size} gruplandı`}
          </span>
        </div>
        <div className={s.categoryFields}>
          <input
            className={cx(ui.input, bad(`cat:${category.id}:ourName`) && ui.invalid)}
            value={category.ourName}
            placeholder="Bizim ad"
            aria-label="Bizim kategori adı"
            onChange={(e) => onChange((c) => { c.ourName = e.target.value; })}
          />
          <EuroInput
            value={category.faceValue}
            placeholder="Face value"
            invalid={bad(`cat:${category.id}:faceValue`)}
            onChange={(v) => onChange((c) => { c.faceValue = v; })}
          />
          <label className={cx(ui.checkRow, s.floorCheck)}>
            <input
              type="checkbox"
              checked={category.isFloor}
              onChange={(e) => onChange((c) => {
                c.isFloor = e.target.checked;
                // Floor gruplanmış açılır: bütün boştaki bloklar tek grupta, doğrudan fiyat girilir
                if (c.isFloor && !c.groups.length) {
                  const g = newGroup();
                  g.name = c.ourName || c.tixstockName;
                  g.sections = sections.filter((n) => !c.excluded.includes(n));
                  c.groups.push(g);
                }
              })}
            />
            Floor
          </label>
        </div>
      </div>

      {category.groups.map((g, gi) => (
        <GroupCard
          key={g.key}
          group={g}
          index={gi}
          sections={sections}
          takenBy={takenFor(g.key)}
          restrictions={restrictions}
          bad={bad}
          conflicts={conflictsOf(g)}
          onChange={(fn) => onChange((c) => fn(c.groups[gi]))}
          onRemove={() => onChange((c) => { c.groups.splice(gi, 1); })}
          onOpenMap={onOpenMap && (() => onOpenMap(g.key))}
        />
      ))}

      <div className={s.categoryFoot}>
        <button type="button" className={s.addLink} onClick={() => onChange((c) => { c.groups.push(newGroup()); })}>
          + Fiyat grubu ekle
        </button>
      </div>
    </div>
  );
}
