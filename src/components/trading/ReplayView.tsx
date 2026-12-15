"use client";

import { useEffect, useRef, useState } from "react";
import { ColorType, LineSeries, PriceScaleMode, createChart, type Time } from "lightweight-charts";
import { getReplay, type ReplayResponse, type ReplayStrategy } from "@/lib/trading/pyClient";

/** Strategy replay: four strategies with $100,000 each over the discovery engine's walk-forward window.
 * Read-only: it never touches the manual paper portfolio. */

const COLORS: Record<ReplayStrategy["key"], { color: string; style?: number; width?: 1 | 2 }> = {
  spy: { color: "#e8e8e8", style: 2, width: 2 },
  watchlist: { color: "#5ab0ff", width: 2 },
  accepted: { color: "#c8f135", width: 2 },
  nearMiss: { color: "#f5a623", width: 2 },
};
const pct = (x: number, signed = true) => `${signed && x >= 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x * 100).toFixed(1)}%`;
const usd = (x: number) => `$${x.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function ReplayView() {
  const [data, setData] = useState<ReplayResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [log, setLog] = useState(false);

  useEffect(() => {
    let live = true;
    getReplay().then((d) => live && setData(d)).catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => { live = false; };
  }, []);
  // Deep link #table: only the label, the metrics table and the insights (for a screenshot or a quick read).
  const [tableOnly] = useState(() => typeof window !== "undefined" && window.location.hash === "#table");

  if (error) return <p className="rounded-2xl border border-warn/30 bg-warn/10 p-4 text-sm text-warn">Replay unavailable: {error}</p>;
  if (!data) return <p className="text-sm text-muted">Replaying four strategies over five years of data… (the first time takes up to a minute)</p>;

  return (
    <div className="grid gap-4">
      <section className="rounded-2xl border border-warn/30 bg-warn/10 px-3 py-2.5 md:px-4">
        <p className="font-mono text-[11px] text-warn">{data.label}</p>
        <p className="mt-1 text-[12px] leading-relaxed text-muted">
          {usd(data.capital)} each · {day(data.start)} → {day(data.end)} (the discovery engine’s walk-forward window, data as of {day(data.asOf)}) ·
          fee ${data.costs.feePerOrder.toFixed(2)} per order + {(data.costs.slippage * 100).toFixed(2)}% slippage · decisions at the close, fills at the next open ·
          total return (prices adjusted for dividends and splits). {data.method}
        </p>
      </section>

      {!tableOnly && <section className="rounded-2xl border border-border bg-surface p-3 md:p-4">
        <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1">
          <h3 className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Equity · {usd(data.capital)} start</h3>
          {data.strategies.map((s) => (
            <span key={s.key} className="font-mono text-[10px]" style={{ color: COLORS[s.key].color }}>{COLORS[s.key].style ? "- -" : "—"} {s.label}</span>
          ))}
          <div className="ml-auto flex rounded-lg border border-border p-0.5">
            {(["Linear", "Log"] as const).map((m) => (
              <button key={m} onClick={() => setLog(m === "Log")} className={`rounded-md px-2.5 py-1 font-mono text-[11px] ${(m === "Log") === log ? "bg-[#1f1f1f] text-foreground" : "text-muted"}`}>{m}</button>
            ))}
          </div>
        </div>
        <Lines strategies={data.strategies} field="equity" log={log} height="h-[300px]" />
        <h3 className="mb-1 mt-3 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Drawdown from peak</h3>
        <Lines strategies={data.strategies} field="drawdown" height="h-[160px]" />
      </section>}

      <section id="replay-table" className="overflow-x-auto rounded-2xl border border-border bg-surface p-3 md:p-4">
        <table className="w-full min-w-[820px] font-mono text-[12px]">
          <thead className="text-left text-[10px] text-muted">
            <tr>
              <th className="py-1 font-normal">Strategy</th><th className="font-normal">Total return</th><th className="font-normal">CAGR</th>
              <th className="font-normal">Max drawdown</th><th className="font-normal">Volatility</th><th className="font-normal">Sharpe</th>
              <th className="font-normal">Time invested</th><th className="font-normal">Orders</th><th className="font-normal">Fees + slippage</th>
            </tr>
          </thead>
          <tbody>
            {data.strategies.map((s) => {
              const m = s.metrics;
              return (
                <tr key={s.key} className="border-t border-border" title={s.description}>
                  <td className="py-1.5" style={{ color: COLORS[s.key].color }}>{s.label}</td>
                  <td className={m.totalReturn >= 0 ? "text-accent" : "text-[#ff5c5c]"}>{pct(m.totalReturn)}</td>
                  <td>{pct(m.cagr)}</td><td>{pct(-m.maxDrawdown)}</td><td>{pct(m.volatility, false)}</td><td>{m.sharpe.toFixed(2)}</td>
                  <td>{pct(m.timeInvested, false)}</td><td>{m.trades}</td>
                  <td>{usd(m.costs)} <span className="text-muted">({usd(m.fees)} + {usd(m.slippage)})</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="mt-2 text-[11px] text-[#bdbdbd]">{data.tableNote}</p>
        <p className="mt-1 text-[11px] text-muted">{data.footnote}</p>
        <p className="mt-1 text-[11px] text-muted">
          Sharpe with a 0% risk-free rate. Time invested = average share of equity in positions. Signals re-pick their parameters every 6 months,
          exactly as the engine validated them. Hover a row for its rules.
        </p>
      </section>

      <section className="rounded-2xl border border-border bg-surface p-3 md:p-4">
        <h3 className="mb-2 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Insights</h3>
        <ul className="grid gap-1.5 text-[12.5px] leading-relaxed text-[#d4d4d4]">
          {data.insights.map((x) => <li key={x}>· {x}</li>)}
        </ul>
      </section>
    </div>
  );
}

function Lines({ strategies, field, log = false, height }: { strategies: ReplayStrategy[]; field: "equity" | "drawdown"; log?: boolean; height: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current) return;
    const chart = createChart(box.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "#0f0f0f" }, textColor: "#8a8a8a", attributionLogo: true },
      grid: { vertLines: { color: "#161616" }, horzLines: { color: "#161616" } },
      rightPriceScale: { borderColor: "#1c1c1c", mode: log ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal },
      timeScale: { borderColor: "#1c1c1c" },
    });
    const fmt = field === "drawdown"
      ? { type: "custom" as const, formatter: (x: number) => `${(x * 100).toFixed(0)}%` }
      : { type: "custom" as const, formatter: (x: number) => `$${Math.round(x / 1000)}k` };
    for (const s of strategies) {
      const c = COLORS[s.key];
      chart.addSeries(LineSeries, { color: c.color, lineWidth: c.width ?? 1, lineStyle: c.style ?? 0, priceFormat: fmt, lastValueVisible: false, priceLineVisible: false })
        .setData(s[field].map(([d, v]) => ({ time: d as Time, value: v })));
    }
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [strategies, field, log]);
  return <div ref={box} className={`${height} w-full`} />;
}
