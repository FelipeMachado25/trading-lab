import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { isLocalMode, localRequestAllowed } from "@/lib/auth/mode";

// AUTH_MODE=local: no login, but only for requests from this computer. Otherwise, GitHub login (src/auth.ts).
const localProxy = (req: NextRequest) =>
  localRequestAllowed(req.headers.get("host"))
    ? NextResponse.next()
    : new NextResponse("AUTH_MODE=local solo acepta peticiones desde este ordenador.", { status: 403 });

export const proxy = isLocalMode() ? localProxy : auth;

// Everything requires login except the auth endpoints, the login page and static assets.
// /api/py is guarded by its own short-lived HMAC token (tradinglab/auth.py); /api/cron by CRON_SECRET.
export const config = {
  matcher: ["/((?!api/auth|api/py|api/cron|login|_next/static|_next/image|favicon.ico).*)"],
};
