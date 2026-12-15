import { NextResponse } from "next/server";
import { denyUnlessAllowed } from "@/lib/auth/guard";
import { sql } from "@/lib/db";
import { normalizeSymbol } from "@/lib/trading/symbols";

export const dynamic = "force-dynamic";


async function list() {
  const rows = (await sql()`select symbol from watchlist order by position, symbol`) as { symbol: string }[];
  return rows.map((r) => r.symbol);
}

export async function GET() {
  const deny = await denyUnlessAllowed();
  if (deny) return deny;
  return NextResponse.json({ symbols: await list() });
}

export async function POST(req: Request) {
  const deny = await denyUnlessAllowed();
  if (deny) return deny;
  const body = await req.json().catch(() => ({}));
  const symbol = normalizeSymbol(body?.symbol);
  if (!symbol) return NextResponse.json({ error: "Símbolo no válido" }, { status: 400 });
  const count = (await sql()`select count(*)::int as n from watchlist`) as { n: number }[];
  if (count[0].n >= 40) return NextResponse.json({ error: "Máximo 40 símbolos" }, { status: 400 });
  await sql()`insert into watchlist (symbol, position)
              values (${symbol}, (select coalesce(max(position), 0) + 1 from watchlist))
              on conflict (symbol) do nothing`;
  return NextResponse.json({ symbols: await list() });
}

export async function DELETE(req: Request) {
  const deny = await denyUnlessAllowed();
  if (deny) return deny;
  const symbol = normalizeSymbol(new URL(req.url).searchParams.get("symbol"));
  if (!symbol) return NextResponse.json({ error: "Símbolo no válido" }, { status: 400 });
  await sql()`delete from watchlist where symbol = ${symbol}`;
  return NextResponse.json({ symbols: await list() });
}
