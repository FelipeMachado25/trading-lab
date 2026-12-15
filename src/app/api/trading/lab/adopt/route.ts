import { NextResponse } from "next/server";
import { denyUnlessAllowed } from "@/lib/auth/guard";
import { adopt, retire } from "@/lib/lab/repo";
import { withTx } from "@/lib/paper/repo";

export const dynamic = "force-dynamic";

/** Adopts a strategy in simulation (it is tracked, never sent anywhere). */
export async function POST(req: Request) {
  const deny = await denyUnlessAllowed();
  if (deny) return deny;
  const body = await req.json().catch(() => null);
  const runId = Number(body?.runId);
  const strategy = typeof body?.strategy === "string" ? body.strategy : "";
  if (!Number.isInteger(runId) || runId <= 0 || !/^[A-Za-z0-9_]{1,40}$/.test(strategy)) return NextResponse.json({ error: "Parámetros no válidos." }, { status: 400 });
  const res = await withTx((c) => adopt(c, runId, strategy));
  return "error" in res ? NextResponse.json(res, { status: 422 }) : NextResponse.json(res);
}

export async function DELETE(req: Request) {
  const deny = await denyUnlessAllowed();
  if (deny) return deny;
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "Parámetros no válidos." }, { status: 400 });
  const ok = await withTx((c) => retire(c, id));
  return ok ? NextResponse.json({ ok }) : NextResponse.json({ error: "No encontrada." }, { status: 404 });
}
