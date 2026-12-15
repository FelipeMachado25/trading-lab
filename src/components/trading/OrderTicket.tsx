"use client";

import { useState } from "react";
import { getQuotes } from "@/lib/trading/pyClient";
import { currencyOf } from "@/lib/paper/core";
import { money, qtyFmt, usePaper } from "./paper";

/** Simulated order ticket. Orders only ever go to the paper broker. */
export function OrderTicket({ symbol, lastClose }: { symbol: string; lastClose: number | null }) {
  const { summary, sync } = usePaper();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [type, setType] = useState<"market" | "limit">("market");
  const [qty, setQty] = useState("");
  const [limit, setLimit] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sending, setSending] = useState(false);

  const ccy = currencyOf(symbol);
  const held = summary?.valuation.positions.find((p) => p.symbol === symbol)?.qty ?? 0;
  const q = Number(qty.replace(",", "."));
  const px = type === "limit" ? Number(limit.replace(",", ".")) : lastClose ?? 0;
  const fx = ccy === "EUR" ? summary?.eurusd ?? null : 1;
  const estimate = q > 0 && px > 0 && fx ? q * px * fx : null;
  const cap = summary ? summary.config.maxPositionPct * summary.valuation.equity : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setSending(true);
    try {
      await getQuotes([symbol, "EURUSD=X"]).catch(() => null); // place against the freshest bar
      const r = await fetch("/api/trading/paper/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ symbol, side, type, qty: q, limitPrice: type === "limit" ? Number(limit.replace(",", ".")) : null }),
      });
      const body = await r.json();
      if (!r.ok) return setMsg({ ok: false, text: body.error ?? "No se pudo enviar la orden." });
      setMsg({
        ok: true,
        text: type === "market"
          ? `Orden simulada enviada: se ejecutará a la apertura de la próxima vela de ${symbol}.`
          : `Orden límite enviada: se ejecutará si ${symbol} toca ${limit}.`,
      });
      setQty("");
      await sync();
    } finally {
      setSending(false);
    }
  }

  if (!ccy) {
    return <p className="rounded-xl border border-dashed border-border px-3 py-3 text-[12px] text-muted">{symbol} no se puede operar en la simulación (solo acciones y ETF en USD o EUR).</p>;
  }

  return (
    <form onSubmit={submit} className="rounded-xl border border-border bg-background/40 p-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex rounded-lg border border-border p-0.5">
          {(["buy", "sell"] as const).map((s) => (
            <button type="button" key={s} onClick={() => setSide(s)} className={`rounded-md px-3 py-1.5 font-mono text-[12px] ${side === s ? (s === "buy" ? "bg-accent text-black" : "bg-[#ff5c5c] text-black") : "text-muted"}`}>
              {s === "buy" ? "Comprar" : "Vender"}
            </button>
          ))}
        </div>
        <label className="flex flex-col gap-1">
          <span className="font-mono text-[10px] text-muted">Cantidad</span>
          <input inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="0" className="w-24 rounded-lg border border-border bg-background px-2 py-1.5 font-mono text-[13px] outline-none focus:border-[#3d4a1c]" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-mono text-[10px] text-muted">Tipo</span>
          <select value={type} onChange={(e) => setType(e.target.value as "market" | "limit")} className="rounded-lg border border-border bg-background px-2 py-1.5 font-mono text-[13px] outline-none">
            <option value="market">Mercado</option>
            <option value="limit">Límite</option>
          </select>
        </label>
        {type === "limit" && (
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[10px] text-muted">Precio límite ({ccy === "EUR" ? "€" : "$"})</span>
            <input inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder={lastClose?.toFixed(2) ?? ""} className="w-28 rounded-lg border border-border bg-background px-2 py-1.5 font-mono text-[13px] outline-none focus:border-[#3d4a1c]" />
          </label>
        )}
        <button disabled={sending || !(q > 0)} className="rounded-lg bg-[#1f1f1f] px-4 py-2 font-mono text-[12px] text-foreground hover:bg-[#262626] disabled:opacity-40">
          {sending ? "Enviando…" : "Enviar orden simulada"}
        </button>
      </div>
      <p className="mt-2 font-mono text-[10.5px] text-muted">
        {estimate != null && <>≈ {money(estimate)} · </>}
        Tienes {qtyFmt(held)} {symbol}
        {summary && <> · efectivo {money(summary.valuation.cash)} · máx. por posición {money(cap)}</>}
        {summary && <> · comisión {summary.config.commissionEur} € · deslizamiento {(summary.config.slippage * 100).toLocaleString("es-ES")} %</>}
      </p>
      {msg && <p className={`mt-2 text-[12px] ${msg.ok ? "text-accent" : "text-warn"}`}>{msg.text}</p>}
    </form>
  );
}
