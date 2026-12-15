"use client";

import { useEffect, useRef } from "react";
import { ColorType, LineSeries, createChart, type Time } from "lightweight-charts";

export function EquityChart({ points }: { points: { ts: string; equity: number; spy: number }[] }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current || !points.length) return;
    const chart = createChart(box.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "#0f0f0f" }, textColor: "#8a8a8a", attributionLogo: true },
      grid: { vertLines: { color: "#161616" }, horzLines: { color: "#161616" } },
      rightPriceScale: { borderColor: "#1c1c1c" },
      timeScale: { borderColor: "#1c1c1c" },
    });
    const t = (ts: string) => ts.slice(0, 10) as Time;
    chart.addSeries(LineSeries, { color: "#c8f135", lineWidth: 2, title: "Portfolio" }).setData(points.map((p) => ({ time: t(p.ts), value: p.equity })));
    chart.addSeries(LineSeries, { color: "#6b6b6b", lineWidth: 1, lineStyle: 2, title: "SPY" }).setData(points.map((p) => ({ time: t(p.ts), value: p.spy })));
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [points]);
  return <div ref={box} className="h-[260px] w-full" />;
}
