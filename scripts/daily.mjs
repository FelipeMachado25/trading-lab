// Runs the daily job (new bars, journal, pending simulated orders, then starts discovery if configured) against
// your running app. Vercel calls it on a cron; at home, schedule this script (cron, launchd, Task Scheduler).
// Usage: npm run daily   (reads CRON_SECRET from .env.local; APP_URL defaults to http://localhost:3000)
import { readFileSync } from "node:fs";

const env = { ...Object.fromEntries(readFileSync(".env.local", "utf8").split("\n")
  .map((l) => l.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(["']?)(.*?)\2\s*$/)).filter(Boolean).map((m) => [m[1], m[3]])), ...process.env };
if (!env.CRON_SECRET) { console.error("Falta CRON_SECRET en .env.local."); process.exit(1); }
const res = await fetch(new URL("/api/cron/daily", env.APP_URL || "http://localhost:3000"), {
  headers: { Authorization: `Bearer ${env.CRON_SECRET}` }, signal: AbortSignal.timeout(300_000),
});
console.log(res.status, JSON.stringify(await res.json(), null, 1).slice(0, 2000));
process.exit(res.ok ? 0 : 1);
