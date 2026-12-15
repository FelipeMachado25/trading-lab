"use client";

import { useEffect, useRef, useState } from "react";
import type { AgentReply } from "@/lib/agent/agent";
import type { AgentNote } from "@/lib/agent/repo";
import { useAgentChat, type ChatTurn } from "./agentChat";
import { DiscoveryPanel } from "./DiscoveryPanel";
import { Answer } from "./Markdown";
import { ProposalsPanel } from "./ProposalsPanel";

interface Usage { lastMinute: number; today: number; limit: number }
interface Config { nvidia: boolean; hermes: boolean; web: boolean; model: string | null }

const SUGGESTIONS = [
  "¿Qué es el walk-forward y por qué es más exigente que un backtest normal?",
  "Lee el gráfico de SPY: tendencia, medias y RSI, explicado para principiante.",
  "¿Por qué casi ninguna estrategia gana a SPY? ¿Es normal?",
  "¿Qué noticias recientes están moviendo al Nasdaq esta semana?",
];

export function AgentTab() {
  const [view, setView] = useState<"chat" | "proposals" | "discovery">("chat");
  return (
    <div className="grid gap-4">
      <div className="flex gap-1 rounded-xl border border-border p-1 font-mono text-[12px] md:w-fit">
        {([["chat", "Preguntar"], ["proposals", "Proponer estrategias"], ["discovery", "Descubrimiento"]] as const).map(([id, label]) => (
          <button key={id} onClick={() => setView(id)} className={`flex-1 rounded-lg px-3 py-1.5 ${view === id ? "bg-[#1f1f1f] text-foreground" : "text-muted"}`}>{label}</button>
        ))}
      </div>
      {view === "chat" ? <Chat /> : view === "proposals" ? <ProposalsPanel /> : <DiscoveryPanel />}
    </div>
  );
}

function Chat() {
  const { turns, setTurns, draft, setDraft } = useAgentChat();
  const [question, setQuestion] = useState(draft?.question ?? "");
  const [symbol, setSymbol] = useState(draft?.symbol ?? "SPY");
  const [useWeb, setUseWeb] = useState(true);
  const [useData, setUseData] = useState(true);
  const [busy, setBusy] = useState(false);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [notes, setNotes] = useState<AgentNote[]>([]);
  const [symbols, setSymbols] = useState<string[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const loadStatus = () =>
    fetch("/api/trading/agent", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("No se pudo leer el estado del agente."))))
      .then((d) => { setUsage(d.usage); setConfig(d.config); setNotes(d.notes); setLoadError(null); })
      .catch((e) => setLoadError(e.message));

  useEffect(() => {
    let live = true;
    fetch("/api/trading/agent", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("No se pudo leer el estado del agente."))))
      .then((d) => { if (live) { setUsage(d.usage); setConfig(d.config); setNotes(d.notes); } })
      .catch((e) => live && setLoadError(e.message));
    fetch("/api/trading/watchlist", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (live && d) setSymbols(d.symbols); })
      .catch(() => null);
    return () => { live = false; };
  }, []);

  useEffect(() => { bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [turns.length, busy]);

  async function send(q = question) {
    const text = q.trim();
    if (!text || busy) return;
    const sym = useData ? symbol || null : null;
    const history = turns.filter((t) => t.reply).slice(-3).flatMap((t) => [
      { role: "user" as const, content: t.question },
      { role: "assistant" as const, content: t.reply!.answer },
    ]);
    const id = Date.now();
    setTurns((ts) => [...ts, { id, question: text, symbol: sym }]);
    setQuestion("");
    setDraft(null);
    setBusy(true);
    try {
      const r = await fetch("/api/trading/agent", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: text, history, symbol: sym, useWeb, useData }),
      });
      const body = await r.json().catch(() => ({}));
      if (body.usage) setUsage(body.usage);
      setTurns((ts) => ts.map((t) => (t.id === id ? (r.ok ? { ...t, reply: body.reply as AgentReply } : { ...t, error: body.error ?? "El agente no está disponible ahora mismo." }) : t)));
      if (r.ok) loadStatus();
    } catch {
      setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, error: "Sin conexión con el servidor." } : t)));
    } finally {
      setBusy(false);
    }
  }

  const unavailable = config && !config.nvidia && !config.hermes;

  return (
    <div className="grid gap-4 pb-16 md:pb-0">
      <section className="rounded-2xl border border-border bg-surface p-3 text-[12.5px] leading-relaxed text-muted md:p-4">
        <p>
          Pregunta lo que quieras sobre trading, sobre tus estrategias o sobre el mercado. El agente ve <b className="text-foreground">tus datos de la app</b> (precio e
          indicadores del símbolo elegido, último torneo, diario y cartera simulada) y puede <b className="text-foreground">buscar en internet</b>. Explica y opina, pero
          <b className="text-foreground"> nunca crea órdenes</b>.
        </p>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px]">
          <span title="Límite propio: 30 peticiones por minuto (la clave de NVIDIA admite 40). Cuentan también los reintentos.">
            NVIDIA: <b className={usage && usage.lastMinute >= usage.limit ? "text-warn" : "text-foreground"}>{usage ? `${usage.lastMinute}/${usage.limit}` : "…"}</b> en el último minuto · <b className="text-foreground">{usage?.today ?? "…"}</b> hoy
          </span>
          {config && <span>{config.model ? config.model.replace(/^nvidia\//, "") : "sin modelo"}</span>}
          {config && <span className={config.web ? "text-accent" : ""}>{config.web ? "internet: sí" : "internet: no (falta TAVILY_API_KEY)"}</span>}
          {config?.hermes && <span className="text-accent">Hermes: primero</span>}
        </div>
        {loadError && <p className="mt-2 text-warn">{loadError}</p>}
      </section>

      {unavailable && (
        <p className="rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-[12px] text-warn">
          Agente no disponible: falta configurar NVIDIA_API_KEY. El resto del Trading Lab funciona igual.
        </p>
      )}

      <section className="rounded-2xl border border-border bg-surface p-3 md:p-4">
        {turns.length === 0 ? (
          <div className="grid gap-2">
            <p className="text-[12px] text-muted">Ideas para empezar:</p>
            <div className="flex flex-wrap gap-2">
              {SUGGESTIONS.map((s) => (
                <button key={s} onClick={() => setQuestion(s)} className="rounded-full border border-border px-3 py-1.5 text-left text-[12px] text-[#cfcfcf] hover:border-[#3d4a1c] hover:text-foreground">
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="grid gap-4">
            {turns.map((t) => <Turn key={t.id} t={t} />)}
            {busy && <p className="font-mono text-[11px] text-muted">Pensando… (suele tardar 10–20 s; con búsqueda en internet algo más)</p>}
            <div ref={bottom} />
          </div>
        )}
      </section>

      <form onSubmit={(e) => { e.preventDefault(); send(); }} className="sticky bottom-14 rounded-2xl border border-border bg-surface p-3 md:bottom-2">
        <textarea
          value={question} onChange={(e) => setQuestion(e.target.value)} rows={2} maxLength={2000}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
          placeholder="Escribe tu pregunta… (Intro para enviar, Mayús+Intro para salto de línea)"
          className="w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-[13px] outline-none focus:border-[#3d4a1c]"
        />
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px] text-muted">
          <label className="flex items-center gap-1.5" title={config && !config.web ? "Falta TAVILY_API_KEY en Vercel" : "Busca fuentes en internet y las cita"}>
            <input type="checkbox" checked={useWeb} onChange={(e) => setUseWeb(e.target.checked)} disabled={!!config && !config.web} /> Buscar en internet
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={useData} onChange={(e) => setUseData(e.target.checked)} /> Usar mis datos
          </label>
          {useData && (
            <select value={symbol} onChange={(e) => setSymbol(e.target.value)} className="rounded-md border border-border bg-background px-2 py-1 font-mono text-[12px]">
              {[...new Set([symbol, ...symbols])].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          )}
          {turns.length > 0 && (
            <button type="button" onClick={() => setTurns([])} className="text-[11px] underline hover:text-foreground">Nueva conversación</button>
          )}
          <button disabled={busy || !question.trim() || !!unavailable} className="ml-auto rounded-lg bg-accent px-4 py-1.5 font-mono text-[12px] font-semibold text-black disabled:opacity-40">
            {busy ? "…" : "Preguntar"}
          </button>
        </div>
      </form>

      {notes.length > 0 && (
        <details className="rounded-2xl border border-border bg-surface p-3 md:p-4">
          <summary className="cursor-pointer font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Notas guardadas ({notes.length})</summary>
          <ul className="mt-3 grid gap-2">
            {notes.map((n) => (
              <li key={n.id}>
                <details className="rounded-lg border border-border px-3 py-2">
                  <summary className="cursor-pointer text-[12.5px] text-[#d4d4d4]">
                    <span className="mr-2 font-mono text-[10px] text-muted">{new Date(n.createdAt).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                    {n.question}
                  </summary>
                  <div className="mt-2"><Answer text={n.answer} sources={n.sources} /></div>
                </details>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Turn({ t }: { t: ChatTurn }) {
  return (
    <div className="grid gap-2">
      <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-[#1c2410] px-3 py-2 text-[13px] text-[#e8f5c8]">
        {t.question}
        {t.symbol && <span className="ml-2 font-mono text-[10px] text-[#9fb56a]">· {t.symbol}</span>}
      </div>
      {t.error ? (
        <p className="max-w-[85%] rounded-2xl rounded-bl-sm border border-[#ff5c5c]/30 bg-[#ff5c5c]/10 px-3 py-2 text-[12.5px] text-[#ff9a9a]">{t.error}</p>
      ) : t.reply ? (
        <div className="max-w-[92%] rounded-2xl rounded-bl-sm border border-border bg-background px-3 py-2">
          <Answer text={t.reply.answer} sources={t.reply.sources} />
          <p className="mt-2 font-mono text-[10px] text-[#5a5a5a]">
            {t.reply.provider === "hermes" ? "Hermes" : t.reply.model.replace(/^nvidia\//, "")}
            {t.reply.cached ? " · de caché (misma pregunta y mismos datos en las últimas 24 h)" : ""}
            {t.reply.webSkipped ? ` · ${t.reply.webSkipped}` : ""}
          </p>
        </div>
      ) : null}
    </div>
  );
}
