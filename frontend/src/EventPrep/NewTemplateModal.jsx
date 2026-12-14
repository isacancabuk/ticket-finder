import { useEffect, useState } from "react";
import { useAuth } from "../AuthContext";
import { eventPrepApi } from "./eventPrepApi";
import EventSearch from "./EventSearch";
import { BROKERS, formatDate } from "./prepUtils";
import ui from "./EventPrepPage.module.css";

/**
 * Yeni şablon (mode="create") ya da "Bu şablondan yeni şablon oluştur" (mode="copy").
 * Etkinlik seçilince aynı mekandaki ±7 gün içindeki aynı etkinlikler işaretli gelir.
 * Kopyada etkinlik seçilmezse kaynak şablonun tarihleri kullanılır.
 */
export default function NewTemplateModal({ mode = "create", source, onClose, onCreated }) {
  const { user } = useAuth();
  const isCopy = mode === "copy";
  const [picked, setPicked] = useState(null); // seçilen ana etkinlik (arama sonucu)
  const [preview, setPreview] = useState(null); // { event, nearby }
  const [previewError, setPreviewError] = useState("");
  const [selectedIds, setSelectedIds] = useState([]);
  const [name, setName] = useState(isCopy ? `${source.name} (kopya)` : "");
  const [broker, setBroker] = useState(isCopy ? source.broker : user?.role === "broker" ? user.name : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && !busy && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  useEffect(() => {
    if (!picked) return undefined;
    let alive = true;
    setPreview(null);
    setPreviewError("");
    eventPrepApi
      .preview(picked.id)
      .then((p) => {
        if (!alive) return;
        setPreview(p);
        setSelectedIds([p.event.tixstockEventId, ...p.nearby.map((n) => n.id)]);
      })
      .catch((err) => alive && setPreviewError(err.message));
    return () => {
      alive = false;
    };
  }, [picked]);

  const dates = preview
    ? [
        { id: preview.event.tixstockEventId, date: preview.event.date, time: preview.event.time, main: true },
        ...preview.nearby.map((n) => ({ id: n.id, date: n.date, time: n.time })),
      ].sort((a, b) => a.date.localeCompare(b.date))
    : [];

  const toggle = (id) => setSelectedIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  const canSubmit = !busy && broker && (isCopy ? !picked || selectedIds.length : selectedIds.length);

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const ids = picked ? selectedIds : undefined;
      if (isCopy) {
        const out = await eventPrepApi.copy(source.id, { name: name.trim() || undefined, broker, tixstockEventIds: ids });
        onCreated(out.template, out.unmatched);
      } else {
        const t = await eventPrepApi.create({ tixstockEventIds: ids, name: name.trim() || undefined, broker });
        onCreated(t);
      }
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className={ui.overlay} onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className={ui.modal} role="dialog" aria-modal="true" aria-labelledby="ep-modal-title">
        <div className={ui.modalHead}>
          <div>
            <div id="ep-modal-title" className={ui.modalTitle}>
              {isCopy ? "Bu şablondan yeni şablon" : "Yeni şablon"}
            </div>
            <div className={ui.modalSub}>
              {isCopy
                ? "Kategori ve bloklar isimle eşleşir; eşleşmeyenler kopyalanmaz ve size bildirilir."
                : "TixStock etkinliğini seçin; kategoriler, bloklar ve harita otomatik gelir."}
            </div>
          </div>
          <button type="button" className={ui.closeBtn} onClick={onClose} disabled={busy} aria-label="Kapat">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className={ui.modalBody}>
          <div className={ui.field}>
            <span className={ui.label}>{isCopy ? "Yeni etkinlik (boş bırakılırsa aynı tarihler)" : "TixStock etkinliği"}</span>
            {picked ? (
              <div className={ui.pickedEvent}>
                <div className={ui.pickedText}>
                  <span className={ui.pickedName}>{picked.name}</span>
                  <span className={ui.pickedMeta}>{picked.venueName}</span>
                </div>
                <button type="button" className={ui.btnGhost} onClick={() => { setPicked(null); setPreview(null); setSelectedIds([]); }} disabled={busy}>
                  Değiştir
                </button>
              </div>
            ) : (
              <EventSearch onPick={setPicked} autoFocus inline />
            )}
          </div>

          {picked && (
            <div className={ui.field}>
              <span className={ui.label}>Tarihler</span>
              {previewError ? (
                <div className={ui.inlineError}>{previewError}</div>
              ) : !preview ? (
                <div className={ui.muted} style={{ fontSize: 13 }}>Etkinlik bilgileri alınıyor…</div>
              ) : (
                <div className={ui.dateChecks}>
                  {dates.map((d) => (
                    <label key={d.id} className={ui.dateCheck}>
                      <input type="checkbox" checked={selectedIds.includes(d.id)} onChange={() => toggle(d.id)} disabled={busy} />
                      <span>{formatDate(d.date)}</span>
                      {d.time && <span className={ui.muted}>{d.time.slice(0, 5)}</span>}
                      {!d.main && <span className={`${ui.chip} ${ui.chipAccent}`}>yakın tarih</span>}
                    </label>
                  ))}
                  {preview.event.categories.length > 0 && (
                    <div className={ui.previewMeta}>
                      {preview.event.categories.length} kategori ·{" "}
                      {preview.event.categories.reduce((n, c) => n + c.sectionCount, 0)} blok
                      {preview.event.mapUrl ? " · harita var" : " · harita yok"}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className={ui.modalGrid}>
            <label className={ui.field}>
              <span className={ui.label}>Düzen adı</span>
              <input
                className={ui.input}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Boş bırakılırsa etkinlik · mekan"
                disabled={busy}
              />
            </label>
            <label className={ui.field}>
              <span className={ui.label}>Broker</span>
              <select className={ui.select} value={broker} onChange={(e) => setBroker(e.target.value)} disabled={busy}>
                <option value="">Seçin</option>
                {BROKERS.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            </label>
          </div>

          {error && <div className={ui.inlineError}>{error}</div>}
        </div>

        <div className={ui.modalFoot}>
          <button type="button" className={ui.btn} onClick={onClose} disabled={busy}>Vazgeç</button>
          <button type="button" className={ui.btnPrimary} onClick={submit} disabled={!canSubmit}>
            {busy ? "Oluşturuluyor…" : "Şablonu oluştur"}
          </button>
        </div>
      </div>
    </div>
  );
}
