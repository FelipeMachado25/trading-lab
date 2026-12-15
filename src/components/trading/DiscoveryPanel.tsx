"use client";

import { useEffect, useRef, useState } from "react";
import { ColorType, LineSeries, createChart, type Time } from "lightweight-charts";
import type { DiscoveryOverview, SignalRow, SignalStatus, WorkflowStatus } from "@/lib/agent/discovery";
import { rebase } from "@/lib/agent/discoveryView";
import { Answer } from "./Markdown";

type Data = DiscoveryOverview & { workflow: WorkflowStatus | null; canDispatch: boolean };

const pct = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? "—" : `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(1).replace(".", ",")} %`);
const when = (iso: string) => new Date(iso).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const STATUS: Record<SignalStatus, { title: string; help: string; cls: string }> = {
  active: { title: "Activas", help: "Superaron 20 días de prueba en vivo. Se reparten el capital con Mean-CVaR cada viernes.", cls: "text-accent" },
  testing: { title: "En prueba", help: "Operan con el 5 % de la cartera del agente durante al menos 20 días hábiles.", cls: "text-[#9cd0ff]" },
  candidate: { title: "Candidatas", help: "Superaron el walk-forward y el año reservado. Entran en prueba al día siguiente si hay hueco (máx. 5).", cls: "text-[#e8e8e8]" },
  retired: { title: "Retiradas", help: "No vuelven. Quedan aquí con su motivo para que el agente aprenda.", cls: "text-muted" },
};

export function DiscoveryPanel() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [mine, setMine] = useState<{ ts: string; equity: number }[]>([]);

  const load = () =>
    fetch("/api/trading/agent/discovery", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("No se pudo leer el motor de descubrimiento."))))
      .then((d: Data) => { setData(d); setError(null); })
      .catch((e) => setError(e.message));

  useEffect(() => {
    let live = true;
    fetch("/api/trading/agent/discovery", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("No se pudo leer el motor de descubrimiento."))))
      .then((d: Data) => live && setData(d))
      .catch((e) => live && setError(e.message));
    fetch("/api/trading/paper/account?curve=1", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => live && d?.curve && setMine(d.curve))
      .catch(() => null);
    return () => { live = false; };
  }, []);

  async function launch() {
    setMsg("Lanzando…");
    const r = await fetch("/api/trading/agent/discovery", { method: "POST" });
    const body = await r.json().catch(() => ({}));
    setMsg(r.ok ? "Lanzado. GitHub tarda unos segundos en empezar; la ejecución dura unos minutos." : body.error ?? "No se pudo lanzar.");
    setTimeout(() => load(), 6_000);
  }

  if (error) return <p className="text-sm text-warn">{error}</p>;
  if (!data) return <p className="text-sm text-muted">Cargando motor de descubrimiento…</p>;

  const wf = data.workflow;
  const running = wf && (wf.status === "queued" || wf.status === "in_progress");
  const run = data.lastRun;
  const byStatus = (s: SignalStatus) => data.signals.filter((x) => x.status === s);

  return (
    <div className="grid gap-4">
      <section className="rounded-2xl border border-border bg-surface p-3 text-[12.5px] leading-relaxed text-muted md:p-4">
        <p>
          Cada día de mercado, tras el cierre, un agente juega solo <b className="text-foreground">en su propia cartera simulada</b>
          {data.startingCash ? ` (${data.startingCash.toLocaleString("es-ES")} $)` : ""}: propone señales, las valida sin mirar el último año (que guarda para el examen
          final), prueba en vivo las que pasan, asciende las que ganan a SPY y retira las que se degradan. Tu cartera no se toca nunca.
        </p>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px]">
          <span>Señales probadas: <b className="text-foreground">{data.counters.tested}</b></span>
          <span>aceptadas: <b className="text-foreground">{data.counters.accepted}</b></span>
          <span>en prueba: <b className="text-foreground">{data.counters.testing}</b></span>
          <span>activas: <b className="text-accent">{data.counters.active}</b></span>
          <span>retiradas: <b className="text-foreground">{data.counters.retired}</b></span>
        </div>
      </section>

      <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface p-3 md:p-4">
        <button onClick={launch} disabled={!data.canDispatch || !!running} className="rounded-lg bg-accent px-4 py-1.5 font-mono text-[12px] font-semibold text-black disabled:opacity-40">
          Lanzar descubrimiento
        </button>
        <span className="font-mono text-[11px] text-muted">
          {!data.canDispatch ? "Falta GITHUB_DISPATCH_TOKEN: solo se ejecuta con el horario (L–V, 23:45 hora de Madrid)."
            : wf ? <>GitHub Actions: {running ? "en marcha" : wf.conclusion === "success" ? "última correcta" : wf.conclusion ?? wf.status} · {when(wf.createdAt)} · <a className="underline" href={wf.url} target="_blank" rel="noopener noreferrer">ver</a></>
              : "Todavía no se ha ejecutado en GitHub Actions."}
        </span>
        {msg && <p className="w-full text-[12px] text-accent">{msg}</p>}
      </section>

      {run ? (
        <section className="rounded-2xl border border-border bg-surface p-3 md:p-4">
          <h3 className="mb-2 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
            Última ejecución · datos del {run.day} · {run.trigger === "manual" ? "lanzada a mano" : run.trigger === "daily" ? "lanzada por el job diario" : "programada"} · {run.ok ? "correcta" : run.ok === false ? "con error" : "en curso"} · {run.requests} peticiones
          </h3>
          {run.note ? <Answer text={run.note} sources={[]} /> : <p className="text-[12.5px] text-muted">{run.summary.ai && run.summary.ai !== "ok" ? run.summary.ai : "Sin resumen del agente."}</p>}
          {run.summary.error && <p className="mt-2 text-[12px] text-warn">Error: {run.summary.error}</p>}
          {!!run.summary.tested?.length && (
            <details className="mt-3">
              <summary className="cursor-pointer text-[12px] text-muted">Qué probó ({run.summary.tested.length})</summary>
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
        <section className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted">El motor todavía no se ha ejecutado.</section>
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
        {s.parentId && <span className="ml-2 font-mono text-[10px] text-muted">variación de #{s.parentId}</span>}
        {l.days ? <span className="ml-2 font-mono text-[11px] text-muted">{l.days} días · {pct(l.ret)} vs SPY {pct(l.spyRet)}</span> : null}
        <span className="mt-0.5 block text-[11.5px] text-muted">{s.reason}</span>
      </summary>
      {s.spec.idea && <p className="mt-2 text-[12.5px] leading-relaxed text-[#cfcfcf]">{s.spec.idea}</p>}
      <div className="mt-1.5 break-words font-mono text-[11.5px] text-muted">
        <p><span className="text-foreground">entra:</span> {s.spec.entry}</p>
        <p><span className="text-foreground">sale:</span> {s.spec.exit || "cuando deja de cumplirse la entrada"}</p>
        <p><span className="text-foreground">parámetros:</span> {Object.entries(s.params).map(([k, v]) => `${k}=${v}`).join(", ") || "—"}</p>
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-[11.5px] md:grid-cols-4">
        <Stat t="Walk-forward" v={`${pct(m.walkForward?.totalReturn)} vs ${pct(m.spyWalkForward)}`} />
        <Stat t="Año reservado" v={`${pct(m.holdout?.totalReturn)} vs ${pct(m.spyHoldout)}`} />
        <Stat t="Sharpe WF" v={m.walkForward ? m.walkForward.sharpe.toFixed(2).replace(".", ",") : "—"} />
        <Stat t="IC / Rank IC" v={m.ic?.ic != null ? `${m.ic.ic.toFixed(3)} / ${m.ic.rankIc?.toFixed(3)}`.replace(/\./g, ",") : "—"} />
        {l.start && <Stat t="En vivo desde" v={l.start} />}
        {l.start && <Stat t="Degradación" v={pct(l.degradation)} />}
        {l.start && <Stat t="Caída en vivo" v={pct(l.drawdown == null ? null : -l.drawdown)} />}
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
      chart.addSeries(LineSeries, { color: l.color, lineWidth: 2, lineStyle: l.style ?? 0, priceFormat: { type: "custom", formatter: (x: number) => `${x.toFixed(2)} %` } })
        .setData(l.pts.map((p) => ({ time: p.day as Time, value: p.pct * 100 })));
    }
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [data, mine]);
  return (
    <section className="rounded-2xl border border-border bg-surface p-3 md:p-4">
      <div className="mb-1 flex flex-wrap gap-3 font-mono text-[10px]">
        <span className="text-accent">— cartera del agente</span>
        <span className="text-[#8a8a8a]">- - SPY</span>
        <span className="text-[#5ab0ff]">— tu cartera</span>
        <span className="text-muted">rentabilidad desde el primer día del agente</span>
      </div>
      <div ref={box} className="h-[240px] w-full" />
    </section>
  );
}
