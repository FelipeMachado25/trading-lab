"use client";

import { useState } from "react";
import { EquityChart } from "./EquityChart";
import { money, qtyFmt, signedMoney, usePaper, type PaperOrder } from "./paper";

const STATUS: Record<PaperOrder["status"], string> = { pending: "Pendiente", filled: "Ejecutada", cancelled: "Cancelada", rejected: "Rechazada" };
const day = (iso: string) => new Date(iso).toLocaleDateString("es-ES", { day: "numeric", month: "short", timeZone: "UTC" });
const when = (iso: string) => new Date(iso).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function Stat({ label, value, tone }: { label: string; value: string; tone?: "up" | "down" }) {
  return (
    <div className="rounded-xl border border-border bg-surface px-3 py-2.5">
      <p className="font-mono text-[10px] uppercase tracking-wider text-muted">{label}</p>
      <p className={`mt-0.5 font-mono text-[15px] ${tone === "up" ? "text-accent" : tone === "down" ? "text-[#ff5c5c]" : "text-foreground"}`}>{value}</p>
    </div>
  );
}

export function PortfolioTab() {
  const { summary, syncing, error, sync } = usePaper();
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!summary) return <p className="text-sm text-muted">{error ?? "Cargando cartera…"}</p>;

  const v = summary.valuation;
  const total = v.equity - summary.account.startingCash;
  const curve = summary.curve ?? [];
  const spyRet = curve.length ? curve.at(-1)!.spy / summary.account.startingCash - 1 : null;
  const myRet = v.equity / summary.account.startingCash - 1;
  const pending = summary.orders.filter((o) => o.status === "pending");
  const history = summary.orders.filter((o) => o.status !== "pending");
  const tone = (x: number) => (x > 0 ? "up" : x < 0 ? "down" : undefined);
  const pct = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(2).replace(".", ",")} %`;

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
        <Stat label="Valor total" value={money(v.equity)} />
        <Stat label="Efectivo" value={money(v.cash)} />
        <Stat label="P&L realizado" value={signedMoney(summary.realized)} tone={tone(summary.realized)} />
        <Stat label="P&L no realizado" value={signedMoney(v.unrealized)} tone={tone(v.unrealized)} />
        <Stat label="Rentabilidad vs SPY" value={`${pct(myRet)}${spyRet != null ? ` · SPY ${pct(spyRet)}` : ""}`} tone={tone(total)} />
      </div>

      <section className="rounded-2xl border border-border bg-surface p-3 md:p-4">
        <div className="mb-2 flex items-center gap-3">
          <h3 className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Curva de capital</h3>
          <span className="font-mono text-[10px] text-accent">— Cartera</span>
          <span className="font-mono text-[10px] text-[#6b6b6b]">- - SPY con el mismo capital</span>
        </div>
        {curve.length > 1 ? <EquityChart points={curve} /> : <p className="py-10 text-center text-sm text-muted">La curva aparece a partir del segundo día de la cuenta.</p>}
      </section>

      <section className="overflow-x-auto rounded-2xl border border-border bg-surface p-3 md:p-4">
        <h3 className="mb-2 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Posiciones</h3>
        {v.positions.length ? (
          <table className="w-full min-w-[560px] font-mono text-[12px]">
            <thead className="text-left text-[10px] text-muted">
              <tr><th className="py-1 font-normal">Símbolo</th><th className="font-normal">Cantidad</th><th className="font-normal">Coste medio</th><th className="font-normal">Último</th><th className="font-normal">Valor</th><th className="font-normal">P&L</th><th className="font-normal">% cartera</th></tr>
            </thead>
            <tbody>
              {v.positions.map((p) => (
                <tr key={p.symbol} className="border-t border-border">
                  <td className="py-1.5">{p.symbol}</td><td>{qtyFmt(p.qty)}</td><td>{money(p.avgCost)}</td><td>{money(p.last)}</td><td>{money(p.value)}</td>
                  <td className={p.unrealized >= 0 ? "text-accent" : "text-[#ff5c5c]"}>{signedMoney(p.unrealized)}</td>
                  <td>{((p.value / v.equity) * 100).toFixed(1).replace(".", ",")} %</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="text-sm text-muted">Sin posiciones. Compra desde la pestaña Mercado.</p>}
      </section>

      {pending.length > 0 && (
        <section className="rounded-2xl border border-border bg-surface p-3 md:p-4">
          <h3 className="mb-2 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Órdenes pendientes</h3>
          <ul className="grid gap-1.5">
            {pending.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-2 font-mono text-[12px]">
                <span className={o.side === "buy" ? "text-accent" : "text-[#ff5c5c]"}>{o.side === "buy" ? "Compra" : "Venta"}</span>
                <span>{qtyFmt(o.qty)} {o.symbol}</span>
                <span className="text-muted">{o.type === "market" ? "a mercado, en la próxima apertura" : `límite ${o.limitPrice}`}</span>
                <span className="text-[#555]">{when(o.createdAt)}</span>
                <button disabled={busy} onClick={() => cancel(o.id)} className="ml-auto text-[11px] text-muted hover:text-[#ff5c5c]">Cancelar</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="overflow-x-auto rounded-2xl border border-border bg-surface p-3 md:p-4">
        <h3 className="mb-2 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Historial</h3>
        {history.length ? (
          <table className="w-full min-w-[620px] font-mono text-[12px]">
            <thead className="text-left text-[10px] text-muted">
              <tr><th className="py-1 font-normal">Fecha</th><th className="font-normal">Operación</th><th className="font-normal">Precio</th><th className="font-normal">Comisión</th><th className="font-normal">P&L</th><th className="font-normal">Estado</th></tr>
            </thead>
            <tbody>
              {history.map((o) => (
                <tr key={o.id} className="border-t border-border align-top">
                  <td className="py-1.5">{o.fill ? day(o.fill.barTs) : when(o.closedAt ?? o.createdAt)}</td>
                  <td><span className={o.side === "buy" ? "text-accent" : "text-[#ff5c5c]"}>{o.side === "buy" ? "Compra" : "Venta"}</span> {qtyFmt(o.qty)} {o.symbol}</td>
                  <td>{o.fill ? money(o.fill.priceUsd) : "—"}</td>
                  <td>{o.fill ? money(o.fill.commissionUsd) : "—"}</td>
                  <td>{o.fill && o.side === "sell" ? <span className={o.fill.realizedPnl >= 0 ? "text-accent" : "text-[#ff5c5c]"}>{signedMoney(o.fill.realizedPnl)}</span> : "—"}</td>
                  <td className="text-muted">{STATUS[o.status]}{o.reason ? ` · ${o.reason}` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="text-sm text-muted">Todavía no hay operaciones.</p>}
      </section>

      <div className="flex flex-wrap items-center gap-3">
        {confirmReset ? (
          <>
            <span className="text-[12px] text-warn">Se cancelan las órdenes pendientes y la cuenta vuelve a {money(summary.config.startingCash)} sin posiciones.</span>
            <button disabled={busy} onClick={reset} className="rounded-lg bg-[#ff5c5c] px-3 py-1.5 font-mono text-[12px] text-black">Sí, reiniciar</button>
            <button onClick={() => setConfirmReset(false)} className="font-mono text-[12px] text-muted">No</button>
          </>
        ) : (
          <button onClick={() => setConfirmReset(true)} className="rounded-lg border border-border px-3 py-1.5 font-mono text-[12px] text-muted hover:text-foreground">Reiniciar cuenta</button>
        )}
        <span className="ml-auto font-mono text-[10px] text-[#555]">{syncing ? "Revisando órdenes…" : `Cuenta abierta el ${day(summary.account.createdAt)}`}</span>
      </div>
    </div>
  );
}
