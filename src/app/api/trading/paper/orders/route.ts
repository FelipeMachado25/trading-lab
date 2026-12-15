import { NextResponse } from "next/server";
import { denyUnlessAllowed } from "@/lib/auth/guard";
import { cancelOrder, placeOrder, withTx } from "@/lib/paper/repo";
import { normalizeSymbol } from "@/lib/trading/symbols";

export const dynamic = "force-dynamic";

/** Places a SIMULATED order. Nothing here talks to any real broker. */
export async function POST(req: Request) {
  const deny = await denyUnlessAllowed();
  if (deny) return deny;
  const b = await req.json().catch(() => ({}));
  const symbol = normalizeSymbol(b?.symbol);
  if (!symbol) return NextResponse.json({ error: "Símbolo no válido." }, { status: 400 });
  const res = await withTx((c) =>
    placeOrder(c, {
      symbol,
      side: b.side,
      type: b.type,
      qty: Number(b.qty),
      limitPrice: b.type === "limit" ? Number(b.limitPrice) : null,
    }),
  );
  return "error" in res ? NextResponse.json(res, { status: 400 }) : NextResponse.json(res);
}

export async function DELETE(req: Request) {
  const deny = await denyUnlessAllowed();
  if (deny) return deny;
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "Orden no válida." }, { status: 400 });
  const ok = await withTx((c) => cancelOrder(c, id));
  return ok ? NextResponse.json({ ok }) : NextResponse.json({ error: "La orden ya no está pendiente." }, { status: 409 });
}
