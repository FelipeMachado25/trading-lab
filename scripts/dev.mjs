// Local development / self-hosting: the Python API (uvicorn) and Next.js together, one command.
// Usage: npm run dev:all   (reads .env.local; PY_DEV_URL defaults to http://127.0.0.1:8000)
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const venv = path.join(root, ".venv", "bin", "uvicorn");
const uvicorn = existsSync(venv) ? venv : "uvicorn";
const port = process.env.PY_PORT || "8000";
const fileEnv = existsSync(path.join(root, ".env.local"))
  ? Object.fromEntries(readFileSync(path.join(root, ".env.local"), "utf8").split("\n")
    .map((l) => l.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(["']?)(.*?)\2\s*$/)).filter(Boolean).map((m) => [m[1], m[3]]))
  : {};
const env = { ...fileEnv, ...process.env, PY_DEV_URL: process.env.PY_DEV_URL || `http://127.0.0.1:${port}` };

const procs = [
  spawn(uvicorn, ["index:app", "--app-dir", "api/py", "--host", "127.0.0.1", "--port", port], { cwd: root, env, stdio: "inherit" }),
  spawn("npx", ["next", "dev"], { cwd: root, env, stdio: "inherit" }),
];
const stop = () => procs.forEach((p) => p.kill("SIGTERM"));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
for (const p of procs) p.on("exit", (code) => { stop(); process.exit(code ?? 0); });
