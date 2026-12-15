"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { describeDisqualification } from "@/lib/lab/adopt";
import { GLOSSARY, STRATEGY_GUIDES, explainVerdict } from "@/lib/lab/learn";
import type { Adoption, LabTrade, Metrics, RunSummary, StrategyResult } from "@/lib/lab/types";
import { labPrepare, labRun, labWalkForward } from "@/lib/trading/pyClient";
import { useAgentChat } from "./agentChat";
import { useBacktestMarks } from "./backtestMarks";
import { DrawdownChart } from "./DrawdownChart";
import { EquityChart } from "./EquityChart";
import { money, signedMoney } from "./paper";

const pct = (x: number | null | undefined, signed = false) =>
  x == null || !Number.isFinite(x) ? "—" : `${signed && x >= 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x * 100).toFixed(1).replace(".", ",")} %`;
const num = (x: number | null | undefined, d = 2) => (x == null || !Number.isFinite(x) ? "∞" : x.toFixed(d).replace(".", ","));
const date = (iso: string) => new Date(iso).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" });

interface Detail { result: StrategyResult; spy: [string, number][]; spyWf: [string, number][] | null }

export function LabTab({ onShowOnChart, onAskAgent }: { onShowOnChart: () => void; onAskAgent: () => void }) {
  const [run, setRun] = useState<RunSummary | null>(null);
  const [adoptions, setAdoptions] = useState<Adoption[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/trading/lab", { cache: "no-store" });
    if (!r.ok) throw new Error("No se pudo leer el laboratorio");
    const body = (await r.json()) as { run: RunSummary | null; adoptions: Adoption[] };
    setRun(body.run);
    setAdoptions(body.adoptions);
    setLoaded(true);
    return body.run;
  }, []);

  useEffect(() => {
    const id = setTimeout(() => load().catch((e) => { setError(String(e.message ?? e)); setLoaded(true); }), 0);
    return () => clearTimeout(id);
  }, [load]);

  async function runTournament() {
    setError(null);
    try {
      const wl = await fetch("/api/trading/watchlist", { cache: "no-store" }).then((r) => r.json());
      const symbols: string[] = Array.from(new Set(["SPY", ...(wl.symbols ?? []).map((s: { symbol: string } | string) => (typeof s === "string" ? s : s.symbol))]));
      for (const [i, s] of symbols.entries()) {
        setProgress(`Preparando datos de ${s} (${i + 1}/${symbols.length})…`);
        await labPrepare(s).catch(() => null); // a failing symbol is skipped by the tournament, not fatal
      }
      setProgress(`Calculando 7 estrategias sobre ${symbols.length} símbolos…`);
      const res = await labRun(symbols);
      await validate(res.id, res.strategies);
      await load();
      setSelected(res.best);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setProgress(null);
    }
  }

  /** Level 2, one strategy per call so no call gets near the time limit. */
  async function validate(runId: number, names: string[]) {
    for (const [i, name] of names.entries()) {
      setProgress(`Walk-forward: validando ${name} con datos que no ha visto (${i + 1}/${names.length})…`);
      await labWalkForward(runId, name).catch(() => null); // keeps the level-1 verdict if it fails
    }
  }

  async function completeValidation() {
    if (!run) return;
    setError(null);
    try {
      await validate(run.id, run.results.filter((r) => !r.walkForward).map((r) => r.name));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setProgress(null);
    }
  }

  if (!loaded) return <p className="text-sm text-muted">Cargando laboratorio…</p>;
  const missingWf = !!run && run.results.some((r) => !r.walkForward);

  return (
    <div className="grid gap-4">
      <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface p-3 md:p-4">
        <button onClick={runTournament} disabled={!!progress} className="rounded-lg bg-accent px-4 py-2 font-mono text-[12px] text-black disabled:opacity-50">
          {progress ? "Ejecutando…" : "Ejecutar torneo"}
        </button>
        <p className="font-mono text-[11px] text-muted">
          {progress ?? (run
            ? `Última ejecución: ${date(run.createdAt)} · ${run.universe.length} símbolos · datos del ${date(run.from)} al ${date(run.to)} · ${num(run.seconds, 1)} s`
            : "Todavía no hay ninguna ejecución. El torneo prueba 7 estrategias con 5 años de datos diarios de tu watchlist.")}
        </p>
        {missingWf && !progress && (
          <button onClick={completeValidation} className="rounded-lg border border-border px-3 py-1.5 font-mono text-[11px] text-muted hover:text-foreground">
            Completar walk-forward de esta ejecución
          </button>
        )}
        {run?.skipped.length ? <p className="w-full font-mono text-[10.5px] text-warn">Sin datos suficientes (se omiten): {run.skipped.join(", ")}</p> : null}
        {error && <p className="w-full text-[12px] text-warn">{error}</p>}
      </section>

      {run && <Ranking run={run} adoptions={adoptions} selected={selected} onSelect={setSelected} />}
      {run && selected && (
        <StrategyDetail key={`${run.id}-${selected}-${run.results.find((r) => r.name === selected)?.walkForward ? "wf" : ""}`} run={run} name={selected}
          adoption={adoptions.find((a) => a.strategy === selected)} onChange={() => load().catch(() => null)} onShowOnChart={onShowOnChart} onAskAgent={onAskAgent} />
      )}
    </div>
  );
}

function Ranking({ run, adoptions, selected, onSelect }: { run: RunSummary; adoptions: Adoption[]; selected: string | null; onSelect: (n: string) => void }) {
  const b = run.benchmark.metrics;
  return (
    <section className="overflow-x-auto rounded-2xl border border-border bg-surface p-3 md:p-4">
      <h3 className="mb-2 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Ranking · fuera de muestra desde el {date(run.splitDate)}</h3>
      <table className="w-full min-w-[820px] font-mono text-[12px]">
        <thead className="text-left text-[10px] text-muted">
          <tr>
            <th className="py-1 font-normal">#</th><th className="font-normal">Estrategia</th><Th k="score">Puntos</Th>
            <Th k="cagr">Rent. anual</Th><Th k="sharpe">Sharpe</Th><Th k="maxDrawdown">Caída máx.</Th>
            <Th k="winRate">% ganadoras</Th><Th k="profitFactor">F. beneficio</Th><Th k="trades">Operac.</Th>
            <Th k={run.benchmark.walkForward ? "walkForward" : "outOfSample"}>Fuera de muestra</Th><th className="font-normal">Estado</th>
          </tr>
        </thead>
        <tbody>
          {run.results.map((r) => {
            const m = r.metrics.full;
            const adopted = adoptions.some((a) => a.strategy === r.name);
            return (
              <tr key={r.name} onClick={() => onSelect(r.name)}
                className={`cursor-pointer border-t border-border ${selected === r.name ? "bg-[#161616]" : "hover:bg-[#131313]"} ${r.disqualified.length ? "text-[#777]" : ""}`}>
                <td className="py-1.5">{r.rank}</td>
                <td className="text-foreground">{r.label}</td>
                <td>{num(r.score, 1)}{r.penalty ? <span className="text-[#ff5c5c]" title="Penalización por degradación en torneos anteriores"> −{num(r.penalty, 0)}</span> : null}</td>
                <td>{pct(m.cagr, true)}</td><td>{num(m.sharpe)}</td><td>{pct(-m.maxDrawdown)}</td>
                <td>{pct(m.winRate)}</td><td>{num(m.profitFactor)}</td><td>{m.trades}</td>
                <td className={(r.walkForward ? r.beatsBenchmarkWf : r.beatsBenchmarkOos) ? "text-accent" : "text-[#ff5c5c]"}>
                  {pct(r.walkForward ? r.walkForward.metrics.totalReturn : r.metrics.outOfSample.totalReturn, true)}
                  {r.walkForward ? <span className="text-[9px] text-muted"> WF</span> : null}
                </td>
                <td className="text-[11px]">
                  {adopted ? <span className="text-accent">Adoptada</span>
                    : r.disqualified.length ? <span title={r.disqualified.map(describeDisqualification).join(" y ")}>Descalificada</span>
                    : r.adoptable ? <span className="text-accent">Adoptable</span> : <span className="text-muted">No supera a SPY</span>}
                </td>
              </tr>
            );
          })}
          <tr className="border-t border-border text-muted">
            <td className="py-1.5">—</td><td>{run.benchmark.label} (referencia)</td><td>—</td>
            <td>{pct(b.full.cagr, true)}</td><td>{num(b.full.sharpe)}</td><td>{pct(-b.full.maxDrawdown)}</td>
            <td>—</td><td>—</td><td>—</td>
            <td>{pct(run.benchmark.walkForward ? run.benchmark.walkForward.metrics.totalReturn : b.outOfSample.totalReturn, true)}{run.benchmark.walkForward ? <span className="text-[9px]"> WF</span> : null}</td><td />
          </tr>
        </tbody>
      </table>
      <p className="mt-2 text-[11px] text-muted">
        Se descalifica si la caída máxima pasa del 20 % o tiene menos de 20 operaciones. Solo se puede adoptar si supera a SPY fuera de muestra. Pulsa una fila para ver por qué y cómo funciona.
      </p>
      <details className="mt-3 rounded-xl border border-border bg-background/40 px-3 py-2">
        <summary className="cursor-pointer font-mono text-[11px] text-accent">¿Qué significa cada número?</summary>
        <dl className="mt-2 grid gap-3 md:grid-cols-2">
          {Object.values(GLOSSARY).map((g) => (
            <div key={g.term}>
              <dt className="text-[12.5px] text-foreground">{g.term} <span className="text-muted">· {g.short}</span></dt>
              <dd className="mt-0.5 text-[12px] leading-relaxed text-muted">{g.long}</dd>
            </div>
          ))}
        </dl>
      </details>
    </section>
  );
}

/** Column header with the glossary as a hover hint (the full text is in "¿Qué significa cada número?"). */
function Th({ k, children }: { k: keyof typeof GLOSSARY; children: React.ReactNode }) {
  return (
    <th className="font-normal">
      <span title={`${GLOSSARY[k].short} ${GLOSSARY[k].long}`} className="cursor-help underline decoration-dotted underline-offset-2">{children}</span>
    </th>
  );
}

function StrategyDetail({ run, name, adoption, onChange, onShowOnChart, onAskAgent }: { run: RunSummary; name: string; adoption?: Adoption; onChange: () => void; onShowOnChart: () => void; onAskAgent: () => void }) {
  const { setDraft } = useAgentChat();
  const { setMarks } = useBacktestMarks();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    fetch(`/api/trading/lab?run=${run.id}&strategy=${encodeURIComponent(name)}`, { cache: "no-store" })
      .then((r) => r.json()).then((d) => live && setDetail(d)).catch(() => null);
    return () => { live = false; };
  }, [run.id, name]);

  const points = useMemo(() => {
    if (!detail) return [];
    const spy = new Map(detail.spy);
    let lastSpy = detail.spy[0]?.[1] ?? 0;
    return (detail.result.equity ?? []).map(([ts, equity]) => {
      lastSpy = spy.get(ts) ?? lastSpy;
      return { ts, equity, spy: lastSpy };
    });
  }, [detail]);

  if (!detail) return <p className="text-sm text-muted">Cargando detalle…</p>;
  const r = detail.result;

  async function adopt() {
    setBusy(true);
    const res = await fetch("/api/trading/lab/adopt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ runId: run.id, strategy: name }) });
    const body = await res.json();
    setMsg(res.ok ? { ok: true, text: `${r.label} adoptada en simulación. El diario comparará lo prometido con lo que pase a partir de hoy.` } : { ok: false, text: body.error ?? "No se pudo adoptar." });
    setBusy(false);
    onChange();
  }
  async function retire() {
    if (!adoption) return;
    setBusy(true);
    await fetch(`/api/trading/lab/adopt?id=${adoption.id}`, { method: "DELETE" });
    setMsg({ ok: true, text: `${r.label} retirada.` });
    setBusy(false);
    onChange();
  }

  const trades = [...(r.trades ?? [])].reverse().slice(0, 60);

  return (
    <section className="grid gap-4 rounded-2xl border border-border bg-surface p-3 md:p-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] text-foreground">{r.label}</h3>
          <p className="mt-0.5 text-[12px] text-muted">{r.description}</p>
          <p className="mt-1 font-mono text-[11px] text-muted">
            {r.walkForward ? "Parámetros elegidos con los últimos 2 años: " : "Parámetros: "}
            {Object.entries(r.walkForward?.currentParams ?? r.params).map(([k, v]) => `${k} = ${v}`).join(" · ") || "ninguno"}
          </p>
        </div>
        {adoption ? (
          <div className="flex items-center gap-3">
            <span className="font-mono text-[11px] text-accent">Adoptada el {date(adoption.adoptedAt)}</span>
            <button disabled={busy} onClick={retire} className="rounded-lg border border-border px-3 py-1.5 font-mono text-[12px] text-muted hover:text-[#ff5c5c]">Retirar</button>
          </div>
        ) : (
          <button disabled={busy || !r.adoptable} onClick={adopt} title={r.adoptable ? "" : "Solo se adopta si no está descalificada y supera a SPY fuera de muestra"}
            className="rounded-lg bg-accent px-4 py-2 font-mono text-[12px] text-black disabled:cursor-not-allowed disabled:bg-[#1f1f1f] disabled:text-muted">
            Adoptar en simulación
          </button>
        )}
      </div>
      <div className={`rounded-xl border px-3 py-2.5 ${r.adoptable ? "border-[#3d4a1c] bg-[#141a08]" : "border-[#4a3a1c] bg-[#1a1408]"}`}>
        <h4 className={`font-mono text-[10px] uppercase tracking-[0.18em] ${r.adoptable ? "text-accent" : "text-warn"}`}>{r.adoptable ? "Por qué se puede adoptar" : "Por qué no se adopta"}</h4>
        <ul className="mt-1.5 grid gap-1.5 text-[12.5px] leading-relaxed text-[#cfcfcf]">
          {explainVerdict(r, run.benchmark.metrics, run.benchmark.walkForward?.metrics).map((line) => <li key={line}>{line}</li>)}
        </ul>
      </div>
      {STRATEGY_GUIDES[r.name] && (
        <details className="rounded-xl border border-border bg-background/40 px-3 py-2" open>
          <summary className="cursor-pointer font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Cómo funciona y en qué se basa</summary>
          <dl className="mt-2 grid gap-3 md:grid-cols-2">
            {([["Qué hace", "idea"], ["En qué se basa", "basis"], ["Cuándo suele funcionar", "works"], ["Cuándo suele fallar", "fails"]] as const).map(([t, k]) => (
              <div key={k}>
                <dt className="text-[12px] text-foreground">{t}</dt>
                <dd className="mt-0.5 text-[12.5px] leading-relaxed text-muted">{STRATEGY_GUIDES[r.name][k]}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {r.formula && (
        <div className="rounded-xl border border-accent/30 bg-background/40 px-3 py-2">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-accent">Estrategia propuesta ({r.name})</p>
          {r.formula.idea && <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#cfcfcf]">{r.formula.idea}</p>}
          <p className="mt-1.5 break-words font-mono text-[11.5px] text-muted"><span className="text-foreground">entra:</span> {r.formula.entry}</p>
          <p className="break-words font-mono text-[11.5px] text-muted"><span className="text-foreground">sale:</span> {r.formula.exit ?? "cuando deja de cumplirse la entrada"}</p>
        </div>
      )}
      {msg && <p className={`text-[12px] ${msg.ok ? "text-accent" : "text-warn"}`}>{msg.text}</p>}

      <div>
        <div className="mb-1 flex items-center gap-3">
          <h4 className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Curva de capital</h4>
          <span className="font-mono text-[10px] text-accent">— {r.label}</span>
          <span className="font-mono text-[10px] text-[#6b6b6b]">- - SPY con el mismo capital</span>
        </div>
        {points.length > 1 && <EquityChart points={points} />}
      </div>
      <div>
        <h4 className="mb-1 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Caída desde máximos</h4>
        <DrawdownChart equity={r.equity ?? []} />
      </div>

      <div className="overflow-x-auto">
        <h4 className="mb-1 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Dentro frente a fuera de muestra</h4>
        <table className="w-full min-w-[560px] font-mono text-[12px]">
          <thead className="text-left text-[10px] text-muted">
            <tr><th className="py-1 font-normal">Periodo</th><th className="font-normal">Rentabilidad</th><th className="font-normal">Rent. anual</th><th className="font-normal">Sharpe</th><th className="font-normal">Caída máx.</th><th className="font-normal">% ganadoras</th><th className="font-normal">Operac.</th></tr>
          </thead>
          <tbody>
            {([["Dentro de muestra", r.metrics.inSample], ["Fuera de muestra", r.metrics.outOfSample], ["SPY fuera de muestra", run.benchmark.metrics.outOfSample]] as [string, Metrics][]).map(([label, m]) => (
              <tr key={label} className="border-t border-border">
                <td className="py-1.5">{label}</td><td>{pct(m.totalReturn, true)}</td><td>{pct(m.cagr, true)}</td><td>{num(m.sharpe)}</td>
                <td>{pct(-m.maxDrawdown)}</td><td>{label.startsWith("SPY") ? "—" : pct(m.winRate)}</td><td>{label.startsWith("SPY") ? "—" : m.trades}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {r.walkForward && <WalkForwardSection wf={r.walkForward} spyWf={detail.spyWf} benchTotal={run.benchmark.walkForward?.metrics.totalReturn} />}

      <div className="overflow-x-auto">
        <button onClick={() => { setMarks({ label: r.label, trades: r.trades ?? [] }); onShowOnChart(); }}
          className="mb-2 rounded-lg border border-[#5ab0ff]/40 px-3 py-1.5 font-mono text-[11px] text-[#9cd0ff] hover:bg-[#5ab0ff]/10">
          Ver estas operaciones en el gráfico de Mercado ▲▼
        </button>
        <button onClick={() => { setDraft({ question: `Explícame la estrategia ${r.label} con los resultados del último torneo: por qué tiene esa nota, si es adoptable o no y qué riesgos tiene.`, symbol: null }); onAskAgent(); }}
          className="mb-2 ml-2 rounded-lg border border-accent/40 px-3 py-1.5 font-mono text-[11px] text-accent hover:bg-accent/10">
          Pregúntale al agente por esta estrategia
        </button>
        <h4 className="mb-1 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Operaciones ({r.metrics.full.trades}, últimas {trades.length})</h4>
        <TradesTable trades={trades} />
      </div>
      <p className="text-[11px] text-muted">
        Capital {money(run.costs.capital)} · comisión {num(run.costs.commission)} $ por orden · deslizamiento {num(run.costs.slippage * 100, 2)} % · las órdenes se ejecutan a la apertura siguiente.
      </p>
    </section>
  );
}

function TradesTable({ trades }: { trades: LabTrade[] }) {
  if (!trades.length) return <p className="text-sm text-muted">Sin operaciones.</p>;
  return (
    <table className="w-full min-w-[560px] font-mono text-[12px]">
      <thead className="text-left text-[10px] text-muted">
        <tr><th className="py-1 font-normal">Símbolo</th><th className="font-normal">Entrada</th><th className="font-normal">Salida</th><th className="font-normal">Precio entrada</th><th className="font-normal">Precio salida</th><th className="font-normal">P&L</th></tr>
      </thead>
      <tbody>
        {trades.map((t, i) => (
          <tr key={`${t.symbol}-${t.entry}-${i}`} className="border-t border-border">
            <td className="py-1.5">{t.symbol}</td><td>{t.entry}</td><td>{t.open ? <span className="text-muted">abierta</span> : t.exit}</td>
            <td>{num(t.entryPrice)}</td><td>{num(t.exitPrice)}</td>
            <td className={t.pnl >= 0 ? "text-accent" : "text-[#ff5c5c]"}>{signedMoney(t.pnl)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function WalkForwardSection({ wf, spyWf, benchTotal }: { wf: NonNullable<StrategyResult["walkForward"]>; spyWf: [string, number][] | null; benchTotal?: number }) {
  const points = useMemo(() => {
    const spy = new Map(spyWf ?? []);
    const out: { ts: string; equity: number; spy: number }[] = [];
    for (const [ts, equity] of wf.equity ?? []) out.push({ ts, equity, spy: spy.get(ts) ?? out.at(-1)?.spy ?? spyWf?.[0]?.[1] ?? 0 });
    return out;
  }, [wf, spyWf]);
  return (
    <div className="grid gap-3">
      <div>
        <h4 className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
          <span title={`${GLOSSARY.walkForward.short} ${GLOSSARY.walkForward.long}`} className="cursor-help underline decoration-dotted underline-offset-2">Walk-forward</span>
          {" "}· solo periodos de prueba · {pct(wf.metrics.totalReturn, true)}{benchTotal != null ? ` frente a SPY ${pct(benchTotal, true)}` : ""}
        </h4>
        <p className="mt-1 text-[12px] text-muted">
          En cada fila, la estrategia elige sus parámetros con 2 años de datos y luego se examina en los 6 meses siguientes, que no ha visto. Solo cuentan los exámenes.
        </p>
      </div>
      {points.length > 1 && <EquityChart points={points} />}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[620px] font-mono text-[12px]">
          <thead className="text-left text-[10px] text-muted">
            <tr><th className="py-1 font-normal">Entrena con</th><th className="font-normal">Se examina en</th><th className="font-normal">Parámetros elegidos</th><th className="font-normal">Resultado del examen</th></tr>
          </thead>
          <tbody>
            {wf.windows.map((w) => (
              <tr key={w.test[0]} className="border-t border-border">
                <td className="py-1.5">{date(w.train[0])} – {date(w.train[1])}</td>
                <td>{date(w.test[0])} – {date(w.test[1])}</td>
                <td>{Object.entries(w.params).map(([k, v]) => `${k}=${v}`).join(" ") || "—"}</td>
                <td className={w.testReturn >= 0 ? "text-accent" : "text-[#ff5c5c]"}>{pct(w.testReturn, true)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
