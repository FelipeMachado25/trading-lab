import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { isAllowedLogin } from "@/lib/auth/allowlist";
import { LOCAL_LOGIN, isLocalMode } from "@/lib/auth/mode";
import { mintPyToken } from "@/lib/auth/pyToken";

export const dynamic = "force-dynamic";

export async function GET() {
  const login = isLocalMode() ? LOCAL_LOGIN : ((await auth())?.user as { login?: unknown } | undefined)?.login;
  if (!isLocalMode() && !isAllowedLogin(login, process.env.ALLOWED_GITHUB_LOGIN)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const secret = process.env.PY_TOKEN_SECRET;
  if (!secret) return NextResponse.json({ error: "PY_TOKEN_SECRET missing" }, { status: 500 });
  return NextResponse.json(mintPyToken(String(login), secret), { headers: { "Cache-Control": "no-store" } });
}
