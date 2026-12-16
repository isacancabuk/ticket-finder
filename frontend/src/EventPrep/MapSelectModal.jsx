import { useEffect, useMemo, useRef, useState } from "react";
import VenueMap from "./VenueMap";
import { SectionPills } from "./CategoryBlock";
import { newGroup } from "./prepUtils";
import { groupPrices, priceRows } from "./mapPrices";
import { EXCLUDED, EXCLUDED_COLOR, assignSections, groupColors, ownerLabel, ownersOf, shapeViews } from "./mapState";
import ui from "./EventPrepPage.module.css";
import s from "./MapSelectModal.module.css";

const cx = (...c) => c.filter(Boolean).join(" ");

/**
 * Haritadan blok seçimi (tam ekran). Solda harita, sağda kategorilerin grupları + Satılmayacak.
 * Aktif grubun kategorisi dışındaki bloklar soluk ve tıklanamaz. Değişiklikler doğrudan taslağa yazılır
 * (bloklar listesiyle aynı veri); kaydetmek için editördeki Save draft.
 */
export default function MapSelectModal({ mapData, draft, initialTarget, onUpdateCategory, onClose }) {
  const [target, setTarget] = useState(initialTarget || null); // null: genel görünüm (bütün fiyatlar)
  const [cand, setCand] = useState(null); // { shapeId, x, y }
  const candRef = useRef(null);

  const views = useMemo(() => shapeViews(mapData.shapes, draft, target), [mapData.shapes, draft, target]);
  const colors = useMemo(() => groupColors(draft), [draft]);
  const shapeById = useMemo(() => new Map(mapData.shapes.map((x) => [x.id, x])), [mapData.shapes]);
  const activeCat = target ? draft.categories.find((c) => c.id === target.categoryId) : null;
  const targetSections = activeCat ? sectionsOfTarget(activeCat, target.key) : [];

  // Hedef grup silinmişse hedefi bırak
  useEffect(() => {
    if (target && !activeCat) setTarget(null);
    else if (target && target.key !== EXCLUDED && !activeCat.groups.some((g) => g.key === target.key)) setTarget(null);
  }, [target, activeCat]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (cand) setCand(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cand, onClose]);

  useEffect(() => {
    if (!cand) return undefined;
    const close = (e) => candRef.current && !candRef.current.contains(e.target) && setCand(null);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [cand]);

  const assign = (names, key) => onUpdateCategory(target.categoryId)((c) => assignSections(c, names, key));

  function clickShape(shapeId, e) {
    const sh = shapeById.get(shapeId);
    if (!sh || !activeCat) return;
    if (sh.kind === "candidates") {
      setCand({ shapeId, x: e.clientX, y: e.clientY });
      return;
    }
    const own = ownersOf(activeCat);
    const allMine = sh.sections.every((n) => own.get(n) === target.key);
    assign(sh.sections, allMine ? null : target.key);
  }

  const candShape = cand && shapeById.get(cand.shapeId);
  const candOwners = activeCat ? ownersOf(activeCat) : new Map();
  const noShape = activeCat ? mapData.noShape.find((x) => x.category === activeCat.tixstockName)?.sections || [] : [];
  const noShapeSet = new Set(noShape);

  return (
    <div className={s.overlay} role="dialog" aria-modal="true" aria-label="Haritadan blok seç">
      <div className={s.panel}>
        <div className={s.head}>
          <div className={s.headText}>
            <span className={s.title}>Haritadan blok seç</span>
            <span className={s.hint}>
              {activeCat
                ? `${activeCat.ourName || activeCat.tixstockName} · ${target.key === EXCLUDED ? "Satılmayacak" : ownerLabel(activeCat, target.key)} — bloklara tıklayın`
                : "Bütün fiyatlar gösteriliyor; blok seçmek için sağdan bir grup seçin"}
            </span>
          </div>
          <div className={s.legend}>
            <span><i style={{ background: "#6d28d9" }} />Seçili grup</span>
            <span><i style={{ background: GROUP_SWATCH }} />Başka grup</span>
            <span><i style={{ background: EXCLUDED_COLOR }} />Satılmayacak</span>
            <span><i className={s.emptySwatch} />Boş</span>
          </div>
          <button type="button" className={ui.btnPrimary} onClick={onClose}>Bitti</button>
        </div>

        <div className={s.body}>
          <div className={s.mapArea}>
            <VenueMap svg={mapData.svg} views={views} onShapeClick={clickShape} fit="contain" />
          </div>

          <aside className={s.side}>
            {draft.categories.map((c) => {
              const own = ownersOf(c);
              const activeHere = target?.categoryId === c.id;
              return (
                <div key={c.id} className={cx(s.cat, activeHere && s.catActive)}>
                  <div className={s.catHead}>
                    <span className={s.catName}>{c.ourName || c.tixstockName}</span>
                    {c.ourName && <span className={s.catSub}>{c.tixstockName}</span>}
                  </div>
                  {c.groups.map((g) => (
                    <TargetRow
                      key={g.key}
                      color={colors.get(g.key)}
                      name={g.name || "Adsız grup"}
                      prices={priceRows(groupPrices(g))}
                      count={g.sections.length}
                      active={activeHere && target.key === g.key}
                      onClick={() => setTarget(activeHere && target.key === g.key ? null : { categoryId: c.id, key: g.key })}
                    />
                  ))}
                  <TargetRow
                    color={EXCLUDED_COLOR}
                    name="Satılmayacak"
                    muted
                    count={[...own.values()].filter((k) => k === EXCLUDED).length}
                    active={activeHere && target.key === EXCLUDED}
                    onClick={() => setTarget(activeHere && target.key === EXCLUDED ? null : { categoryId: c.id, key: EXCLUDED })}
                  />
                  <button
                    type="button"
                    className={s.addGroup}
                    onClick={() => {
                      const g = newGroup(c.isFloor);
                      onUpdateCategory(c.id)((cat) => { cat.groups.push(g); });
                      setTarget({ categoryId: c.id, key: g.key });
                    }}
                  >
                    + Yeni grup
                  </button>

                  {activeHere && noShape.length > 0 && (
                    <div className={s.noShape}>
                      <span className={s.noShapeTitle}>Haritada olmayan bloklar</span>
                      <SectionPills
                        sections={noShape}
                        selected={targetSections.filter((n) => noShapeSet.has(n))}
                        takenBy={takenByOthers(c, target.key, noShape)}
                        onToggle={(n) => assign([n], targetSections.includes(n) ? null : target.key)}
                        onSetMany={(list) => {
                          const want = new Set(list);
                          const add = list.filter((n) => !targetSections.includes(n));
                          const drop = targetSections.filter((n) => noShapeSet.has(n) && !want.has(n));
                          onUpdateCategory(c.id)((cat) => {
                            if (drop.length) assignSections(cat, drop, null);
                            if (add.length) assignSections(cat, add, target.key);
                          });
                        }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </aside>
        </div>
      </div>

      {candShape && (
        <div ref={candRef} className={s.cand} style={candPosition(cand)}>
          <div className={s.candTitle}>Bu şekle düşen bloklar</div>
          <div className={s.candList}>
            {candShape.sections.map((n) => {
              const owner = candOwners.get(n);
              const mine = owner === target?.key;
              return (
                <label key={n} className={s.candItem}>
                  <input type="checkbox" checked={mine} onChange={() => assign([n], mine ? null : target.key)} />
                  <span className={s.candName}>{n}</span>
                  {owner && !mine && <span className={s.candOwner}>{ownerLabel(activeCat, owner)}</span>}
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

const GROUP_SWATCH = "linear-gradient(90deg, #0ea5e9 0 33%, #f59e0b 33% 66%, #10b981 66%)";

function TargetRow({ color, name, prices, count, active, muted, onClick }) {
  return (
    <button type="button" className={cx(s.target, active && s.targetActive, muted && s.targetMuted)} onClick={onClick} aria-pressed={active}>
      <i className={s.dot} style={{ background: active ? "#6d28d9" : color }} />
      <span className={s.targetText}>
        <span className={s.targetName}>{name}</span>
        {prices && (
          <span className={s.targetPrices}>
            {prices.map((p) => <span key={p.qty}>{p.qty} <b>{p.text}</b></span>)}
            {!prices.length && "Fiyat girilmedi"}
          </span>
        )}
      </span>
      <span className={s.targetCount}>{count} blok</span>
    </button>
  );
}

function sectionsOfTarget(category, key) {
  if (key === EXCLUDED) return category.excluded;
  return category.groups.find((g) => g.key === key)?.sections || [];
}

/** Listede: başka grupta olan bloklar pasif (taşımak için haritayı ya da o grubu kullanın) */
function takenByOthers(category, key, names) {
  const own = ownersOf(category);
  const m = new Map();
  for (const n of names) {
    const k = own.get(n);
    if (k && k !== key) m.set(n, ownerLabel(category, k));
  }
  return m;
}

function candPosition({ x, y }) {
  const w = 320;
  const h = 360;
  return {
    left: Math.max(12, Math.min(x + 8, window.innerWidth - w - 12)),
    top: Math.max(12, Math.min(y + 8, window.innerHeight - h - 12)),
    width: w,
  };
}
