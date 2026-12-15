"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { getQuotes } from "@/lib/trading/pyClient";
import type { PaperConfig, Valuation } from "@/lib/paper/core";

export interface PaperOrder {
  id: number; symbol: string; side: "buy" | "sell"; type: "market" | "limit"; qty: number; limitPrice: number | null;
  status: "pending" | "filled" | "cancelled" | "rejected"; reason: string | null; createdAt: string; closedAt: string | null;
  fill: { barTs: string; priceLocal: number; priceUsd: number; commissionUsd: number; realizedPnl: number } | null;
}
export interface PaperSummary {
  account: { id: number; startingCash: number; createdAt: string };
  config: PaperConfig;
  valuation: Valuation;
  realized: number;
  eurusd: number | null;
  orders: PaperOrder[];
  watchSymbols: string[];
  curve?: { ts: string; equity: number; spy: number }[];
}

interface Ctx {
  summary: PaperSummary | null;
  syncing: boolean;
  error: string | null;
  version: number; // bumps after every sync, so views can refetch their own data
  sync: () => Promise<void>;
}

const PaperCtx = createContext<Ctx | null>(null);

export function usePaper() {
  const c = useContext(PaperCtx);
  if (!c) throw new Error("usePaper outside PaperProvider");
  return c;
}

async function getAccount(): Promise<PaperSummary> {
  const r = await fetch("/api/trading/paper/account?curve=1", { cache: "no-store" });
  if (!r.ok) throw new Error("No se pudo leer la cartera");
  return r.json();
}

/**
 * Pending orders are reviewed when the section opens and on every refresh (spec rule 2):
 * refresh the bars of held/pending symbols + EURUSD + SPY, then let the server fill what it can.
 */
export function PaperProvider({ refreshKey, children }: { refreshKey: number; children: React.ReactNode }) {
  const [summary, setSummary] = useState<PaperSummary | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const busy = useRef(false);

  const sync = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setSyncing(true);
    try {
      const first = await getAccount();
      await getQuotes(first.watchSymbols).catch(() => null); // offline: work with the cache
      await fetch("/api/trading/paper/process", { method: "POST" });
      setSummary(await getAccount());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      busy.current = false;
      setSyncing(false);
      setVersion((v) => v + 1);
    }
  }, []);

  useEffect(() => {
    const id = setTimeout(sync, 0);
    return () => clearTimeout(id);
  }, [sync, refreshKey]);

  return <PaperCtx.Provider value={{ summary, syncing, error, version, sync }}>{children}</PaperCtx.Provider>;
}

const usd = new Intl.NumberFormat("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? "—" : `${usd.format(x)} $`);
export const signedMoney = (x: number) => `${x >= 0 ? "+" : "−"}${usd.format(Math.abs(x))} $`;
export const qtyFmt = (q: number) => q.toLocaleString("es-ES", { maximumFractionDigits: 4 });
