// Applies db/migrations/*.sql in name order, each once, each in its own transaction.
// Usage: DATABASE_URL=... node db/migrate.mjs
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = path.join(HERE, "migrations");

/** @param {{ query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> }} client */
export async function runMigrations(client, dir = MIGRATIONS_DIR) {
  await client.query(
    "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
  );
  const done = new Set((await client.query("select name from schema_migrations")).rows.map((r) => r.name));
  const files = (await readdir(dir)).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
  const applied = [];
  for (const name of files) {
    if (done.has(name)) continue;
    const sql = await readFile(path.join(dir, name), "utf8");
    await client.query("begin");
    try {
      await client.query(sql);
      await client.query("insert into schema_migrations (name) values ($1)", [name]);
      await client.query("commit");
      applied.push(name);
    } catch (err) {
      await client.query("rollback");
      throw new Error(`Migration ${name} failed: ${err.message}`);
    }
  }
  return applied;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = process.env.DATABASE_URL;
  if (!url && process.argv.includes("--if-env")) {
    console.log("Sin DATABASE_URL: migraciones omitidas.");
    process.exit(0);
  }
  if (!url) {
    console.error("Falta DATABASE_URL.");
    process.exit(1);
  }
  // Same rule as src/lib/db.ts: Neon's driver for *.neon.tech (or DB_DRIVER=neon), node-postgres for anything else.
  let neonHost = false;
  try { neonHost = new URL(url).hostname.endsWith(".neon.tech"); } catch { /* not a URL: pg will report it */ }
  const useNeon = process.env.DB_DRIVER ? process.env.DB_DRIVER === "neon" : neonHost;
  const { Pool } = useNeon ? await import("@neondatabase/serverless") : (await import("pg")).default;
  const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 10_000 });
  const client = await pool.connect();
  try {
    const applied = await runMigrations(client);
    console.log(applied.length ? `Aplicadas: ${applied.join(", ")}` : "Nada que aplicar.");
  } finally {
    client.release();
    await pool.end();
  }
}
