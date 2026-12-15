import { neon, Pool as NeonPool } from "@neondatabase/serverless";
import pg from "pg";

/**
 * Two drivers behind one interface:
 * - Neon's serverless driver (HTTP/WebSocket) for Neon databases, the right choice on Vercel;
 * - node-postgres (`pg`) for any other Postgres: a local install, Docker, Supabase, RDS…
 * DB_DRIVER=neon|pg forces one; otherwise a *.neon.tech host picks Neon and anything else picks pg.
 */
export type Driver = "neon" | "pg";

/** The part of a pooled client this app uses (both drivers satisfy it). */
export interface PoolClient {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query(text: string, params?: unknown[]): Promise<{ rows: any[]; rowCount?: number | null }>;
}

export function driverFor(url: string, forced = process.env.DB_DRIVER): Driver {
  if (forced === "neon" || forced === "pg") return forced;
  try {
    return new URL(url).hostname.endsWith(".neon.tech") ? "neon" : "pg";
  } catch {
    return "pg";
  }
}

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return url;
}

// One long-lived pool per process for pg (a normal server); Neon pools are short-lived (serverless).
let pgPool: pg.Pool | null = null;
function sharedPgPool(url: string): pg.Pool {
  pgPool ??= new pg.Pool({ connectionString: url, connectionTimeoutMillis: 10_000, max: 10 });
  return pgPool;
}

/** Tagged template + `.query(text, params)`, both resolving to the rows. */
export interface Sql {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (strings: TemplateStringsArray, ...values: unknown[]): Promise<any[]>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query(text: string, params?: unknown[]): Promise<any[]>;
}

/** Builds "$1, $2…" placeholders from a tagged template. */
export function placeholders(strings: TemplateStringsArray | string[]): string {
  return strings.reduce((acc, s, i) => acc + (i ? `$${i}` : "") + s, "");
}

export function sql(): Sql {
  const url = databaseUrl();
  if (driverFor(url) === "neon") return neon(url) as unknown as Sql;
  const pool = sharedPgPool(url);
  const query = async (text: string, params?: unknown[]) => (await pool.query(text, params as unknown[])).rows;
  const tag = (strings: TemplateStringsArray, ...values: unknown[]) => query(placeholders(strings), values);
  return Object.assign(tag, { query });
}

/** Runs `fn` in one transaction. */
export async function withTx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const url = databaseUrl();
  const neonPool = driverFor(url) === "neon" ? new NeonPool({ connectionString: url, connectionTimeoutMillis: 10_000 }) : null;
  const c = neonPool ? await neonPool.connect() : await sharedPgPool(url).connect();
  try {
    await c.query("begin");
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
    if (neonPool) await neonPool.end();
  }
}
