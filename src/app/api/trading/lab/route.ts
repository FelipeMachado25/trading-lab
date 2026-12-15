import { NextResponse } from "next/server";
import { denyUnlessAllowed } from "@/lib/auth/guard";
import { activeAdoptions, latestRun, runStrategy } from "@/lib/lab/repo";
import { withTx } from "@/lib/paper/repo";

export const dynamic = "force-dynamic";
const noStore = { headers: { "Cache-Control": "no-store" } };

/** GET: latest tournament + active adoptions. GET ?run=ID&strategy=NAME: one strategy with curve and trades. */
export async function GET(req: Request) {
  const deny = await denyUnlessAllowed();
  if (deny) return deny;
  const q = new URL(req.url).searchParams;
  const run = Number(q.get("run"));
  const strategy = q.get("strategy");
  if (strategy) {
    if (!Number.isInteger(run) || run <= 0 || !/^[A-Za-z0-9_]{1,40}$/.test(strategy)) return NextResponse.json({ error: "Parámetros no válidos." }, { status: 400 });
    const detail = await withTx((c) => runStrategy(c, run, strategy));
    return detail ? NextResponse.json(detail, noStore) : NextResponse.json({ error: "No encontrada." }, { status: 404 });
  }
  const data = await withTx(async (c) => ({ run: await latestRun(c), adoptions: await activeAdoptions(c) }));
  return NextResponse.json(data, noStore);
}
