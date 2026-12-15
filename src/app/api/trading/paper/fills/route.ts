import { NextResponse } from "next/server";
import { denyUnlessAllowed } from "@/lib/auth/guard";
import { symbolFills, withTx } from "@/lib/paper/repo";
import { normalizeSymbol } from "@/lib/trading/symbols";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const deny = await denyUnlessAllowed();
  if (deny) return deny;
  const symbol = normalizeSymbol(new URL(req.url).searchParams.get("symbol"));
  if (!symbol) return NextResponse.json({ error: "Símbolo no válido." }, { status: 400 });
  return NextResponse.json({ fills: await withTx((c) => symbolFills(c, symbol)) });
}
