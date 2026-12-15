"use client";

import { useEffect, useRef } from "react";
import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  LineSeries,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type SeriesMarker,
  type Time,
} from "lightweight-charts";
import type { BarsResponse } from "@/lib/trading/pyClient";

export interface TradeMarker { t: string | number; side: "buy" | "sell"; label?: string; kind?: "paper" | "backtest" }

const UP = "#c8f135";
const DOWN = "#ff5c5c";
const SMA_COLORS = { sma20: "#f5c518", sma50: "#00bcd4", sma200: "#9c7cff" } as const;

export function PriceChart({ data, markers = [] }: { data: BarsResponse; markers?: TradeMarker[] }) {
  const box = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);

  useEffect(() => {
    if (!box.current) return;
    const intraday = data.interval === "1h";
    const chart = createChart(box.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "#0f0f0f" },
        textColor: "#8a8a8a",
        fontFamily: "var(--font-mono-app), monospace",
        attributionLogo: true, // TradingView attribution (Apache 2.0 requirement)
        panes: { separatorColor: "#1c1c1c", separatorHoverColor: "#2a2a2a" },
      },
      grid: { vertLines: { color: "#161616" }, horzLines: { color: "#161616" } },
      rightPriceScale: { borderColor: "#1c1c1c" },
      timeScale: { borderColor: "#1c1c1c", timeVisible: intraday, secondsVisible: false },
      crosshair: { mode: 0 },
    });
    chartRef.current = chart;

    const t = (x: string | number) => x as Time;
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: UP, downColor: DOWN, borderVisible: false, wickUpColor: UP, wickDownColor: DOWN,
    });
    candles.setData(data.bars.map((b) => ({ time: t(b.t), open: b.o, high: b.h, low: b.l, close: b.c })));

    const vol = chart.addSeries(HistogramSeries, { priceFormat: { type: "volume" }, priceScaleId: "", lastValueVisible: false, priceLineVisible: false });
    vol.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    vol.setData(data.bars.map((b) => ({ time: t(b.t), value: b.v, color: b.c >= b.o ? "#c8f13533" : "#ff5c5c33" })));

    for (const key of ["sma20", "sma50", "sma200"] as const) {
      const line = chart.addSeries(LineSeries, { color: SMA_COLORS[key], lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      line.setData(data.bars.flatMap((b, i) => (data.indicators[key][i] == null ? [] : [{ time: t(b.t), value: data.indicators[key][i]! }])));
    }

    const rsi = chart.addSeries(LineSeries, { color: "#e8e8e8", lineWidth: 1, priceLineVisible: false }, 1);
    rsi.setData(data.bars.flatMap((b, i) => (data.indicators.rsi14[i] == null ? [] : [{ time: t(b.t), value: data.indicators.rsi14[i]! }])));
    for (const level of [70, 30]) rsi.createPriceLine({ price: level, color: "#444", lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
    chart.panes()[1]?.setHeight(90);

    if (markers.length) {
      const sorted = [...markers].sort((a, b) => String(a.t).localeCompare(String(b.t)));
      const m: SeriesMarker<Time>[] = sorted.map((x) => ({
        time: t(x.t),
        position: x.side === "buy" ? "belowBar" : "aboveBar",
        shape: x.side === "buy" ? "arrowUp" : "arrowDown",
        color: x.kind === "backtest" ? (x.side === "buy" ? "#5ab0ff" : "#ffb35a") : x.side === "buy" ? UP : DOWN,
        text: x.label,
      }));
      createSeriesMarkers(candles, m);
    }

    // Default view: last ~9 months of daily bars or ~2 weeks of hourly.
    const n = data.bars.length;
    const visible = intraday ? 100 : 190;
    if (n > visible) chart.timeScale().setVisibleLogicalRange({ from: n - visible, to: n + 2 });

    return () => {
      chart.remove();
      chartRef.current = null;
    };
  }, [data, markers]);

  return <div ref={box} className="h-[420px] w-full md:h-[520px]" />;
}
