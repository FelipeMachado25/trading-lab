"use client";

import { useEffect, useRef, useState } from "react";
import { ColorType, LineSeries, createChart, type Time } from "lightweight-charts";
import type { JournalOverview, JournalPoint } from "@/lib/lab/journal";
import { GLOSSARY } from "@/lib/lab/learn";

const pct = (x: number | null | undefined, signed = true) =>
  x == null || !Number.isFinite(x) ? "—" : `${signed && x >= 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x * 100).toFixed(2)}%`;
const pts = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(2)} pts`;
const date = (iso: string) => new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function JournalTab() {
  const [data, setData] = useState<JournalOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ run: number; strategy: string; label: string } | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/trading/journal", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("Could not load the journal"))))
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, []);

  if (error) return <p className="text-sm text-warn">{error}</p>;
  if (!data) return <p className="text-sm text-muted">Loading journal…</p>;

  return (
    <div className="grid gap-4">
      <section className="rounded-2xl border border-border bg-surface p-3 text-[12.5px] leading-relaxed text-muted md:p-4">
        <p>
          After each tournament, the journal follows every strategy <b className="text-foreground">day by day on new real data</b>, as if you had started
          it that day. It compares what its backtest <b className="text-foreground">promised</b> for those days with what it <b className="text-foreground">actually did</b>.
          The gap is the <span title={GLOSSARY.degradation.long} className="cursor-help underline decoration-dotted underline-offset-2">degradation</span>: strategies that
          promise a lot and don’t deliver lose points in later tournaments.
        </p>
        <p className="mt-2 font-mono text-[11px]">
          {data.lastJob
            ? `Last daily job: ${date(data.lastJob.day)} · ${data.lastJob.ok ? "ok" : data.lastJob.ok === false ? "failed" : "running"}`
            : "The daily job hasn't run yet. It runs Monday to Friday after the US close (22:15 UTC on Vercel, or npm run daily at home)."}
        </p>
      </section>

      {data.strategies.length > 0 && (
        <section className="overflow-x-auto rounded-2xl border border-border bg-surface p-3 md:p-4">
          <h3 className="mb-2 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Degradation by strategy</h3>
          <table className="w-full min-w-[560px] font-mono text-[12px]">
            <thead className="text-left text-[10px] text-muted">
              <tr><th className="py-1 font-normal">Strategy</th><th className="font-normal">Tournaments tracked</th><th className="font-normal">Avg degradation</th><th className="font-normal">Trend</th><th className="font-normal">Penalty</th></tr>
            </thead>
            <tbody>
              {data.strategies.map((s) => (
                <tr key={s.strategy} className="border-t border-border">
                  <td className="py-1.5 text-foreground">{s.label}</td>
                  <td>{s.runs}</td>
                  <td className={s.avgDegradation > 0 ? "text-[#ff5c5c]" : "text-accent"}>{pts(s.avgDegradation)}</td>
                  <td className="text-muted">{trend(s.trend)}</td>
                  <td>{s.penalty ? `−${s.penalty.toString()} points` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-muted">Only tournaments with at least 5 tracked market days count. Positive = did worse than promised.</p>
        </section>
      )}

      {data.runs.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted">
          Nothing tracked yet. It fills from the first market day after a tournament: run one in the Lab and come back after the next daily job.
        </section>
      ) : (
        data.runs.map((run) => (
          <section key={run.id} className="overflow-x-auto rounded-2xl border border-border bg-surface p-3 md:p-4">
            <h3 className="mb-2 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
              Tournament of {date(run.createdAt)} · tracked since the close of {date(run.to)}
            </h3>
            <table className="w-full min-w-[620px] font-mono text-[12px]">
              <thead className="text-left text-[10px] text-muted">
                <tr><th className="py-1 font-normal">Strategy</th><th className="font-normal">Days</th><th className="font-normal">Promised</th><th className="font-normal">Real</th><th className="font-normal">Degradation</th><th /></tr>
              </thead>
              <tbody>
                {run.entries.map((e) => {
                  const isOpen = open?.run === run.id && open.strategy === e.strategy;
                  return (
                    <tr key={e.strategy} className="border-t border-border">
                      <td className="py-1.5 text-foreground">{e.label}{e.adopted ? <span className="ml-2 text-[10px] text-accent">adopted</span> : null}</td>
                      <td>{e.days}</td>
                      <td>{pct(e.promised)}</td>
                      <td className={e.real >= 0 ? "text-accent" : "text-[#ff5c5c]"}>{pct(e.real)}</td>
                      <td className={e.degradation > 0 ? "text-[#ff5c5c]" : "text-accent"}>{pts(e.degradation)}</td>
                      <td className="text-right">
                        <button onClick={() => setOpen(isOpen ? null : { run: run.id, strategy: e.strategy, label: e.label })} className="text-[11px] text-muted hover:text-foreground">
                          {isOpen ? "Hide" : "Day by day"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {open?.run === run.id && <SeriesChart key={open.strategy} run={run.id} strategy={open.strategy} label={open.label} />}
          </section>
        ))
      )}
    </div>
  );
}

function trend(values: number[]): string {
  if (values.length < 2) return "—";
  const d = values.at(-1)! - values.at(-2)!;
  return Math.abs(d) < 0.001 ? "stable" : d > 0 ? "worse ↑" : "better ↓";
}

function SeriesChart({ run, strategy, label }: { run: number; strategy: string; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [points, setPoints] = useState<JournalPoint[] | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/trading/journal?run=${run}&strategy=${encodeURIComponent(strategy)}`, { cache: "no-store" })
      .then((r) => r.json()).then((d) => live && setPoints(d.points ?? [])).catch(() => live && setPoints([]));
    return () => { live = false; };
  }, [run, strategy]);

  useEffect(() => {
    if (!box.current || !points?.length) return;
    const chart = createChart(box.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "#0f0f0f" }, textColor: "#8a8a8a", attributionLogo: true },
      grid: { vertLines: { color: "#161616" }, horzLines: { color: "#161616" } },
      rightPriceScale: { borderColor: "#1c1c1c" },
      timeScale: { borderColor: "#1c1c1c" },
    });
    const fmt = { type: "custom" as const, formatter: (x: number) => `${x.toFixed(2)}%` };
    const s = (color: string, style = 0) => chart.addSeries(LineSeries, { color, lineWidth: 2, lineStyle: style, priceFormat: fmt });
    s("#6b6b6b", 2).setData(points.map((p) => ({ time: p.day as Time, value: p.promised * 100 })));
    s("#c8f135").setData(points.map((p) => ({ time: p.day as Time, value: p.real * 100 })));
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [points]);

  return (
    <div className="mt-3">
      <div className="mb-1 flex items-center gap-3 font-mono text-[10px]">
        <span className="text-accent">— {label}: real</span>
        <span className="text-[#6b6b6b]">- - promised by the backtest</span>
      </div>
      {points && points.length === 0 ? <p className="text-sm text-muted">No data.</p> : <div ref={box} className="h-[220px] w-full" />}
    </div>
  );
}
