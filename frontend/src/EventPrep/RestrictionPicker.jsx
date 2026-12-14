import { useEffect, useRef, useState } from "react";
import s from "./TemplateEditor.module.css";

/** Restrictions çoklu seçim (TixStock inventory/options → restrictions) */
export default function RestrictionPicker({ options, value, onChange, disabled }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    const esc = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const byId = new Map(options.map((o) => [o.id, o.name]));
  const term = q.trim().toLowerCase();
  const filtered = term ? options.filter((o) => o.name.toLowerCase().includes(term)) : options;
  const toggle = (id) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);

  return (
    <div className={s.restrictions} ref={ref}>
      <div className={s.restrictionChips}>
        {value.map((id) => (
          <span key={id} className={s.restrictionChip}>
            {byId.get(id) || `#${id}`}
            <button type="button" onClick={() => toggle(id)} aria-label="Kaldır" disabled={disabled}>×</button>
          </span>
        ))}
        <button type="button" className={s.addLink} onClick={() => setOpen((o) => !o)} disabled={disabled || !options.length}>
          {value.length ? "Düzenle" : "+ Restriction ekle"}
        </button>
      </div>

      {open && (
        <div className={s.popover}>
          <input className={s.popoverSearch} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ara" autoFocus />
          <div className={s.popoverList}>
            {filtered.map((o) => (
              <label key={o.id} className={s.popoverItem}>
                <input type="checkbox" checked={value.includes(o.id)} onChange={() => toggle(o.id)} />
                <span>{o.name}</span>
              </label>
            ))}
            {!filtered.length && <div className={s.popoverEmpty}>Sonuç yok</div>}
          </div>
        </div>
      )}
    </div>
  );
}
