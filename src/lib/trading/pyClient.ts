"use client";

import type { DataMeta } from "./format";

let cached: { token: string; exp: number } | null = null;

async function token(force = false): Promise<string> {
  if (!force && cached && cached.exp * 1000 - Date.now() > 60_000) return cached.token;
  const r = await fetch("/api/trading/token", { cache: "no-store" });
  if (!r.ok) throw new Error("Could not authorize the data request");
  cached = await r.json();
  return cached!.token;
}

async function pyGet<T>(path: string, timeoutMs = 60_000, init: { method?: string; body?: unknown } = {}): Promise<T> {
  for (const force of [false, true]) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = { Authorization: `Bearer ${await token(force)}` };
      if (init.body !== undefined) headers["content-type"] = "application/json";
      const r = await fetch(path, {
        method: init.method ?? "GET", headers, signal: ctrl.signal, cache: "no-store",
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
      if (r.status === 401 && !force) continue;
      if (!r.ok) throw new Error(`Error ${r.status} while loading data`);
      return (await r.json()) as T;
    } finally {
      clearTimeout(t);
    }
  }
  throw new Error("Not authorized");
}

export interface Bar { t: string | number; o: number; h: number; l: number; c: number; v: number }
export interface BarsResponse {
  symbol: string;
  interval: "1d" | "1h";
  bars: Bar[];
  indicators: { sma20: (number | null)[]; sma50: (number | null)[]; sma200: (number | null)[]; rsi14: (number | null)[] };
  meta: DataMeta;
}
export interface Quote extends DataMeta { symbol: string; last: number | null; change_pct: number | null }

export const getBars = (symbol: string, interval: "1d" | "1h") =>
  pyGet<BarsResponse>(`/api/py/bars?symbol=${encodeURIComponent(symbol)}&interval=${interval}`);

export const getQuotes = (symbols: string[]) =>
  pyGet<{ quotes: Quote[] }>(`/api/py/quotes?symbols=${symbols.map(encodeURIComponent).join(",")}`);

/** Laboratory, step 1: one symbol per call, so no call gets near the function time limit. */
export const labPrepare = (symbol: string) =>
  pyGet<{ symbol: string; bars: number; source: string; stale: boolean; error: string | null }>(
    `/api/py/lab/prepare?symbol=${encodeURIComponent(symbol)}`, 60_000, { method: "POST" });

/** Laboratory, step 2: every strategy from the cache, stored as a run. */
export const labRun = (symbols: string[]) =>
  pyGet<{ id: number; seconds: number; symbols: number; skipped: string[]; best: string | null; strategies: string[] }>(
    "/api/py/lab/run", 120_000, { method: "POST", body: { symbols } });

/** Laboratory, step 3: walk-forward validation of one strategy of a stored run. */
export const labWalkForward = (runId: number, strategy: string) =>
  pyGet<{ strategy: string; adoptable: boolean; testReturn: number; spyTestReturn: number; currentParams: Record<string, number> }>(
    "/api/py/lab/walkforward", 240_000, { method: "POST", body: { run_id: runId, strategy } });

export interface ProposalVerdict {
  id: number; name: string | null; label: string; status: "accepted" | "rejected" | "invalid"; reasons: string[];
  spec: { name?: string; idea?: string; entry?: string; exit?: string | null; params?: Record<string, number> };
  result: null | { score: number; full: { totalReturn: number; maxDrawdown: number; trades: number }; walkForward: { totalReturn: number; sharpe: number }; spyWalkForward: number };
}

/** Phase 6: evaluate proposals (the agent's or the user's own) with the data of a stored run. */
export const labProposals = (runId: number, proposals: unknown[], source: "agent" | "manual") =>
  pyGet<{ runId: number; results: ProposalVerdict[]; ignored: number; max: number; thresholds: { minScore: number; minWfSharpe: number } }>(
    "/api/py/lab/proposals", 280_000, { method: "POST", body: { run_id: runId, proposals, source } });

export interface ReplayMetrics {
  start: number; end: number; totalReturn: number; cagr: number; maxDrawdown: number; volatility: number; sharpe: number;
  timeInvested: number; trades: number; fees: number; slippage: number; costs: number;
}
export interface ReplayStrategy {
  key: "spy" | "watchlist" | "accepted" | "nearMiss"; label: string; description: string; metrics: ReplayMetrics;
  equity: [string, number][]; drawdown: [string, number][]; params?: { from: string; params: Record<string, number> }[];
}
export interface ReplayResponse {
  label: string; asOf: string; start: string; end: string; capital: number; returns: string;
  costs: { feePerOrder: number; slippage: number }; strategies: ReplayStrategy[]; insights: string[];
  method: string; plainSpy: number; footnote: string; tableNote: string;
}
/** Historical replay of four strategies (read-only). The first call computes it on the server (up to ~1 min). */
export const getReplay = () => pyGet<ReplayResponse>("/api/py/replay", 240_000);
