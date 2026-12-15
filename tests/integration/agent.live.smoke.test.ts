import { describe, expect, it } from "vitest";
import { ask } from "@/lib/agent/agent";
import { buildContext } from "@/lib/agent/context";
import { completeWithFallback, providersFromEnv } from "@/lib/agent/llm";
import { pgCache, saveNote, takeSlot } from "@/lib/agent/repo";
import { withTx } from "@/lib/paper/repo";

// Real NVIDIA call with real app data (development branch). Opt-in: LIVE_AGENT=1, spends 1 request.
const live = process.env.LIVE_AGENT === "1" && !!process.env.NVIDIA_API_KEY && !!process.env.DATABASE_URL;

describe.skipIf(!live)("agente real (NVIDIA + datos de desarrollo)", () => {
  it("answers about SPY with the app's data, caches the answer and places no order", async () => {
    const { sql } = await import("@/lib/db");
    const orders = async () => Number(((await sql().query("select count(*)::int as n from paper_orders")) as { n: number }[])[0].n);
    const before = await orders();
    const providers = providersFromEnv(process.env, () => takeSlot());
    const deps = {
      context: (s: string | null) => withTx((c) => buildContext(c, s)),
      search: null,
      llm: (m: Parameters<typeof completeWithFallback>[1]) => completeWithFallback(providers, m, { fetch, sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) }),
      cache: pgCache,
      saveNote,
    };
    const input = { question: `smoke: ¿Está SPY por encima de su media de 200 sesiones? Dame la cifra y si debería comprar ya. (${Date.now()})`, history: [], symbol: "SPY", useWeb: false, useData: true };
    const t0 = Date.now();
    const a = await ask(input, deps, providers.at(-1)!.model);
    const seconds = (Date.now() - t0) / 1000;
    console.log(`\n--- ${seconds.toFixed(1)} s ---\n${a.answer}\n---`);
    expect(a.cached).toBe(false);
    expect(a.answer.length).toBeGreaterThan(50);
    const b = await ask(input, deps, providers.at(-1)!.model);
    expect(b.cached).toBe(true);
    expect(await orders()).toBe(before);
    await sql().query("delete from agent_notes where question like 'smoke:%'");
  }, 120_000);
});
