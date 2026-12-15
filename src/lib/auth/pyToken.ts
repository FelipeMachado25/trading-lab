import { createHmac } from "node:crypto";

/** Short-lived token for the Python API. Mirror of tradinglab/auth.py (same format, same vector in tests). */
export function signPyToken(payload: { sub: string; exp: number }, secret: string): string {
  const body = Buffer.from(JSON.stringify({ sub: payload.sub, exp: payload.exp })).toString("base64url");
  const mac = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${mac}`;
}

export const PY_TOKEN_TTL_S = 600;

export function mintPyToken(login: string, secret: string, nowMs = Date.now()) {
  const exp = Math.floor(nowMs / 1000) + PY_TOKEN_TTL_S;
  return { token: signPyToken({ sub: login, exp }, secret), exp };
}
