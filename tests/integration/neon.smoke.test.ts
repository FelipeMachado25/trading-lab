import { describe, expect, it } from "vitest";
import { runMigrations } from "../../db/migrate.mjs";

// Fase 0 · prueba 2. Runs only with DATABASE_URL pointing at the Neon *development* branch:
//   npm run test:smoke
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("Neon (rama de desarrollo)", () => {
  it("connects and applies migrations idempotently", async () => {
    const { Pool } = await import("@neondatabase/serverless");
    const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 10_000 });
    const client = await pool.connect();
    try {
      const { rows } = await client.query("select 1 as ok");
      expect(rows[0].ok).toBe(1);
      await runMigrations(client);
      expect(await runMigrations(client)).toEqual([]);
      const t = await client.query("select to_regclass('public.app_settings') as t");
      expect(t.rows[0].t).toBe("app_settings");
    } finally {
      client.release();
      await pool.end();
    }
  }, 30_000);
});
