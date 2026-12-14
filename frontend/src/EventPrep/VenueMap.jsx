import { useLayoutEffect, useMemo, useRef, useState } from "react";
import s from "./VenueMap.module.css";

/**
 * Mekan haritası (sayfaya gömülü SVG). SVG backend'de temizlenir (script / olay / dış bağlantı yok)
 * ve stilleri `.ep-map` altına alınır (src/eventPrep/maps.js + mapIndex.js).
 * Şekil durumları `views` ile verilir (mapState.shapeViews); tıklama `onShapeClick(shapeId, event)`.
 */
export default function VenueMap({ svg, views, onShapeClick, className, fit = "width" }) {
  const ref = useRef(null);
  const [tip, setTip] = useState(null);
  // React 19 bu nesneyi kimliğiyle karşılaştırır: her render'da yeni nesne → SVG yeniden yazılır, renkler kaybolur
  const html = useMemo(() => ({ __html: svg }), [svg]);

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

  const shapeAt = (target) => target.closest?.("[data-section]");

  return (
    <div className={`${s.wrap} ${className || ""}`}>
      <div
        ref={ref}
        className={`ep-map ${s.map} ${fit === "contain" ? s.contain : ""}`}
        dangerouslySetInnerHTML={html}
        onClick={(e) => {
          const el = shapeAt(e.target);
          const id = el?.getAttribute("data-section");
          if (id && views?.get(id)?.clickable) onShapeClick?.(id, e);
        }}
        onMouseMove={(e) => {
          const el = shapeAt(e.target);
          const label = el && views?.get(el.getAttribute("data-section"))?.label;
          setTip(label ? { x: e.clientX, y: e.clientY, label } : null);
        }}
        onMouseLeave={() => setTip(null)}
      />
      {tip && (
        <div className={s.tip} style={{ left: tip.x + 14, top: tip.y + 14 }}>
          {tip.label}
        </div>
      )}
    </div>
  );
}
