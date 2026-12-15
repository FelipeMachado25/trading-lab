"use client";

import { useState } from "react";
import { EquityChart } from "./EquityChart";
import { ReplayView } from "./ReplayView";
import { money, qtyFmt, signedMoney, usePaper, type PaperOrder } from "./paper";

const STATUS: Record<PaperOrder["status"], string> = { pending: "Pending", filled: "Filled", cancelled: "Cancelled", rejected: "Rejected" };
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "short", timeZone: "UTC" });
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function Stat({ label, value, tone }: { label: string; value: string; tone?: "up" | "down" }) {
  return (
    <div className="rounded-xl border border-border bg-surface px-3 py-2.5">
      <p className="font-mono text-[10px] uppercase tracking-wider text-muted">{label}</p>
      <p className={`mt-0.5 font-mono text-[15px] ${tone === "up" ? "text-accent" : tone === "down" ? "text-[#ff5c5c]" : "text-foreground"}`}>{value}</p>
    </div>
  );
}

/** Two views: the manual paper portfolio (live, yours) and the historical strategy replay (read-only). */
export function PortfolioTab({ initialView }: { initialView?: string } = {}) {
  const [view, setView] = useState<"paper" | "replay">(initialView === "replay" ? "replay" : "paper");
  return (
    <div className="grid gap-4">
      <div className="flex w-fit rounded-xl border border-border p-1">
        {([["paper", "My paper portfolio"], ["replay", "Strategy replay"]] as const).map(([id, label]) => (
          <button key={id} onClick={() => setView(id)} className={`rounded-lg px-3 py-1.5 font-mono text-[12px] ${view === id ? "bg-[#1f1f1f] text-foreground" : "text-muted hover:text-foreground"}`}>
            {label}
          </button>
        ))}
      </div>
      {view === "replay" ? <ReplayView /> : <PaperPortfolio />}
    </div>
  );
}

function PaperPortfolio() {
  const { summary, syncing, error, sync } = usePaper();
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!summary) return <p className="text-sm text-muted">{error ?? "Loading portfolio…"}</p>;

  const v = summary.valuation;
  const total = v.equity - summary.account.startingCash;
  const curve = summary.curve ?? [];
  const spyRet = curve.length ? curve.at(-1)!.spy / summary.account.startingCash - 1 : null;
  const myRet = v.equity / summary.account.startingCash - 1;
  const pending = summary.orders.filter((o) => o.status === "pending");
  const history = summary.orders.filter((o) => o.status !== "pending");
  const tone = (x: number) => (x > 0 ? "up" : x < 0 ? "down" : undefined);
  const pct = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(2)}%`;

  async function cancel(id: number) {
    setBusy(true);
    await fetch(`/api/trading/paper/orders?id=${id}`, { method: "DELETE" });
    await sync();
    setBusy(false);
  }
  async function reset() {
    setBusy(true);
    await fetch("/api/trading/paper/reset", { method: "POST" });
    setConfirmReset(false);
    await sync();
    setBusy(false);
  }

  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Stat label="Total value" value={money(v.equity)} />
        <Stat label="Cash" value={money(v.cash)} />
        <Stat label="Realized P&L" value={signedMoney(summary.realized)} tone={tone(summary.realized)} />
        <Stat label="Unrealized P&L" value={signedMoney(v.unrealized)} tone={tone(v.unrealized)} />
        <Stat label="Return vs SPY" value={`${pct(myRet)}${spyRet != null ? ` · SPY ${pct(spyRet)}` : ""}`} tone={tone(total)} />
      </div>

      <section className="rounded-2xl border border-border bg-surface p-3 md:p-4">
        <div className="mb-2 flex items-center gap-3">
          <h3 className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Equity curve</h3>
          <span className="font-mono text-[10px] text-accent">— Portfolio</span>
          <span className="font-mono text-[10px] text-[#6b6b6b]">- - SPY, same capital</span>
        </div>
        {curve.length > 1 ? <EquityChart points={curve} /> : <p className="py-10 text-center text-sm text-muted">The curve appears from the account’s second day.</p>}
      </section>

      <section className="overflow-x-auto rounded-2xl border border-border bg-surface p-3 md:p-4">
        <h3 className="mb-2 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Positions</h3>
        {v.positions.length ? (
          <table className="w-full min-w-[560px] font-mono text-[12px]">
            <thead className="text-left text-[10px] text-muted">
              <tr><th className="py-1 font-normal">Symbol</th><th className="font-normal">Qty</th><th className="font-normal">Avg cost</th><th className="font-normal">Last</th><th className="font-normal">Value</th><th className="font-normal">P&L</th><th className="font-normal">% of portfolio</th></tr>
            </thead>
            <tbody>
              {v.positions.map((p) => (
                <tr key={p.symbol} className="border-t border-border">
                  <td className="py-1.5">{p.symbol}</td><td>{qtyFmt(p.qty)}</td><td>{money(p.avgCost)}</td><td>{money(p.last)}</td><td>{money(p.value)}</td>
                  <td className={p.unrealized >= 0 ? "text-accent" : "text-[#ff5c5c]"}>{signedMoney(p.unrealized)}</td>
                  <td>{((p.value / v.equity) * 100).toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="text-sm text-muted">No positions. Buy from the Market tab.</p>}
      </section>

      {pending.length > 0 && (
        <section className="rounded-2xl border border-border bg-surface p-3 md:p-4">
          <h3 className="mb-2 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Pending orders</h3>
          <ul className="grid gap-1.5">
            {pending.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-2 font-mono text-[12px]">
                <span className={o.side === "buy" ? "text-accent" : "text-[#ff5c5c]"}>{o.side === "buy" ? "Buy" : "Sell"}</span>
                <span>{qtyFmt(o.qty)} {o.symbol}</span>
                <span className="text-muted">{o.type === "market" ? "market, at the next open" : `limit ${o.limitPrice}`}</span>
                <span className="text-[#555]">{when(o.createdAt)}</span>
                <button disabled={busy} onClick={() => cancel(o.id)} className="ml-auto text-[11px] text-muted hover:text-[#ff5c5c]">Cancel</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="overflow-x-auto rounded-2xl border border-border bg-surface p-3 md:p-4">
        <h3 className="mb-2 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">History</h3>
        {history.length ? (
          <table className="w-full min-w-[620px] font-mono text-[12px]">
            <thead className="text-left text-[10px] text-muted">
              <tr><th className="py-1 font-normal">Date</th><th className="font-normal">Trade</th><th className="font-normal">Price</th><th className="font-normal">Fee</th><th className="font-normal">P&L</th><th className="font-normal">Status</th></tr>
            </thead>
            <tbody>
              {history.map((o) => (
                <tr key={o.id} className="border-t border-border align-top">
                  <td className="py-1.5">{o.fill ? day(o.fill.barTs) : when(o.closedAt ?? o.createdAt)}</td>
                  <td><span className={o.side === "buy" ? "text-accent" : "text-[#ff5c5c]"}>{o.side === "buy" ? "Buy" : "Sell"}</span> {qtyFmt(o.qty)} {o.symbol}</td>
                  <td>{o.fill ? money(o.fill.priceUsd) : "—"}</td>
                  <td>{o.fill ? money(o.fill.commissionUsd) : "—"}</td>
                  <td>{o.fill && o.side === "sell" ? <span className={o.fill.realizedPnl >= 0 ? "text-accent" : "text-[#ff5c5c]"}>{signedMoney(o.fill.realizedPnl)}</span> : "—"}</td>
                  <td className="text-muted">{STATUS[o.status]}{o.reason ? ` · ${o.reason}` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="text-sm text-muted">No trades yet.</p>}
      </section>

      <div className="flex flex-wrap items-center gap-3">
        {confirmReset ? (
          <>
            <span className="text-[12px] text-warn">Pending orders are cancelled and the account goes back to {money(summary.config.startingCash)} with no positions.</span>
            <button disabled={busy} onClick={reset} className="rounded-lg bg-[#ff5c5c] px-3 py-1.5 font-mono text-[12px] text-black">Yes, reset</button>
            <button onClick={() => setConfirmReset(false)} className="font-mono text-[12px] text-muted">No</button>
          </>
        ) : (
          <button onClick={() => setConfirmReset(true)} className="rounded-lg border border-border px-3 py-1.5 font-mono text-[12px] text-muted hover:text-foreground">Reset account</button>
        )}
        <span className="ml-auto font-mono text-[10px] text-[#555]">{syncing ? "Checking orders…" : `Account opened ${day(summary.account.createdAt)}`}</span>
      </div>
    </div>
  );
}
