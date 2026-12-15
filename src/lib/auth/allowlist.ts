/**
 * Only the GitHub accounts in ALLOWED_GITHUB_LOGIN may sign in (one login, or several separated by commas).
 * Missing or empty config denies everyone (fail closed).
 */
export function isAllowedLogin(login: unknown, allowed: string | undefined): boolean {
  if (typeof login !== "string" || !login.trim()) return false;
  const want = (allowed ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return want.includes(login.trim().toLowerCase());
}
