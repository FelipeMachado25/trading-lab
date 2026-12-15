import { NextResponse } from "next/server";
import { denyUnlessAllowed } from "@/lib/auth/guard";
import { resetAccount, withTx } from "@/lib/paper/repo";

export const dynamic = "force-dynamic";

export async function POST() {
  const deny = await denyUnlessAllowed();
  if (deny) return deny;
  const acc = await withTx((c) => resetAccount(c));
  return NextResponse.json({ account: acc });
}
