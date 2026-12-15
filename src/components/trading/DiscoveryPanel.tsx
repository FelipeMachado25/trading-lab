"use client";

import { useEffect, useRef, useState } from "react";
import { ColorType, LineSeries, createChart, type Time } from "lightweight-charts";
import type { DiscoveryOverview, SignalRow, SignalStatus, WorkflowStatus } from "@/lib/agent/discovery";
import { rebase } from "@/lib/agent/discoveryView";
import { Answer } from "./Markdown";

type Data = DiscoveryOverview & { workflow: WorkflowStatus | null; canDispatch: boolean };

const pct = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? "—" : `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(1)}%`);
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const STATUS: Record<SignalStatus, { title: string; help: string; cls: string }> = {
  active: { title: "Active", help: "Passed 20 days of live trial. They share the capital with Mean-CVaR every Friday.", cls: "text-accent" },
  testing: { title: "In trial", help: "They trade 5% of the agent's portfolio for at least 20 market days.", cls: "text-[#9cd0ff]" },
  candidate: { title: "Candidates", help: "Passed walk-forward and the holdout year. They start the trial the next day if there is room (max 5).", cls: "text-[#e8e8e8]" },
  retired: { title: "Retired", help: "They don't come back. They stay here with the reason so the agent learns.", cls: "text-muted" },
};

export function DiscoveryPanel() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [mine, setMine] = useState<{ ts: string; equity: number }[]>([]);

  const load = () =>
    fetch("/api/trading/agent/discovery", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("Could not load the discovery engine."))))
      .then((d: Data) => { setData(d); setError(null); })
      .catch((e) => setError(e.message));

  useEffect(() => {
    let live = true;
    fetch("/api/trading/agent/discovery", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("Could not load the discovery engine."))))
      .then((d: Data) => live && setData(d))
      .catch((e) => live && setError(e.message));
    fetch("/api/trading/paper/account?curve=1", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => live && d?.curve && setMine(d.curve))
      .catch(() => null);
    return () => { live = false; };
  }, []);

  async function launch() {
    setMsg("Starting…");
    const r = await fetch("/api/trading/agent/discovery", { method: "POST" });
    const body = await r.json().catch(() => ({}));
    setMsg(r.ok ? "Started. GitHub takes a few seconds to begin; a run takes a few minutes." : body.error ?? "Could not start it.");
    setTimeout(() => load(), 6_000);
  }

  if (error) return <p className="text-sm text-warn">{error}</p>;
  if (!data) return <p className="text-sm text-muted">Loading discovery engine…</p>;

  const wf = data.workflow;
  const running = wf && (wf.status === "queued" || wf.status === "in_progress");
  const run = data.lastRun;
  const byStatus = (s: SignalStatus) => data.signals.filter((x) => x.status === s);

  return (
    <div className="grid gap-4">
      <section className="rounded-2xl border border-border bg-surface p-3 text-[12.5px] leading-relaxed text-muted md:p-4">
        <p>
          Every market day, after the close, an agent plays on its own <b className="text-foreground">in its own simulated portfolio</b>
          {data.startingCash ? ` ($${data.startingCash.toLocaleString("en-US")})` : ""}: it proposes signals, validates them without looking at the last year (kept for the
          final exam), trials the ones that pass, promotes those that beat SPY and retires those that degrade. Your portfolio is never touched.
        </p>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px]">
          <span>Signals tested: <b className="text-foreground">{data.counters.tested}</b></span>
          <span>Accepted: <b className="text-foreground">{data.counters.accepted}</b></span>
          <span>In trial: <b className="text-foreground">{data.counters.testing}</b></span>
          <span>Active: <b className="text-accent">{data.counters.active}</b></span>
          <span>Retired: <b className="text-foreground">{data.counters.retired}</b></span>
        </div>
      </section>

      <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface p-3 md:p-4">
        <button onClick={launch} disabled={!data.canDispatch || !!running} className="rounded-lg bg-accent px-4 py-1.5 font-mono text-[12px] font-semibold text-black disabled:opacity-40">
          Run discovery
        </button>
        <span className="font-mono text-[11px] text-muted">
          {!data.canDispatch ? "No GITHUB_DISPATCH_TOKEN: run it at home with npm run discovery, or on the GitHub schedule (Mon–Fri, 23:30 UTC)."
            : wf ? <>GitHub Actions: {running ? "running" : wf.conclusion === "success" ? "last run ok" : wf.conclusion ?? wf.status} · {when(wf.createdAt)} · <a className="underline" href={wf.url} target="_blank" rel="noopener noreferrer">view</a></>
              : "Not run on GitHub Actions yet."}
        </span>
        {msg && <p className="w-full text-[12px] text-accent">{msg}</p>}
      </section>

      {run ? (
        <section className="rounded-2xl border border-border bg-surface p-3 md:p-4">
          <h3 className="mb-2 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
            Last run · data of {run.day} · {run.trigger === "manual" ? "started by hand" : run.trigger === "daily" ? "started by the daily job" : "scheduled"} · {run.ok ? "ok" : run.ok === false ? "failed" : "running"} · {run.requests} requests
          </h3>
          {run.note ? <Answer text={run.note} sources={[]} /> : <p className="text-[12.5px] text-muted">{run.summary.ai && run.summary.ai !== "ok" ? run.summary.ai : "No summary from the agent."}</p>}
          {run.summary.error && <p className="mt-2 text-[12px] text-warn">Error: {run.summary.error}</p>}
          {!!run.summary.tested?.length && (
            <details className="mt-3">
              <summary className="cursor-pointer text-[12px] text-muted">What it tested ({run.summary.tested.length})</summary>
              <ul className="mt-2 grid gap-1.5 text-[12px]">
                {run.summary.tested.map((t, i) => (
                  <li key={i}><span className={t.accepted ? "text-accent" : "text-[#d4d4d4]"}>{t.accepted ? "✓" : "✗"} {t.signal}</span> <span className="text-muted">· {t.reason}</span></li>
                ))}
              </ul>
            </details>
          )}
          {!!run.summary.events?.length && (
            <ul className="mt-3 grid gap-1 text-[12px] text-[#d4d4d4]">
              {run.summary.events.map((e, i) => <li key={i}>→ <b>{e.signal}</b>: {e.from} → {e.to}. <span className="text-muted">{e.reason}</span></li>)}
            </ul>
          )}
        </section>
      ) : (
        <section className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted">The engine hasn’t run yet.</section>
      )}

      {data.agentCurve.length > 1 && <Curves data={data} mine={mine} />}

      {(["active", "testing", "candidate", "retired"] as const).map((s) => {
        const rows = byStatus(s);
        if (!rows.length) return null;
        return (
          <section key={s} className="overflow-x-auto rounded-2xl border border-border bg-surface p-3 md:p-4">
            <h3 className={`font-mono text-[10px] uppercase tracking-[0.18em] ${STATUS[s].cls}`}>{STATUS[s].title} ({rows.length})</h3>
            <p className="mb-2 mt-1 text-[11.5px] text-muted">{STATUS[s].help}</p>
            <div className="grid gap-2">{rows.map((r) => <SignalCard key={r.id} s={r} />)}</div>
          </section>
        );
      })}
    </div>
  );
}

function SignalCard({ s }: { s: SignalRow }) {
  const m = s.metrics, l = s.live;
  return (
    <details className="rounded-xl border border-border bg-background/40 px-3 py-2">
      <summary className="cursor-pointer text-[12.5px]">
        <b className="text-foreground">{s.label}</b>
        {s.parentId && <span className="ml-2 font-mono text-[10px] text-muted">variation of #{s.parentId}</span>}
        {l.days ? <span className="ml-2 font-mono text-[11px] text-muted">{l.days} days · {pct(l.ret)} vs SPY {pct(l.spyRet)}</span> : null}
        <span className="mt-0.5 block text-[11.5px] text-muted">{s.reason}</span>
      </summary>
      {s.spec.idea && <p className="mt-2 text-[12.5px] leading-relaxed text-[#cfcfcf]">{s.spec.idea}</p>}
      <div className="mt-1.5 break-words font-mono text-[11.5px] text-muted">
        <p><span className="text-foreground">entry:</span> {s.spec.entry}</p>
        <p><span className="text-foreground">exit:</span> {s.spec.exit || "when the entry stops being true"}</p>
        <p><span className="text-foreground">parameters:</span> {Object.entries(s.params).map(([k, v]) => `${k}=${v}`).join(", ") || "—"}</p>
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-[11.5px] md:grid-cols-4">
        <Stat t="Walk-forward" v={`${pct(m.walkForward?.totalReturn)} vs ${pct(m.spyWalkForward)}`} />
        <Stat t="Holdout year" v={`${pct(m.holdout?.totalReturn)} vs ${pct(m.spyHoldout)}`} />
        <Stat t="Sharpe WF" v={m.walkForward ? m.walkForward.sharpe.toFixed(2) : "—"} />
        <Stat t="IC / Rank IC" v={m.ic?.ic != null ? `${m.ic.ic.toFixed(3)} / ${m.ic.rankIc?.toFixed(3)}` : "—"} />
        {l.start && <Stat t="Live since" v={l.start} />}
        {l.start && <Stat t="Degradation" v={pct(l.degradation)} />}
        {l.start && <Stat t="Live drawdown" v={pct(l.drawdown == null ? null : -l.drawdown)} />}
      </dl>
    </details>
  );
}

function Stat({ t, v }: { t: string; v: string }) {
  return <div><dt className="text-[10px] text-muted">{t}</dt><dd className="text-[#d4d4d4]">{v}</dd></div>;
}

function Curves({ data, mine }: { data: Data; mine: { ts: string; equity: number }[] }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current) return;
    const from = data.agentCurve[0].day;
    const lines = [
      { color: "#c8f135", pts: rebase(data.agentCurve, (p) => p.day, (p) => p.equity, from) },
      { color: "#8a8a8a", pts: rebase(data.spyCurve, (p) => p.day, (p) => p.close, from), style: 2 },
      { color: "#5ab0ff", pts: rebase(mine, (p) => p.ts.slice(0, 10), (p) => p.equity, from) },
    ];
    const chart = createChart(box.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "#0f0f0f" }, textColor: "#8a8a8a", attributionLogo: true },
      grid: { vertLines: { color: "#161616" }, horzLines: { color: "#161616" } },
      rightPriceScale: { borderColor: "#1c1c1c" }, timeScale: { borderColor: "#1c1c1c" },
    });
    for (const l of lines) {
      if (l.pts.length < 2) continue;
      chart.addSeries(LineSeries, { color: l.color, lineWidth: 2, lineStyle: l.style ?? 0, priceFormat: { type: "custom", formatter: (x: number) => `${x.toFixed(2)}%` } })
        .setData(l.pts.map((p) => ({ time: p.day as Time, value: p.pct * 100 })));
    }
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [data, mine]);
  return (
    <section className="rounded-2xl border border-border bg-surface p-3 md:p-4">
      <div className="mb-1 flex flex-wrap gap-3 font-mono text-[10px]">
        <span className="text-accent">— agent’s portfolio</span>
        <span className="text-[#8a8a8a]">- - SPY</span>
        <span className="text-[#5ab0ff]">— your portfolio</span>
        <span className="text-muted">return since the agent’s first day</span>
      </div>
      <div ref={box} className="h-[240px] w-full" />
    </section>
  );
}
