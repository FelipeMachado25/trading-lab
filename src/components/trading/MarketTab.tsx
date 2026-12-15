"use client";

import { useEffect, useMemo, useState } from "react";
import { useBacktestMarks } from "./backtestMarks";
import { PriceChart, type TradeMarker } from "./PriceChart";
import { OrderTicket } from "./OrderTicket";
import { useAgentChat } from "./agentChat";
import { qtyFmt, usePaper } from "./paper";
import { getBars, getQuotes, type BarsResponse, type Quote } from "@/lib/trading/pyClient";
import { formatAge, staleNotice } from "@/lib/trading/format";

type Interval = "1d" | "1h";

export function MarketTab({ refreshKey, onAskAgent }: { refreshKey: number; onAskAgent: () => void }) {
  const { setDraft } = useAgentChat();
  const [symbols, setSymbols] = useState<string[]>([]);
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [symbol, setSymbol] = useState("SPY");
  const [interval, setInterval] = useState<Interval>("1d");
  const [data, setData] = useState<BarsResponse | null>(null);
  const [result, setResult] = useState<{ key: string; error?: string } | null>(null);
  const [adding, setAdding] = useState("");
  const [listError, setListError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/trading/watchlist", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => { if (!cancelled && b) setSymbols(b.symbols); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!symbols.length) return;
    getQuotes(symbols)
      .then((r) => setQuotes(Object.fromEntries(r.quotes.map((q) => [q.symbol, q]))))
      .catch(() => {});
  }, [symbols, refreshKey]);

  // Loading and error are derived from which request the last result belongs to.
  const reqKey = `${symbol}|${interval}|${refreshKey}`;
  useEffect(() => {
    let cancelled = false;
    getBars(symbol, interval)
      .then((d) => { if (!cancelled) { setData(d); setResult({ key: reqKey }); } })
      .catch((e) => { if (!cancelled) setResult({ key: reqKey, error: String(e?.message ?? e) }); });
    return () => { cancelled = true; };
  }, [reqKey, symbol, interval]);
  const loading = result?.key !== reqKey;
  const error = !loading ? result?.error ?? null : null;

  // Simulated trades of this symbol as ▲▼ markers (daily bars only).
  const { version } = usePaper();
  const [fills, setFills] = useState<{ symbol: string; items: { side: "buy" | "sell"; qty: number; t: string }[] }>({ symbol: "", items: [] });
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/trading/paper/fills?symbol=${encodeURIComponent(symbol)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { fills: [] }))
      .then((b) => { if (!cancelled) setFills({ symbol, items: b.fills }); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [symbol, version]);
  const { marks, setMarks } = useBacktestMarks();
  const markers = useMemo<TradeMarker[]>(() => {
    if (interval !== "1d") return [];
    const paper: TradeMarker[] = fills.symbol === symbol ? fills.items.map((f) => ({ t: f.t, side: f.side, label: `${f.side === "buy" ? "C" : "V"} ${qtyFmt(f.qty)}` })) : [];
    const bt: TradeMarker[] = (marks?.trades ?? []).filter((x) => x.symbol === symbol).flatMap((x) => [
      { t: x.entry, side: "buy" as const, kind: "backtest" as const, label: "BT" },
      ...(x.open ? [] : [{ t: x.exit, side: "sell" as const, kind: "backtest" as const, label: "BT" }]),
    ]);
    return [...paper, ...bt];
  }, [fills, interval, symbol, marks],
  );

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setListError(null);
    const r = await fetch("/api/trading/watchlist", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ symbol: adding }) });
    const body = await r.json();
    if (!r.ok) return setListError(body.error ?? "No se pudo añadir");
    setSymbols(body.symbols);
    setAdding("");
  }

  async function remove(s: string) {
    const r = await fetch(`/api/trading/watchlist?symbol=${encodeURIComponent(s)}`, { method: "DELETE" });
    if (r.ok) setSymbols((await r.json()).symbols);
  }

  const notice = staleNotice(data?.meta);
  const last = data?.bars.at(-1);

  return (
    <div className="grid gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
      {/* Watchlist: column on desktop, horizontal strip on mobile */}
      <aside className="rounded-2xl border border-border bg-surface p-3">
        <h2 className="mb-2 px-1 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Watchlist</h2>
        <ul className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible">
          {symbols.map((s) => {
            const q = quotes[s];
            const ch = q?.change_pct;
            return (
              <li key={s} className="group flex shrink-0 items-center">
                <button
                  onClick={() => setSymbol(s)}
                  className={`flex flex-1 items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left font-mono text-[12px] ${s === symbol ? "bg-[#1a1a1a] text-foreground" : "text-[#bdbdbd] hover:bg-[#151515]"}`}
                >
                  <span>{s}</span>
                  <span className={ch == null ? "text-muted" : ch >= 0 ? "text-accent" : "text-[#ff5c5c]"}>
                    {ch == null ? "—" : `${ch >= 0 ? "+" : "−"}${Math.abs(ch).toFixed(1).replace(".", ",")} %`}
                  </span>
                </button>
                <button onClick={() => remove(s)} aria-label={`Quitar ${s}`} className="hidden px-1 text-[11px] text-[#555] hover:text-[#ff5c5c] md:group-hover:block">×</button>
              </li>
            );
          })}
        </ul>
        <form onSubmit={add} className="mt-2 flex gap-1">
          <input value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="Añadir (p. ej. TSLA)" className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1.5 font-mono text-[12px] outline-none focus:border-[#3d4a1c]" />
          <button className="rounded-lg bg-[#1a1a1a] px-2 font-mono text-[12px] text-accent">+</button>
        </form>
        {listError && <p className="mt-1 px-1 text-[11px] text-warn">{listError}</p>}
      </aside>

      <section className="min-w-0 rounded-2xl border border-border bg-surface p-3 md:p-4">
        <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2 className="font-mono text-lg font-semibold">{symbol}</h2>
          {last && <span className="font-mono text-sm text-[#d4d4d4]">{last.c.toLocaleString("es-ES", { maximumFractionDigits: 2 })}</span>}
          <div className="flex rounded-lg border border-border p-0.5">
            {(["1d", "1h"] as const).map((iv) => (
              <button key={iv} onClick={() => setInterval(iv)} className={`rounded-md px-2.5 py-1 font-mono text-[11px] ${iv === interval ? "bg-[#1f1f1f] text-foreground" : "text-muted"}`}>
                {iv === "1d" ? "1D" : "1H"}
              </button>
            ))}
          </div>
          <div className="flex gap-3 font-mono text-[10px]">
            <span className="text-[#f5c518]">SMA 20</span>
            <span className="text-[#00bcd4]">SMA 50</span>
            <span className="text-[#9c7cff]">SMA 200</span>
            <span className="text-[#e8e8e8]">RSI 14</span>
          </div>
          <button onClick={() => { setDraft({ question: `Lee el gráfico diario de ${symbol}: tendencia, medias móviles, RSI y qué riesgos ves, explicado para principiante.`, symbol }); onAskAgent(); }}
            className="rounded-lg border border-accent/40 px-2.5 py-1 font-mono text-[11px] text-accent hover:bg-accent/10">
            Pregúntale al agente
          </button>
          <span className="ml-auto font-mono text-[10px] text-muted">
            {loading ? "Cargando…" : data?.meta.checked_at ? `Datos ${formatAge(data.meta.checked_at)}` : ""}
          </span>
        </div>

        {marks && (
          <p className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-[#5ab0ff]/30 bg-[#5ab0ff]/10 px-3 py-2 text-[12px] text-[#9cd0ff]">
            <span>
              Flechas azules y naranjas: operaciones del backtest de <b>{marks.label}</b> en {symbol}
              {marks.trades.some((x) => x.symbol === symbol) ? "" : " (ninguna en este símbolo)"}.
            </span>
            <button onClick={() => setMarks(null)} className="ml-auto font-mono text-[11px] underline">Quitar</button>
          </p>
        )}
        {notice && <p className="mb-3 rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-[12px] text-warn">{notice}</p>}
        {error && <p className="mb-3 rounded-lg border border-[#ff5c5c]/30 bg-[#ff5c5c]/10 px-3 py-2 text-[12px] text-[#ff9a9a]">{error}</p>}

        {data && data.bars.length ? (
          <PriceChart data={data} markers={markers} />
        ) : (
          <div className="flex h-[420px] items-center justify-center text-sm text-muted">{loading ? "Cargando velas…" : "Sin datos para este símbolo."}</div>
        )}

        <p className="mt-2 text-right font-mono text-[10px] text-[#555]">
          Gráficos por <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer" className="underline hover:text-muted">TradingView</a> Lightweight Charts™
        </p>

        <div className="mt-3">
          <OrderTicket symbol={symbol} lastClose={last?.c ?? null} />
        </div>
      </section>
    </div>
  );
}
