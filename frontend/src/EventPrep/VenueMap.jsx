import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { drawPrices, measureBlocks } from "./mapPrices";
import s from "./VenueMap.module.css";

/**
 * Mekan haritası (sayfaya gömülü SVG). SVG backend'de temizlenir (script / olay / dış bağlantı yok)
 * ve stilleri `.ep-map` altına alınır (src/eventPrep/maps.js + mapIndex.js). Sayfada birden çok harita olabildiği
 * için (önceki / güncel) `.ep-map` burada her haritaya özel bir seçiciye çevrilir; yoksa bir haritanın
 * stili ötekine de uygulanır.
 * Şekil durumları ve fiyatları `views` ile verilir (mapState.shapeViews); tıklama `onShapeClick(shapeId, event)`.
 */
export default function VenueMap({ svg, views, onShapeClick, className, fit = "width" }) {
  const ref = useRef(null);
  const blocksRef = useRef({ svg: null, blocks: [] });
  const [tip, setTip] = useState(null);
  const [size, setSize] = useState(0);
  // React 19 bu nesneyi kimliğiyle karşılaştırır: her render'da yeni nesne → SVG yeniden yazılır, renkler kaybolur
  const scope = `m${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const html = useMemo(
    () => ({ __html: String(svg).replace(/(<style[^>]*>)([\s\S]*?)(<\/style\s*>)/gi, (_m, a, css, b) => a + css.replaceAll(".ep-map ", `[data-ep-scope="${scope}"] `) + b) }),
    [svg, scope]
  );

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    for (const el of root.querySelectorAll("[data-section]")) {
      const v = views?.get(el.getAttribute("data-section"));
      el.setAttribute("data-ep", v?.state || "none");
      el.style.setProperty("--ep-c", v?.color || "");
      el.toggleAttribute("data-ep-off", Boolean(v?.off));
      el.toggleAttribute("data-ep-click", Boolean(v?.clickable));
    }
  }, [svg, views]);

  // Fiyat yazıları ekrandaki ölçeğe göre boyutlanır: harita boyutu değişince yeniden çizilir
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize(Math.round(e.contentRect.width + e.contentRect.height)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || !size) return;
    if (blocksRef.current.svg !== svg) blocksRef.current = { svg, blocks: measureBlocks(root) };
    drawPrices(root, blocksRef.current.blocks, views);
  }, [svg, views, size]);

  const shapeAt = (target) => target.closest?.("[data-section]");

  return (
    <div className={`${s.wrap} ${className || ""}`}>
      <div
        ref={ref}
        className={`ep-map ${s.map} ${fit === "contain" ? s.contain : ""}`}
        data-ep-scope={scope}
        dangerouslySetInnerHTML={html}
        onClick={(e) => {
          const el = shapeAt(e.target);
          const id = el?.getAttribute("data-section");
          if (id && views?.get(id)?.clickable) onShapeClick?.(id, e);
        }}
        onMouseMove={(e) => {
          const el = shapeAt(e.target);
          const v = el && views?.get(el.getAttribute("data-section"));
          setTip(v?.label ? { x: e.clientX, y: e.clientY, label: v.label, prices: v.priceInfo } : null);
        }}
        onMouseLeave={() => setTip(null)}
      />
      {tip && (
        <div className={s.tip} style={{ left: tip.x + 14, top: tip.y + 14 }}>
          {tip.label}
          {tip.prices?.map((p, i) => (
            <div key={i} className={s.tipPrices}>
              {p.name && <span className={s.tipGroup}>{p.name}</span>}
              {p.rows.map((r) => (
                <Fragment key={r.qty}>
                  <span className={s.tipQty}>{r.qty}</span>
                  <span className={s.tipPrice}>{r.text}</span>
                </Fragment>
              ))}
              {!p.rows.length && <span className={s.tipGroup}>Fiyat girilmedi</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
