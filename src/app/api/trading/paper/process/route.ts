import { NextResponse } from "next/server";
import { denyUnlessAllowed } from "@/lib/auth/guard";
import { processPending, withTx } from "@/lib/paper/repo";

export const dynamic = "force-dynamic";

/** Reviews pending simulated orders against bars that arrived since they were placed. */
export async function POST() {
  const deny = await denyUnlessAllowed();
  if (deny) return deny;
  return NextResponse.json(await withTx((c) => processPending(c)));
}
