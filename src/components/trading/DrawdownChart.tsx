"use client";

import { useEffect, useRef } from "react";
import { AreaSeries, ColorType, createChart, type Time } from "lightweight-charts";

/** Drawdown (% below the running peak) of an equity curve. */
export function DrawdownChart({ equity }: { equity: [string, number][] }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current || !equity.length) return;
    const chart = createChart(box.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "#0f0f0f" }, textColor: "#8a8a8a", attributionLogo: true },
      grid: { vertLines: { color: "#161616" }, horzLines: { color: "#161616" } },
      rightPriceScale: { borderColor: "#1c1c1c" },
      timeScale: { borderColor: "#1c1c1c" },
    });
    let peak = -Infinity;
    const data = equity.map(([t, v]) => {
      peak = Math.max(peak, v);
      return { time: t as Time, value: (v / peak - 1) * 100 };
    });
    chart.addSeries(AreaSeries, {
      lineColor: "#ff5c5c", topColor: "rgba(255,92,92,0.05)", bottomColor: "rgba(255,92,92,0.35)", lineWidth: 1,
      priceFormat: { type: "custom", formatter: (x: number) => `${x.toFixed(1)} %` },
    }).setData(data);
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [equity]);
  return <div ref={box} className="h-[160px] w-full" />;
}
