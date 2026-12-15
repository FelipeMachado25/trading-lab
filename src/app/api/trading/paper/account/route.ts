import { NextResponse } from "next/server";
import { denyUnlessAllowed } from "@/lib/auth/guard";
import { accountCurve, accountSummary, withTx } from "@/lib/paper/repo";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const deny = await denyUnlessAllowed();
  if (deny) return deny;
  const curve = new URL(req.url).searchParams.get("curve") === "1";
  const data = await withTx(async (c) => ({ ...(await accountSummary(c)), curve: curve ? await accountCurve(c) : undefined }));
  return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
}
