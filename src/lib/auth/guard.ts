import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { isAllowedLogin } from "./allowlist";
import { isLocalMode } from "./mode";

/** Returns a 401 response when the caller is not an allowed user, otherwise null.
 * In local mode the proxy has already refused requests that do not come from this machine. */
export async function denyUnlessAllowed(): Promise<NextResponse | null> {
  if (isLocalMode()) return null;
  const s = await auth();
  const login = (s?.user as { login?: unknown } | undefined)?.login;
  return isAllowedLogin(login, process.env.ALLOWED_GITHUB_LOGIN) ? null : NextResponse.json({ error: "unauthorized" }, { status: 401 });
}
