import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { eventPrepApi } from "./eventPrepApi";
import EventSearch from "./EventSearch";
import CategoryBlock, { SectionPills } from "./CategoryBlock";
import NewTemplateModal from "./NewTemplateModal";
import AnchoredPopover from "../Pricing/components/AnchoredPopover";
import SingleDatePopover from "../Pricing/components/SingleDatePopover";
import VenueMap from "./VenueMap";
import MapSelectModal from "./MapSelectModal";
import TixstockChanges from "./TixstockChanges";
import { EXCLUDED, shapeViews } from "./mapState";
import {
  BROKERS,
  findIssues,
  formatDate,
  formatDateTime,
  saveBlocker,
  sectionsOfCategory,
  seatConflicts,
  toDraft,
  toPayload,
} from "./prepUtils";
import ui from "./EventPrepPage.module.css";
import s from "./TemplateEditor.module.css";

const cx = (...c) => c.filter(Boolean).join(" ");

let optionsCache = null;

/** Kayıttan sonra gelen yeni halde grup / satır anahtarlarını korur (odak ve açık alanlar kaybolmasın) */
function carryKeys(prev, next) {
  if (!prev) return next;
  next.categories.forEach((c) => {
    const pc = prev.categories.find((x) => x.id === c.id);
    c.groups.forEach((g, gi) => {
      const pg = pc?.groups[gi];
      if (!pg) return;
      g.key = pg.key;
      g.listings.forEach((l, li) => {
        if (pg.listings[li]) l.key = pg.listings[li].key;
      });
    });
  });
  return next;
}

const snapshot = (d) => (d ? JSON.stringify(toPayload(d)) : "");

export default function TemplateEditor({ templateId, notice, onDismissNotice, onBack, onOpenTemplate, onToast }) {
  const [template, setTemplate] = useState(null);
  const [draft, setDraft] = useState(null);
  const [saved, setSaved] = useState("");
  const [savedAt, setSavedAt] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [options, setOptions] = useState(optionsCache);
  const [optionsError, setOptionsError] = useState("");
  const [busy, setBusy] = useState(""); // "" | save | event | archive
  const [issuesOpen, setIssuesOpen] = useState(false);
  const [unsoldOpen, setUnsoldOpen] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [mapData, setMapData] = useState(null); // { svg, shapes, noShape, coverage }
  const [candidateMap, setCandidateMap] = useState(null); // TixStock'taki yeni harita (geçilmeden önce)
  const [mapNonce, setMapNonce] = useState(0); // değişiklikler alınınca harita eşlemesi yeniden hesaplanır
  const [mapTarget, setMapTarget] = useState(undefined); // undefined: kapalı; null: grup seçilmemiş; { categoryId, key }
  const [mapSource, setMapSource] = useState("current"); // büyük haritada hangisi: current | candidate
  const [newCats, setNewCats] = useState(() => new Set()); // "Değişiklikleri al" ile gelen kategoriler
  const issuesRef = useRef(null);

  // ── Yükleme ──
  const applyTemplate = useCallback((t, { keepKeys } = {}) => {
    setTemplate(t);
    setDraft((prev) => {
      const next = keepKeys ? carryKeys(prev, toDraft(t)) : toDraft(t);
      setSaved(snapshot(next));
      return next;
    });
  }, []);

  useEffect(() => {
    let alive = true;
    setTemplate(null);
    setDraft(null);
    setLoadError("");
    eventPrepApi
      .get(templateId)
      .then((t) => {
        if (!alive) return;
        applyTemplate(t);
        setSavedAt(t.updatedAt);
        // TixStock'taki son hal arka planda okunur; taslağa dokunulmaz, sadece değişiklik bilgisi güncellenir
        eventPrepApi
          .checkTixstock(templateId)
          .then((c) => alive && setTemplate((prev) => prev && { ...prev, changes: c.changes, candidateMapId: c.candidateMapId }))
          .catch((err) => console.warn("TixStock kontrolü yapılamadı:", err.message));
      })
      .catch((err) => alive && setLoadError(err.status === 404 ? "Şablon bulunamadı" : err.message));
    return () => {
      alive = false;
    };
  }, [templateId, applyTemplate]);

  useEffect(() => {
    if (optionsCache) return;
    eventPrepApi
      .options()
      .then((o) => {
        optionsCache = o;
        setOptions(o);
      })
      .catch((err) => setOptionsError(err.message));
  }, []);

  // Harita + şekil eşlemesi: tarih eklenip çıkınca section birleşimi değişir → yeniden alınır
  const eventKey = template ? template.events.map((e) => e.id).join(",") : "";
  useEffect(() => {
    if (!template?.mapId) {
      setMapData(null);
      return undefined;
    }
    let alive = true;
    eventPrepApi
      .templateMap(templateId)
      .then((m) => alive && setMapData(m.svg ? m : null))
      .catch(() => alive && setMapData(null));
    return () => {
      alive = false;
    };
  }, [templateId, template?.mapId, eventKey, mapNonce]);

  useEffect(() => {
    if (!template?.candidateMapId) {
      setCandidateMap(null);
      return undefined;
    }
    let alive = true;
    eventPrepApi
      .templateMap(templateId, { candidate: true })
      .then((m) => alive && setCandidateMap(m.svg ? m : null))
      .catch(() => alive && setCandidateMap(null));
    return () => {
      alive = false;
    };
  }, [templateId, template?.candidateMapId, eventKey, mapNonce]);

  // ── Durum ──
  const mapViews = useMemo(() => (mapData && draft ? shapeViews(mapData.shapes, draft, null) : null), [mapData, draft]);
  const candidateViews = useMemo(
    () => (candidateMap && draft ? shapeViews(candidateMap.shapes, draft, null) : null),
    [candidateMap, draft]
  );
  const dirty = Boolean(draft) && snapshot(draft) !== saved;
  const issues = useMemo(() => (draft && template ? findIssues(draft, template) : []), [draft, template]);
  const issueFields = useMemo(() => new Set(issues.map((i) => i.field)), [issues]);
  const bad = useCallback((field) => issueFields.has(field), [issueFields]);
  const conflictsOf = useCallback(
    (g) => seatConflicts(g.listings.map((l) => ({ quantity: Number(l.quantity) || 0, firstSeat: l.firstSeat === "" ? null : Number(l.firstSeat) }))),
    []
  );

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    if (!issuesOpen) return undefined;
    const close = (e) => issuesRef.current && !issuesRef.current.contains(e.target) && setIssuesOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [issuesOpen]);

  const update = useCallback((fn) => {
    setDraft((prev) => {
      const next = structuredClone(prev);
      fn(next);
      return next;
    });
  }, []);
  const updateCategory = (id) => (fn) => update((d) => fn(d.categories.find((c) => c.id === id)));

  // ── İşlemler ──
  const save = useCallback(async () => {
    if (!draft || busy) return false;
    const blocker = saveBlocker(draft);
    if (blocker) {
      onToast({ message: blocker, error: true });
      return false;
    }
    setBusy("save");
    try {
      const t = await eventPrepApi.save(templateId, toPayload(draft));
      applyTemplate(t, { keepKeys: true });
      setSavedAt(t.updatedAt);
      onToast("Taslak kaydedildi");
      return true;
    } catch (err) {
      onToast({ message: `Kaydedilemedi: ${err.message}`, error: true });
      return false;
    } finally {
      setBusy("");
    }
  }, [draft, busy, templateId, applyTemplate, onToast]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save]);

  /** Tarih ekle / çıkar: önce bekleyen değişiklikler kaydedilir, sonra şablon yeniden yüklenir */
  async function changeEvents(action) {
    if (dirty && !(await save())) return;
    setBusy("event");
    try {
      const t = await action();
      applyTemplate(t, { keepKeys: true });
      setSavedAt(t.updatedAt);
    } catch (err) {
      onToast({ message: err.message, error: true });
    } finally {
      setBusy("");
    }
  }

  /** TixStock değişikliklerini şablona al (önce bekleyen değişiklikler kaydedilir) */
  async function applyChanges() {
    if (dirty && !(await save())) return;
    setBusy("apply");
    try {
      const { template: t, newCategories } = await eventPrepApi.applyTixstock(templateId);
      applyTemplate(t, { keepKeys: true });
      setSavedAt(t.updatedAt);
      setNewCats(new Set(newCategories));
      setMapNonce((n) => n + 1);
      onToast("TixStock değişiklikleri alındı");
    } catch (err) {
      onToast({ message: err.message, error: true });
    } finally {
      setBusy("");
    }
  }

  async function switchMap() {
    if (!window.confirm("Yeni haritaya geçilsin mi? Eski harita silinir (başka şablon kullanmıyorsa).")) return;
    setBusy("map");
    try {
      const t = await eventPrepApi.useCandidateMap(templateId);
      setTemplate((prev) => ({ ...prev, mapId: t.mapId, candidateMapId: null, changes: t.changes }));
      onToast("Yeni haritaya geçildi");
    } catch (err) {
      onToast({ message: err.message, error: true });
    } finally {
      setBusy("");
    }
  }

  async function archive() {
    if (!window.confirm(`"${template.name}" arşivlensin mi? Listeden kalkar, veriler silinmez.`)) return;
    setBusy("archive");
    try {
      await eventPrepApi.archive(templateId);
      onToast("Şablon arşivlendi");
      onBack({ force: true });
    } catch (err) {
      onToast({ message: err.message, error: true });
      setBusy("");
    }
  }

  function jumpTo(issue) {
    setIssuesOpen(false);
    const el = document.getElementById(issue.anchor);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.remove(s.flash);
    void el.offsetWidth;
    el.classList.add(s.flash);
    setTimeout(() => el.querySelector(`.${ui.invalid}`)?.focus({ preventScroll: true }), 450);
  }

  // ── Görünüm ──
  if (loadError) {
    return (
      <div className={ui.emptyState}>
        <span className={ui.emptyTitle}>{loadError}</span>
        <button type="button" className={ui.btn} onClick={() => onBack({ force: true })}>Şablonlara dön</button>
      </div>
    );
  }
  if (!draft) {
    return (
      <div className={ui.emptyState}>
        <span className={ui.emptySubtitle}>Şablon yükleniyor…</span>
      </div>
    );
  }

  const ticketType = options?.ticketTypes.find((t) => t.id === draft.ticketType);
  const eventIds = template.events.map((e) => e.tixstockEventId);
  const sectionsByCat = Object.fromEntries(draft.categories.map((c) => [c.id, sectionsOfCategory(template, c.tixstockName)]));
  const excludedTotal = draft.categories.reduce((n, c) => n + c.excluded.length, 0);
  const groupTotal = draft.categories.reduce((n, c) => n + c.groups.length, 0);
  const listingTotal = draft.categories.reduce((n, c) => n + c.groups.reduce((m, g) => m + g.listings.length * g.sections.length, 0), 0);
  const inlineIssues = issues.slice(0, 2);
  const openMap = mapData ? (target) => { setMapSource("current"); setMapTarget(target ?? null); } : undefined;
  const openCandidate = () => { setMapSource("candidate"); setMapTarget(null); };
  const modalMap = mapSource === "candidate" ? candidateMap : mapData;
  const coverageText = (m) => (m?.coverage ? `${m.coverage.selectable} / ${m.coverage.total} blok haritadan seçilebilir` : "");

  return (
    <div className={s.editor}>
      {/* Üst çubuk */}
      <div className={s.topBar}>
        <button type="button" className={s.back} onClick={() => onBack({ force: false, dirty })}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m15 18-6-6 6-6" />
          </svg>
          Şablonlar
        </button>
        <div className={s.topActions}>
          <button
            type="button"
            className={ui.btn}
            disabled={Boolean(busy)}
            onClick={async () => {
              if (dirty && !(await save())) return;
              setCopyOpen(true);
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="9" y="9" width="12" height="12" rx="2" />
              <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
            </svg>
            Bu şablondan yeni şablon
          </button>
          <button type="button" className={cx(ui.btn, s.archiveBtn)} onClick={archive} disabled={Boolean(busy)}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="4" width="18" height="5" rx="1" />
              <path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4" />
            </svg>
            Arşivle
          </button>
        </div>
      </div>

      <div className={s.titleBlock}>
        <h1 className={s.docTitle}>{draft.name || "Adsız şablon"}</h1>
        <div className={s.docMeta}>
          {template.events[0]?.eventName}
          <span className={s.dot} />
          {draft.venueName || "Mekan yok"}
          {template.status === "SENT" && <span className={`${ui.chip} ${ui.chipAccent}`}>Gönderildi</span>}
        </div>
      </div>

      {notice && (
        <div className={s.notice}>
          <div>
            <strong>Şablon kopyalandı.</strong>{" "}
            {notice.categories.length || notice.sections.length ? (
              <>
                Yeni etkinlikte bulunamadığı için kopyalanmayanlar:
                {notice.categories.length > 0 && <> kategoriler <b>{notice.categories.join(", ")}</b>;</>}
                {notice.sections.length > 0 && (
                  <> bloklar <b>{notice.sections.map((x) => `${x.category} / ${x.section}`).join(", ")}</b></>
                )}
              </>
            ) : (
              "Bütün kategori ve bloklar eşleşti."
            )}
          </div>
          <button type="button" className={ui.btnGhost} onClick={onDismissNotice}>Kapat</button>
        </div>
      )}

      <TixstockChanges
        changes={template.changes}
        sent={template.status === "SENT"}
        multiDate={template.events.length > 1}
        busy={busy === "apply"}
        onApply={applyChanges}
      />

      {optionsError && (
        <div className={cx(s.notice, s.noticeDanger)}>
          <div>TixStock seçenekleri alınamadı: {optionsError}. Ticket type ve restriction listeleri boş kalır.</div>
        </div>
      )}

      <div className={s.columns}>
        {/* ── Sol: Genel, Tarihler, Harita ── */}
        <aside className={s.side}>
          <section id="ep-general" className={ui.card}>
            <div className={ui.sectionHead}>
              <span className={ui.sectionTitle}>Genel</span>
            </div>
            <div className={ui.cardBody}>
              <div className={s.sideGrid}>
                <label className={cx(ui.field, s.full)}>
                  <span className={ui.label}>Düzen adı</span>
                  <input className={cx(ui.input, bad("name") && ui.invalid)} value={draft.name} onChange={(e) => update((d) => { d.name = e.target.value; })} />
                </label>
                <label className={ui.field}>
                  <span className={ui.label}>Broker</span>
                  <select className={cx(ui.select, bad("broker") && ui.invalid)} value={draft.broker} onChange={(e) => update((d) => { d.broker = e.target.value; })}>
                    <option value="">Seçin</option>
                    {BROKERS.map((b) => <option key={b} value={b}>{b}</option>)}
                    {draft.broker && !BROKERS.includes(draft.broker) && <option value={draft.broker}>{draft.broker}</option>}
                  </select>
                </label>
                <div className={ui.field}>
                  <span className={ui.label}>Tickets in hand</span>
                  <div className={s.segmented} role="radiogroup" aria-label="Tickets in hand">
                    {[[false, "No"], [true, "Yes"]].map(([v, label]) => (
                      <button
                        key={label}
                        type="button"
                        role="radio"
                        aria-checked={draft.inHand === v}
                        className={cx(s.segment, draft.inHand === v && s.segmentOn)}
                        onClick={() => update((d) => { d.inHand = v; })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <label className={ui.field}>
                  <span className={ui.label}>Sanatçı</span>
                  <input className={ui.input} value={draft.artist} onChange={(e) => update((d) => { d.artist = e.target.value; })} />
                </label>
                <label className={ui.field}>
                  <span className={ui.label}>Şehir</span>
                  <input className={ui.input} value={draft.city} onChange={(e) => update((d) => { d.city = e.target.value; })} />
                </label>
                <label className={cx(ui.field, s.full)}>
                  <span className={ui.label}>TixStock mekan adı</span>
                  <input className={ui.input} value={draft.venueName} onChange={(e) => update((d) => { d.venueName = e.target.value; })} />
                </label>
                <label className={cx(ui.field, !ticketType?.subTypes?.length && s.full)}>
                  <span className={ui.label}>Ticket type</span>
                  <select
                    className={cx(ui.select, bad("ticketType") && ui.invalid)}
                    value={draft.ticketType}
                    disabled={!options}
                    onChange={(e) => update((d) => { d.ticketType = e.target.value; d.subTicketType = ""; })}
                  >
                    <option value="">{options ? "Seçin" : optionsError ? "Alınamadı" : "Yükleniyor…"}</option>
                    {options?.ticketTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </label>
                {ticketType?.subTypes?.length > 0 && (
                  <label className={ui.field}>
                    <span className={ui.label}>{ticketType.name} türü</span>
                    <select
                      className={cx(ui.select, bad("subTicketType") && ui.invalid)}
                      value={draft.subTicketType}
                      onChange={(e) => update((d) => { d.subTicketType = e.target.value; })}
                    >
                      <option value="">Seçin</option>
                      {ticketType.subTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </label>
                )}
              </div>
            </div>
          </section>

          <section id="ep-dates" className={ui.card}>
            <div className={ui.sectionHead}>
              <span className={ui.sectionTitle}>Tarihler</span>
              <span className={ui.sectionHint}>Ship: 2 gün önce</span>
            </div>
            <div className={ui.cardBody}>
              <div className={s.dates}>
                {template.events.map((ev) => {
                  const de = draft.events.find((x) => x.id === ev.id);
                  return (
                    <div key={ev.id} className={s.dateRow}>
                      <div className={s.dateMain}>
                        <span className={s.dateDay}>{formatDate(ev.eventDate)}</span>
                        <span className={s.dateSub}>
                          {ev.eventTime ? `${ev.eventTime.slice(0, 5)} · ` : ""}
                          {ev.eventName}
                        </span>
                      </div>
                      <div className={s.dateControls}>
                        <ShipDateField
                          value={de?.dateToShip || ""}
                          max={ev.eventDate}
                          invalid={bad(`ship:${ev.id}`)}
                          onChange={(v) => update((d) => { d.events.find((x) => x.id === ev.id).dateToShip = v; })}
                        />
                        <button
                          type="button"
                          className={ui.iconBtn}
                          disabled={template.events.length === 1 || Boolean(busy)}
                          title={template.events.length === 1 ? "Şablonun son tarihi çıkarılamaz" : "Tarihi çıkar"}
                          aria-label="Tarihi çıkar"
                          onClick={() => changeEvents(() => eventPrepApi.removeEvent(templateId, ev.id))}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                            <path d="M18 6 6 18M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className={s.addDate}>
                <EventSearch
                  placeholder="Tarih ekle"
                  excludeIds={eventIds}
                  onPick={(hit) => changeEvents(() => eventPrepApi.addEvent(templateId, hit.id))}
                />
              </div>
            </div>
          </section>

          {mapData && !candidateMap && (
            <section className={ui.card}>
              <div className={ui.sectionHead}>
                <span className={ui.sectionTitle}>Harita</span>
                <button type="button" className={s.mapOpenLink} onClick={() => openMap()}>Büyüt</button>
              </div>
              <div className={ui.cardBody}>
                <button type="button" className={s.mapBox} onClick={() => openMap()} aria-label="Fiyat haritasını büyüt">
                  <VenueMap svg={mapData.svg} views={mapViews} />
                </button>
              </div>
            </section>
          )}

          {candidateMap && (
            <section className={ui.card}>
              <div className={ui.sectionHead}>
                <span className={ui.sectionTitle}>Harita</span>
                <span className={ui.sectionHint}>TixStock haritayı değiştirdi</span>
              </div>
              <div className={cx(ui.cardBody, s.mapCompare)}>
                {mapData && (
                  <div className={s.mapVariant}>
                    <div className={s.mapVariantHead}>
                      <span>Önceki harita <span className={s.mapStat}>· {coverageText(mapData)}</span></span>
                      <button type="button" className={s.mapOpenLink} onClick={() => openMap()}>Büyüt</button>
                    </div>
                    <button type="button" className={s.mapBox} onClick={() => openMap()} aria-label="Önceki haritayı büyüt">
                      <VenueMap svg={mapData.svg} views={mapViews} />
                    </button>
                  </div>
                )}
                <div className={s.mapVariant}>
                  <div className={s.mapVariantHead}>
                    <span>Güncel harita <span className={s.mapStat}>· {coverageText(candidateMap)}</span></span>
                    <button type="button" className={s.mapOpenLink} onClick={openCandidate}>Büyüt</button>
                  </div>
                  <button type="button" className={s.mapBox} onClick={openCandidate} aria-label="Güncel haritayı büyüt">
                    <VenueMap svg={candidateMap.svg} views={candidateViews} />
                  </button>
                </div>
                <button type="button" className={ui.btnPrimary} onClick={switchMap} disabled={Boolean(busy)}>
                  Güncel haritaya geç
                </button>
                <span className={ui.sectionHint}>Gruplar güncel haritada doğru görünüyorsa geçin; önceki harita silinir.</span>
              </div>
            </section>
          )}
        </aside>

        {/* ── Sağ: kategoriler ve bloklar ── */}
        <div className={s.mainCol}>
          <section id="ep-categories" className={ui.card}>
            <div className={ui.sectionHead}>
              <span className={ui.sectionTitle}>Kategoriler ve fiyat grupları</span>
              <span className={ui.sectionHint}>
                {groupTotal} grup · {listingTotal} ilan oluşacak
              </span>
            </div>
            <div className={s.categories}>
              {draft.categories.map((c) => (
                <CategoryBlock
                  key={c.id}
                  category={c}
                  sections={sectionsByCat[c.id]}
                  isNew={newCats.has(c.tixstockName)}
                  restrictions={options?.restrictions || []}
                  bad={bad}
                  conflictsOf={conflictsOf}
                  onChange={updateCategory(c.id)}
                  onOpenMap={openMap && ((key) => openMap({ categoryId: c.id, key }))}
                />
              ))}
            </div>
          </section>

          <section className={ui.card}>
            <button
              type="button"
              className={cx(ui.sectionHead, s.unsoldToggle, !unsoldOpen && s.unsoldClosed)}
              onClick={() => setUnsoldOpen((o) => !o)}
              aria-expanded={unsoldOpen}
            >
              <span className={ui.sectionTitle}>Satılmayacak bloklar</span>
              <span className={cx(ui.sectionHint, s.unsoldHint)}>
                Yalnızca bilgi · {excludedTotal} blok
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </span>
            </button>
            {unsoldOpen && (
              <div className={cx(ui.cardBody, s.unsold)}>
                {draft.categories
                  .filter((c) => sectionsByCat[c.id].length)
                  .map((c) => {
                    const takenBy = new Map();
                    for (const g of c.groups) for (const n of g.sections) takenBy.set(n, g.name || "Adsız grup");
                    return (
                      <div key={c.id} className={s.unsoldCat}>
                        <span className={s.unsoldName}>
                          {c.ourName || c.tixstockName}
                          {openMap && (
                            <button type="button" className={s.mapOpenLink} onClick={() => openMap({ categoryId: c.id, key: EXCLUDED })}>
                              Haritadan seç
                            </button>
                          )}
                        </span>
                        <SectionPills
                          sections={sectionsByCat[c.id]}
                          selected={c.excluded}
                          takenBy={takenBy}
                          onToggle={(n) => updateCategory(c.id)((cat) => {
                            cat.excluded = cat.excluded.includes(n) ? cat.excluded.filter((x) => x !== n) : [...cat.excluded, n];
                          })}
                          onSetMany={(list) => updateCategory(c.id)((cat) => { cat.excluded = [...new Set(list)]; })}
                        />
                      </div>
                    );
                  })}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Alt çubuk */}
      <div className={s.footer}>
        <div className={s.footerLeft} ref={issuesRef}>
          {issues.length ? (
            <>
              <button type="button" className={s.issuesCount} onClick={() => setIssuesOpen((o) => !o)} title="Bütün eksikleri göster">
                <span className={s.issuesDot} />
                {issues.length} eksik
              </button>
              <div className={s.issueChips}>
                {inlineIssues.map((i) => (
                  <button key={i.id} type="button" className={s.issueChip} onClick={() => jumpTo(i)} title="Alana git">
                    {i.message}
                  </button>
                ))}
              </div>
              {issues.length > inlineIssues.length && (
                <button type="button" className={s.moreBtn} onClick={() => setIssuesOpen((o) => !o)}>
                  +{issues.length - inlineIssues.length} daha
                </button>
              )}
            </>
          ) : (
            <span className={s.readyText}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 6 9 17l-5-5" />
              </svg>
              Gönderime hazır
            </span>
          )}

          {issuesOpen && issues.length > 0 && (
            <div className={s.issuesList}>
              <div className={s.issuesTitle}>Şu alanları doldurmadınız</div>
              {issues.map((i) => (
                <button key={i.id} type="button" className={s.issueItem} onClick={() => jumpTo(i)}>
                  {i.message}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className={s.footerRight}>
          <span className={s.saveState}>
            {busy === "save" ? "Kaydediliyor…" : dirty ? "Kaydedilmemiş değişiklikler" : `Kaydedildi · ${formatDateTime(savedAt)}`}
          </span>
          <button type="button" className={cx(ui.btn, s.hideMobile)} disabled title="Sonraki aşamada (My Listings)">
            Add to My Listings
          </button>
          <button type="button" className={cx(ui.btnPrimary, !dirty && s.quiet)} onClick={save} disabled={Boolean(busy)}>
            {busy === "save" ? "Kaydediliyor…" : "Save draft"}
          </button>
        </div>
      </div>

      {mapTarget !== undefined && modalMap && (
        <MapSelectModal
          mapData={modalMap}
          draft={draft}
          initialTarget={mapTarget}
          onUpdateCategory={updateCategory}
          onClose={() => setMapTarget(undefined)}
        />
      )}

      {copyOpen && (
        <NewTemplateModal
          mode="copy"
          source={{ id: templateId, name: draft.name, broker: draft.broker }}
          onClose={() => setCopyOpen(false)}
          onCreated={(t, unmatched) => {
            setCopyOpen(false);
            onOpenTemplate(t.id, unmatched);
          }}
        />
      )}
    </div>
  );
}

/** Date to ship: projedeki tek tarih seçici (SingleDatePopover); etkinlik gününden sonrası seçilemez */
function ShipDateField({ value, max, invalid, onChange }) {
  const [rect, setRect] = useState(null);

  useEffect(() => {
    if (!rect) return undefined;
    const close = () => setRect(null);
    const main = document.querySelector("main");
    main?.addEventListener("scroll", close, { passive: true });
    window.addEventListener("resize", close);
    return () => {
      main?.removeEventListener("scroll", close);
      window.removeEventListener("resize", close);
    };
  }, [rect]);

  return (
    <div className={s.shipField}>
      <span className={s.shipLabel}>Date to ship</span>
      <button
        type="button"
        className={cx(s.dateBtn, rect && s.dateBtnOpen, invalid && ui.invalid)}
        onClick={(e) => setRect(rect ? null : e.currentTarget.getBoundingClientRect())}
      >
        <span>{value ? formatDate(value, { weekday: false }) : "Seçin"}</span>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <path d="M16 2v4M8 2v4M3 10h18" />
        </svg>
      </button>
      <AnchoredPopover rect={rect} estimatedHeight={420} zIndex={60}>
        <SingleDatePopover title="Date to ship" value={value} max={max} onChange={onChange} onClose={() => setRect(null)} />
      </AnchoredPopover>
    </div>
  );
}
