/**
 * Access control, configured by environment:
 * - AUTH_MODE=github (default): GitHub login; only the accounts in ALLOWED_GITHUB_LOGIN (comma-separated) get in.
 * - AUTH_MODE=local: no login, for running the lab on your own computer. Requests are only accepted from
 *   localhost unless AUTH_LOCAL_ALLOW_REMOTE=1 (e.g. behind your own VPN). Never use it on a public deployment.
 */
export const LOCAL_LOGIN = "local";

type Env = Record<string, string | undefined>;

export function isLocalMode(env: Env = process.env): boolean {
  return (env.AUTH_MODE ?? "").trim().toLowerCase() === "local";
}

/** The login the Python API must accept (it is the `sub` of the short-lived token). */
export function allowedLogins(env: Env = process.env): string | undefined {
  return isLocalMode(env) ? LOCAL_LOGIN : env.ALLOWED_GITHUB_LOGIN;
}

/** Host header of a request from this machine: localhost, 127.0.0.1 or ::1, with or without port. */
export function isLocalHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const h = host.trim().toLowerCase().replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "127.0.0.1" || h === "::1";
}

export function localRequestAllowed(host: string | null | undefined, env: Env = process.env): boolean {
  return isLocalHost(host) || env.AUTH_LOCAL_ALLOW_REMOTE === "1";
}
