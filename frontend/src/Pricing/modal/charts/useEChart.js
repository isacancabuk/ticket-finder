import { useEffect, useRef, useState } from "react";
import * as echarts from "echarts/core";
import { LineChart, BarChart } from "echarts/charts";
import { GridComponent, TooltipComponent, DataZoomComponent, MarkLineComponent, MarkAreaComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";

echarts.use([LineChart, BarChart, GridComponent, TooltipComponent, DataZoomComponent, MarkLineComponent, MarkAreaComponent, CanvasRenderer]);

/**
 * ECharts örneğini bir div'e bağlar. `option` her değiştiğinde baştan uygulanır (notMerge);
 * kap boyutu değişince yeniden boyutlanır. `events`: { eventName: handler }.
 */
export function useEChart(option, events = {}) {
  const ref = useRef(null);
  const chartRef = useRef(null);
  const eventsRef = useRef(events);
  eventsRef.current = events;

  useEffect(() => {
    const chart = echarts.init(ref.current, null, { renderer: "canvas" });
    chartRef.current = chart;
    const names = ["datazoom"];
    names.forEach((name) => chart.on(name, (e) => eventsRef.current[name]?.(e, chart)));
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(ref.current);
    return () => {
      ro.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  // İlk çizim animasyonlu; sonraki güncellemeler (yenileme, odak, zaman) animasyonsuz, titreme olmasın
  const drawnRef = useRef(false);
  useEffect(() => {
    if (!chartRef.current || !option) return;
    chartRef.current.setOption(drawnRef.current ? { ...option, animation: false } : option, { notMerge: true, lazyUpdate: true });
    drawnRef.current = true;
  }, [option]);

  return ref;
}

/** Açık / koyu tema değişince yeniden çizim için anahtar (html[data-theme]) */
export function useThemeKey() {
  const [key, setKey] = useState(() => document.documentElement.getAttribute("data-theme") || "light");
  useEffect(() => {
    const mo = new MutationObserver(() => setKey(document.documentElement.getAttribute("data-theme") || "light"));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);
  return key;
}
