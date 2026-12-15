import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pgCache, recentNotes, saveNote, takeSlot, usage } from "@/lib/agent/repo";

// Agent storage on the Neon *development* branch. These statements commit, so the test cleans up after itself.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("agente sobre Neon (rama de desarrollo)", () => {
  let startId = 0;
  beforeAll(async () => {
    const { sql } = await import("@/lib/db");
    await sql().query("update agent_slots set used_at = '-infinity'");
    startId = Number(((await sql().query("select coalesce(max(id), 0) as m from agent_requests")) as { m: number }[])[0].m);
  });
  afterAll(async () => {
    const { sql } = await import("@/lib/db");
    await sql().query("update agent_slots set used_at = '-infinity'");
    await sql().query("delete from agent_requests where id > $1", [startId]);
    await sql().query("delete from agent_cache where key like 'smoke-%'");
    await sql().query("delete from agent_notes where question like 'smoke:%'");
  });

  it("45 truly concurrent takes across connections: exactly 30 succeed", async () => {
    const results = await Promise.all(Array.from({ length: 45 }, () => takeSlot("smoke")));
    expect(results.filter(Boolean)).toHaveLength(30);
    expect(await takeSlot("smoke")).toBe(false);
    const u = await usage();
    expect(u.lastMinute).toBe(30);
    expect(u.today).toBeGreaterThanOrEqual(30);
  }, 60_000);

  it("cache round trip and notes", async () => {
    const reply = { answer: "a", sources: [], provider: "nvidia" as const, model: "m", cached: false };
    expect(await pgCache.get("smoke-1")).toBeNull();
    await pgCache.set("smoke-1", reply);
    expect(await pgCache.get("smoke-1")).toEqual(reply);
    await saveNote({ question: "smoke: hola", symbol: "SPY", reply });
    expect((await recentNotes(5)).some((n) => n.question === "smoke: hola" && n.symbol === "SPY")).toBe(true);
  });
});
