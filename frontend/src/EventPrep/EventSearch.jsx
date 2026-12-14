import { useEffect, useRef, useState } from "react";
import { eventPrepApi } from "./eventPrepApi";
import { formatDate } from "./prepUtils";
import ui from "./EventPrepPage.module.css";

/**
 * TixStock etkinlik araması (Algolia). Sonuç seçilince onPick(hit) çağrılır.
 * hit: { id, name, date, time, venueName, city }
 */
export default function EventSearch({ onPick, excludeIds = [], placeholder = "Etkinlik ara (sanatçı veya etkinlik adı)", autoFocus, inline }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState([]);
  const [state, setState] = useState("idle"); // idle | loading | done | error
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setResults([]);
      setState("idle");
      return undefined;
    }
    setState("loading");
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const events = await eventPrepApi.search(term);
        if (!alive) return;
        setResults(events);
        setState("done");
      } catch (err) {
        if (!alive) return;
        setError(err.message);
        setState("error");
      }
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q]);

  useEffect(() => {
    const close = (e) => boxRef.current && !boxRef.current.contains(e.target) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const visible = results.filter((r) => !excludeIds.includes(r.id));

  return (
    <div className={ui.search} ref={boxRef}>
      <div className={ui.searchField}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input
          className={ui.searchInput}
          value={q}
          placeholder={placeholder}
          autoFocus={autoFocus}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        />
        {state === "loading" && <span className={ui.spinner} aria-label="Aranıyor" />}
      </div>

      {open && q.trim().length >= 2 && state !== "loading" && (
        <div className={`${ui.searchResults} ${inline ? ui.searchResultsInline : ""}`} role="listbox">
          {state === "error" && <div className={ui.searchEmpty}>Arama başarısız: {error}</div>}
          {state === "done" && !visible.length && <div className={ui.searchEmpty}>Sonuç yok</div>}
          {visible.map((r) => (
            <button
              key={r.id}
              type="button"
              className={ui.searchItem}
              onClick={() => {
                onPick(r);
                setOpen(false);
                setQ("");
              }}
            >
              <span className={ui.searchItemName}>{r.name}</span>
              <span className={ui.searchItemMeta}>
                {formatDate(r.date)}
                {r.time ? ` · ${r.time.slice(0, 5)}` : ""} · {r.venueName}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
