"use client";

import { useEffect, useState } from "react";
import type { ProposalRow } from "@/lib/agent/proposalsRepo";
import { LANGUAGE_RULES, OPERATORS } from "@/lib/agent/proposals";
import { labProposals } from "@/lib/trading/pyClient";

interface Status { proposals: ProposalRow[]; runId: number | null; max: number; thresholds: { minScore: number; minWfSharpe: number } }

const pct = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(1).replace(".", ",")} %`;
const num = (x: number) => x.toFixed(2).replace(".", ",");

/** Parses "fast=20, slow=100" into {fast: 20, slow: 100}. */
export function parseParams(text: string): Record<string, number> | string {
  const out: Record<string, number> = {};
  for (const part of text.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean)) {
    const m = part.match(/^([a-z][a-z0-9_]*)\s*=\s*(-?\d+(?:[.,]\d+)?)$/);
    if (!m) return `No entiendo «${part}». Usa el formato nombre=valor, por ejemplo fast=20.`;
    out[m[1]] = Number(m[2].replace(",", "."));
  }
  return out;
}

export function ProposalsPanel() {
  const [data, setData] = useState<Status | null>(null);
  const [count, setCount] = useState(3);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastIds, setLastIds] = useState<number[]>([]);
  const [manual, setManual] = useState({ name: "", entry: "", exit: "", params: "" });

  const load = () =>
    fetch("/api/trading/agent/proposals", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("No se pudo leer el historial de propuestas."))))
      .then((d: Status) => setData(d))
      .catch((e) => setError(e.message));

  useEffect(() => {
    let live = true;
    fetch("/api/trading/agent/proposals", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("No se pudo leer el historial de propuestas."))))
      .then((d: Status) => { if (live) { setData(d); setCount((c) => Math.min(c, d.max)); } })
      .catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, []);

  async function evaluate(runId: number, proposals: unknown[], source: "agent" | "manual") {
    setStep(`Evaluando ${proposals.length === 1 ? "la propuesta" : `${proposals.length} propuestas`} con el torneo y el walk-forward…`);
    const res = await labProposals(runId, proposals, source);
    setLastIds(res.results.map((r) => r.id));
    await load();
  }

  async function askAgent() {
    setError(null);
    setStep("Pidiendo ideas al agente (1 petición a NVIDIA; suele tardar 20–60 s)…");
    try {
      const r = await fetch("/api/trading/agent/proposals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ count }) });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error ?? "El agente no está disponible ahora mismo.");
      await evaluate(body.runId, body.proposals, "agent");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Algo falló.");
    } finally {
      setStep(null);
    }
  }

  async function tryManual(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const params = parseParams(manual.params);
    if (typeof params === "string") return setError(params);
    if (!data?.runId) return setError("Primero ejecuta un torneo en Laboratorio: la fórmula se evalúa con sus datos.");
    try {
      await evaluate(data.runId, [{ name: manual.name || "Mi fórmula", idea: "", entry: manual.entry, exit: manual.exit || null, params }], "manual");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Algo falló.");
    } finally {
      setStep(null);
    }
  }

  async function retire(id: number) {
    const r = await fetch(`/api/trading/agent/proposals?id=${id}`, { method: "DELETE" });
    if (r.ok) await load();
    else setError((await r.json().catch(() => ({}))).error ?? "No se pudo retirar.");
  }

  const counts = data ? { accepted: data.proposals.filter((p) => p.status === "accepted").length, total: data.proposals.length } : null;

  return (
    <div className="grid gap-4">
      <section className="rounded-2xl border border-border bg-surface p-3 text-[12.5px] leading-relaxed text-muted md:p-4">
        <p>
          El agente lee el último torneo, el diario y lo que ya se probó, y <b className="text-foreground">propone estrategias nuevas</b> escritas con una lista
          cerrada de operadores (medias, RSI, MACD, Bollinger, rentabilidades, volatilidad…). Su texto <b className="text-foreground">nunca se ejecuta como código</b>:
          un compilador propio lo traduce y cualquier cosa fuera de la lista se rechaza.
        </p>
        <p className="mt-2">
          Cada propuesta pasa por <b className="text-foreground">el mismo torneo y walk-forward</b> que las demás. Solo se acepta si no queda descalificada, gana a SPY en
          las ventanas de prueba, saca al menos <b className="text-foreground">{data?.thresholds.minScore ?? "…"} puntos</b> y un Sharpe en walk-forward de
          <b className="text-foreground"> {data ? num(data.thresholds.minWfSharpe) : "…"}</b>. Las aceptadas entran en los torneos siguientes y se pueden adoptar.
        </p>
        {counts && <p className="mt-2 font-mono text-[11px]">Probadas: {counts.total} · aceptadas: {counts.accepted}</p>}
      </section>

      <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface p-3 md:p-4">
        <label className="flex items-center gap-2 text-[12px] text-muted">
          Propuestas
          <select value={count} onChange={(e) => setCount(Number(e.target.value))} disabled={!!step} className="rounded-md border border-border bg-background px-2 py-1 font-mono text-[12px]">
            {Array.from({ length: data?.max ?? 5 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <button onClick={askAgent} disabled={!!step || !data?.runId} className="rounded-lg bg-accent px-4 py-1.5 font-mono text-[12px] font-semibold text-black disabled:opacity-40">
          Pedir {count} {count === 1 ? "propuesta" : "propuestas"} al agente
        </button>
        <span className="text-[11px] text-muted">Máximo {data?.max ?? "…"} por ejecución.</span>
        {data && !data.runId && <span className="text-[12px] text-warn">Primero ejecuta un torneo en Laboratorio.</span>}
        {step && <p className="w-full font-mono text-[11px] text-accent">{step}</p>}
        {error && <p className="w-full rounded-lg border border-[#ff5c5c]/30 bg-[#ff5c5c]/10 px-3 py-2 text-[12px] text-[#ff9a9a]">{error}</p>}
      </section>

      <details className="rounded-2xl border border-border bg-surface p-3 md:p-4">
        <summary className="cursor-pointer font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Probar mi propia fórmula (no gasta peticiones)</summary>
        <form onSubmit={tryManual} className="mt-3 grid gap-2 text-[12px]">
          <input value={manual.name} onChange={(e) => setManual({ ...manual, name: e.target.value })} placeholder="Nombre (p. ej. Tendencia con RSI)" maxLength={60}
            className="rounded-lg border border-border bg-background px-3 py-2 outline-none focus:border-[#3d4a1c]" />
          <textarea value={manual.entry} onChange={(e) => setManual({ ...manual, entry: e.target.value })} rows={2} maxLength={400} required
            placeholder="Entra cuando… p. ej. sma(close, fast) > sma(close, slow) and rsi(close, 14) < 70"
            className="rounded-lg border border-border bg-background px-3 py-2 font-mono outline-none focus:border-[#3d4a1c]" />
          <textarea value={manual.exit} onChange={(e) => setManual({ ...manual, exit: e.target.value })} rows={1} maxLength={400}
            placeholder="Sale cuando… (opcional; si lo dejas vacío, sale cuando deja de cumplirse la entrada)"
            className="rounded-lg border border-border bg-background px-3 py-2 font-mono outline-none focus:border-[#3d4a1c]" />
          <input value={manual.params} onChange={(e) => setManual({ ...manual, params: e.target.value })} placeholder="Parámetros: fast=20, slow=100"
            className="rounded-lg border border-border bg-background px-3 py-2 font-mono outline-none focus:border-[#3d4a1c]" />
          <button disabled={!!step || !manual.entry.trim()} className="justify-self-start rounded-lg border border-accent/40 px-3 py-1.5 font-mono text-[12px] text-accent disabled:opacity-40">Evaluar</button>
        </form>
        <div className="mt-3 grid gap-1 font-mono text-[11px] text-muted">
          {OPERATORS.map(([sig, doc]) => <p key={sig}><span className="text-foreground">{sig}</span> · {doc}</p>)}
          <p className="mt-1">Serie disponible: <span className="text-foreground">close</span>. Lógica: and, or, not. Comparaciones: &lt; &gt; &lt;= &gt;= == !=.</p>
        </div>
        <details className="mt-2">
          <summary className="cursor-pointer text-[11px] text-muted">Reglas completas</summary>
          <pre className="mt-1 whitespace-pre-wrap text-[11px] text-muted">{LANGUAGE_RULES}</pre>
        </details>
      </details>

      <section className="grid gap-2">
        {data?.proposals.length === 0 && <p className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted">Todavía no hay propuestas.</p>}
        {data?.proposals.map((p) => <ProposalCard key={p.id} p={p} fresh={lastIds.includes(p.id)} onRetire={() => retire(p.id)} />)}
      </section>
    </div>
  );
}

function ProposalCard({ p, fresh, onRetire }: { p: ProposalRow; fresh: boolean; onRetire: () => void }) {
  const badge = p.status === "accepted"
    ? (p.retiredAt ? ["Retirada", "border-border text-muted"] : ["Aceptada", "border-accent/50 text-accent"])
    : p.status === "rejected" ? ["Rechazada", "border-warn/40 text-warn"] : ["No válida", "border-border text-muted"];
  const r = p.result;
  return (
    <article className={`rounded-2xl border bg-surface p-3 md:p-4 ${fresh ? "border-accent/50" : "border-border"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${badge[1]}`}>{badge[0]}</span>
        <h4 className="text-[13.5px] font-semibold text-foreground">{p.label}</h4>
        {p.name && <span className="font-mono text-[10px] text-muted">{p.name}</span>}
        <span className="ml-auto font-mono text-[10px] text-muted">
          {p.source === "agent" ? "agente" : "tú"} · {new Date(p.createdAt).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
        </span>
      </div>
      {p.spec.idea && <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#cfcfcf]">{p.spec.idea}</p>}
      {p.spec.entry && (
        <div className="mt-1.5 break-words font-mono text-[11.5px] text-muted">
          <p><span className="text-foreground">entra:</span> {p.spec.entry}</p>
          <p><span className="text-foreground">sale:</span> {p.spec.exit || "cuando deja de cumplirse la entrada"}</p>
          {p.spec.params && Object.keys(p.spec.params).length > 0 && (
            <p><span className="text-foreground">parámetros:</span> {Object.entries(p.spec.params).map(([k, v]) => `${k}=${v}`).join(", ")}</p>
          )}
        </div>
      )}
      {r && (
        <p className="mt-2 font-mono text-[11.5px] text-[#d4d4d4]">
          {num(r.score).replace(/,00$/, "")} puntos · walk-forward {pct(r.walkForward.totalReturn)} frente a SPY {pct(r.spyWalkForward)} · Sharpe WF {num(r.walkForward.sharpe)}
          {" "}· caída máx. {pct(-Math.abs(r.full.maxDrawdown))} · {r.full.trades} operaciones
        </p>
      )}
      {p.reasons.length > 0 && (
        <ul className="mt-2 grid gap-0.5 text-[12px] text-warn">
          {p.reasons.map((x) => <li key={x}>· {x}</li>)}
        </ul>
      )}
      {p.status === "accepted" && !p.retiredAt && (
        <div className="mt-2 flex flex-wrap items-center gap-3 text-[12px] text-accent">
          Entra en los próximos torneos del Laboratorio.
          <button onClick={onRetire} className="text-[11px] text-muted underline hover:text-foreground">Retirar</button>
        </div>
      )}
    </article>
  );
}
