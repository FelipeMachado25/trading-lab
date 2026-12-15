import { describe, expect, it } from "vitest";
import { driverFor, placeholders } from "@/lib/db";

describe("database driver: Neon or any Postgres", () => {
  it("picks Neon for *.neon.tech and node-postgres for anything else, unless forced", () => {
    expect(driverFor("postgresql://u:p@ep-x-pooler.c-9.eu-central-1.aws.neon.tech/db?sslmode=require", undefined)).toBe("neon");
    expect(driverFor("postgresql://postgres:postgres@localhost:5432/trading", undefined)).toBe("pg");
    expect(driverFor("postgresql://u:p@db.supabase.co:5432/postgres", undefined)).toBe("pg");
    expect(driverFor("postgresql://u:p@neon.tech.evil.com/db", undefined)).toBe("pg");
    expect(driverFor("postgresql://postgres@localhost/db", "neon")).toBe("neon");
    expect(driverFor("postgresql://u:p@x.neon.tech/db", "pg")).toBe("pg");
  });

  it("turns a tagged template into $1, $2 placeholders", () => {
    expect(placeholders(["select * from t where a = ", " and b = ", ""])).toBe("select * from t where a = $1 and b = $2");
    expect(placeholders(["select 1"])).toBe("select 1");
  });
});
