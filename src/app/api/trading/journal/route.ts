import { NextResponse } from "next/server";
import { denyUnlessAllowed } from "@/lib/auth/guard";
import { journalOverview, journalSeries } from "@/lib/lab/journal";
import { withTx } from "@/lib/paper/repo";

export const dynamic = "force-dynamic";
const noStore = { headers: { "Cache-Control": "no-store" } };

/** GET: journal overview. GET ?run=ID&strategy=NAME: promised vs real, day by day. */
export async function GET(req: Request) {
  const deny = await denyUnlessAllowed();
  if (deny) return deny;
  const q = new URL(req.url).searchParams;
  const strategy = q.get("strategy");
  if (strategy) {
    const run = Number(q.get("run"));
    if (!Number.isInteger(run) || run <= 0 || !/^[A-Za-z0-9_]{1,40}$/.test(strategy)) return NextResponse.json({ error: "Parámetros no válidos." }, { status: 400 });
    return NextResponse.json({ points: await withTx((c) => journalSeries(c, run, strategy)) }, noStore);
  }
  return NextResponse.json(await withTx((c) => journalOverview(c)), noStore);
}
