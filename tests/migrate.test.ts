import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runMigrations } from "../db/migrate.mjs";

function fakeClient(failOn?: string) {
  const applied = new Set<string>();
  const log: string[] = [];
  return {
    log,
    applied,
    async query(sql: string, params?: unknown[]) {
      log.push(sql.trim().split(/\s+/).slice(0, 2).join(" "));
      if (failOn && sql.includes(failOn)) throw new Error("boom");
      if (sql.startsWith("select name from schema_migrations")) return { rows: [...applied].map((name) => ({ name })) };
      if (sql.startsWith("insert into schema_migrations")) applied.add(String(params?.[0]));
      return { rows: [] };
    },
  };
}

function dirWith(files: Record<string, string>) {
  const dir = mkdtempSync(path.join(tmpdir(), "mig-"));
  for (const [n, s] of Object.entries(files)) writeFileSync(path.join(dir, n), s);
  return dir;
}

describe("migration runner", () => {
  it("applies pending migrations in order, once", async () => {
    const dir = dirWith({ "0002_b.sql": "create table b();", "0001_a.sql": "create table a();", "notes.txt": "x" });
    const c = fakeClient();
    expect(await runMigrations(c, dir)).toEqual(["0001_a.sql", "0002_b.sql"]);
    expect(await runMigrations(c, dir)).toEqual([]);
  });

  it("rolls back and stops on a failing migration", async () => {
    const dir = dirWith({ "0001_a.sql": "create table a();", "0002_bad.sql": "BROKEN" });
    const c = fakeClient("BROKEN");
    await expect(runMigrations(c, dir)).rejects.toThrow(/0002_bad\.sql/);
    expect([...c.applied]).toEqual(["0001_a.sql"]);
    expect(c.log).toContain("rollback");
  });

  it("ships a real first migration", async () => {
    const c = fakeClient();
    expect(await runMigrations(c)).toContain("0001_base.sql");
  });
});
