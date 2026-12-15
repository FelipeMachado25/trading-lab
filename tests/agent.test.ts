import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ask, buildMessages, cacheKey, type AgentDeps, type AgentReply, type AskInput } from "@/lib/agent/agent";
import { rsi, summarizeBars } from "@/lib/agent/context";
import { parseAskInput } from "@/lib/agent/input";
import { MAX_PER_MINUTE, maxInWindow, memorySlots } from "@/lib/agent/limiter";
import { AgentError, RETRY_DELAYS_MS, cleanAnswer, complete, completeWithFallback, providersFromEnv, type Provider } from "@/lib/agent/llm";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
const ok = (text: string) => json({ choices: [{ message: { content: text } }] });
const nvidia = (over: Partial<Provider> = {}): Provider => ({ name: "nvidia", baseUrl: "https://nv.test/v1", apiKey: "k", model: "m", timeoutMs: 1000, ...over });
const input = (over: Partial<AskInput> = {}): AskInput => ({ question: "¿Qué es el Sharpe?", history: [], symbol: "SPY", useWeb: true, useData: true, ...over });

function memoryDeps(llmText = "Respuesta", over: Partial<AgentDeps> = {}) {
  const store = new Map<string, AgentReply>();
  const notes: unknown[] = [];
  const llm = vi.fn(async () => ({ text: llmText, provider: "nvidia" as const, model: "m" }));
  const search = vi.fn(async () => [{ title: "Fuente", url: "https://example.com", snippet: "texto" }]);
  const context = vi.fn(async (s: string | null) => ({ symbol: s, lastClose: 600 }));
  const deps: AgentDeps = {
    context, search, llm,
    cache: { get: async (k) => store.get(k) ?? null, set: async (k, v) => void store.set(k, v) },
    saveNote: async (n) => void notes.push(n),
    ...over,
  };
  return { deps, llm, search, context, notes, store };
}

describe("fase 5 · prueba 1: el limitador nunca pasa de 30 por minuto", () => {
  it("under a simulated load of 2.000 attempts at random times over 10 minutes", async () => {
    let t = 0;
    const slots = memorySlots(() => t);
    let seed = 42;
    const rand = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31);
    let granted = 0;
    for (let i = 0; i < 2_000; i++) {
      t += rand() * 600; // average 300 ms apart: ~200 attempts per minute
      if (await slots.take()) granted++;
    }
    expect(maxInWindow(slots.used)).toBeLessThanOrEqual(MAX_PER_MINUTE);
    expect(maxInWindow(slots.used)).toBe(MAX_PER_MINUTE); // and it does let 30 through
    expect(granted).toBeGreaterThan(250);
  });

  it("a burst of 100 at the same instant lets exactly 30 through, and slots free up 60 s later", async () => {
    let t = 1_000;
    const slots = memorySlots(() => t);
    const results = await Promise.all(Array.from({ length: 100 }, () => slots.take()));
    expect(results.filter(Boolean)).toHaveLength(30);
    t += 59_999;
    expect(await slots.take()).toBe(false);
    t += 1;
    expect(await slots.take()).toBe(true);
  });

  it("maxInWindow counts a sliding 60 s window", () => {
    expect(maxInWindow([0, 59_999])).toBe(2);
    expect(maxInWindow([0, 60_000])).toBe(1);
  });

  it("every NVIDIA attempt, retries included, takes a slot; when none is left it says so", async () => {
    const take = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const fetch = vi.fn(async () => json({}, 429));
    const err = await complete(nvidia({ takeSlot: take }), [], { fetch, sleep: async () => {} }).catch((e) => e);
    expect(take).toHaveBeenCalledTimes(3);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(err).toBeInstanceOf(AgentError);
    expect(err.kind).toBe("rate_limited");
    expect(err.message).toContain("30 peticiones");
  });
});

describe("fase 5 · prueba 2: ante un 429 reintenta con espera creciente y acaba avisando", () => {
  it("waits 1 s, 2 s, 4 s and then gives a clear message", async () => {
    const waits: number[] = [];
    const fetch = vi.fn(async () => json({ error: "too many" }, 429));
    const err = await complete(nvidia(), [], { fetch, sleep: async (ms) => void waits.push(ms) }).catch((e) => e);
    expect(waits).toEqual(RETRY_DELAYS_MS);
    expect(fetch).toHaveBeenCalledTimes(RETRY_DELAYS_MS.length + 1);
    expect(err.kind).toBe("saturated");
    expect(err.message).toBe("NVIDIA sigue saturado tras 3 reintentos. Prueba dentro de un minuto.");
  });

  it("recovers when a retry succeeds, and honours a longer Retry-After", async () => {
    const waits: number[] = [];
    const fetch = vi.fn()
      .mockResolvedValueOnce(json({}, 429, { "retry-after": "3" }))
      .mockResolvedValueOnce(ok("<think>razono</think>Hola"));
    const out = await complete(nvidia(), [], { fetch, sleep: async (ms) => void waits.push(ms) });
    expect(waits).toEqual([3_000]);
    expect(out).toEqual({ text: "Hola", provider: "nvidia", model: "m" });
  });

  it("sends the extra fields (thinking off) in the request body", async () => {
    const fetch = vi.fn(async () => ok("hola"));
    await complete(nvidia({ extraBody: { chat_template_kwargs: { enable_thinking: false } } }), [], { fetch, sleep: async () => {} });
    expect(JSON.parse(String((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toMatchObject({ chat_template_kwargs: { enable_thinking: false }, model: "m" });
  });

  it("does not retry a 401", async () => {
    const fetch = vi.fn(async () => json({}, 401));
    const err = await complete(nvidia(), [], { fetch, sleep: async () => {} }).catch((e) => e);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(err.message).toContain("401");
  });
});

describe("fase 5 · prueba 3: la caché evita repetir la misma petición en 24 h", () => {
  it("the second identical question does not call the model nor the search", async () => {
    const { deps, llm, search, notes } = memoryDeps();
    const a = await ask(input(), deps, "m");
    const b = await ask(input({ question: "  ¿qué es el SHARPE?" }), deps, "m");
    expect(llm).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledTimes(1);
    expect(a.cached).toBe(false);
    expect(b).toEqual({ ...a, cached: true });
    expect(notes).toHaveLength(2);
  });

  it("new data or a different question is a new request", async () => {
    let close = 600;
    const { deps, llm } = memoryDeps("x", { context: async () => ({ lastClose: close }) });
    await ask(input(), deps, "m");
    close = 601;
    await ask(input(), deps, "m");
    await ask(input({ question: "¿Y el drawdown?" }), deps, "m");
    expect(llm).toHaveBeenCalledTimes(3);
  });

  it("the key depends on the conversation and the options", () => {
    const k = cacheKey("m", input(), null);
    expect(cacheKey("m", input({ useWeb: false }), null)).not.toBe(k);
    expect(cacheKey("m", input({ history: [{ role: "user", content: "hola" }] }), null)).not.toBe(k);
    expect(cacheKey("m2", input(), null)).not.toBe(k);
  });

  it("the SQL cache only accepts entries younger than 24 h", () => {
    const repo = readFileSync(path.resolve(__dirname, "../src/lib/agent/repo.ts"), "utf8");
    expect(repo).toMatch(/created_at > now\(\) - make_interval\(hours => \$2\)/);
  });
});

describe("fase 5 · prueba 4: si NVIDIA y Hermes no responden, la app sigue funcionando", () => {
  const hermes: Provider = { name: "hermes", baseUrl: "http://localhost:8642/v1", model: "hermes", timeoutMs: 1000 };

  it("with both down it fails with a controlled message, never a crash", async () => {
    const fetch = vi.fn(async () => { throw new TypeError("fetch failed"); });
    const err = await completeWithFallback([hermes, nvidia()], [], { fetch, sleep: async () => {} }).catch((e) => e);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(err).toBeInstanceOf(AgentError);
    expect(err.kind).toBe("unavailable");
    expect(err.message).toBe("Agente no disponible. NVIDIA no responde.");
  });

  it("when the big model times out, the fast NVIDIA model answers", async () => {
    const fetch = vi.fn(async (_u: string | URL | Request, init?: RequestInit) =>
      JSON.parse(String(init!.body)).model === "big" ? Promise.reject(Object.assign(new Error("timeout"), { name: "TimeoutError" })) : ok("rápido"));
    const out = await completeWithFallback([nvidia({ model: "big" }), nvidia({ model: "fast" })], [], { fetch: fetch as typeof globalThis.fetch, sleep: async () => {} });
    expect(out).toEqual({ text: "rápido", provider: "nvidia", model: "fast" });
  });

  it("falls back to NVIDIA when Hermes is off", async () => {
    const fetch = vi.fn(async (url: string | URL | Request) => (String(url).startsWith("http://localhost") ? Promise.reject(new TypeError("down")) : ok("desde NVIDIA")));
    const out = await completeWithFallback([hermes, nvidia()], [], { fetch: fetch as typeof globalThis.fetch, sleep: async () => {} });
    expect(out).toMatchObject({ text: "desde NVIDIA", provider: "nvidia" });
  });

  it("without keys there are no providers and the message says what is missing", async () => {
    expect(providersFromEnv({})).toEqual([]);
    const err = await completeWithFallback([], [], { fetch: vi.fn(), sleep: async () => {} }).catch((e) => e);
    expect(err.message).toContain("NVIDIA_API_KEY");
    const both = providersFromEnv({ HERMES_API_URL: "http://localhost:8642/v1", NVIDIA_API_KEY: "x" });
    expect(both.map((p) => p.name)).toEqual(["hermes", "nvidia", "nvidia"]);
    expect(both.map((p) => p.model)).toEqual(["hermes", "nvidia/nemotron-3-ultra-550b-a55b", "nvidia/nemotron-3.5-super-vl-120b-a12b"]);
    expect(both[1].timeoutMs + both[2].timeoutMs).toBeLessThan(120_000);
    expect(both[1].extraBody).toEqual({ chat_template_kwargs: { enable_thinking: false } });
    expect(providersFromEnv({ NVIDIA_API_KEY: "x", NVIDIA_THINKING: "on" })[0].extraBody).toBeUndefined();
    expect(providersFromEnv({ NVIDIA_API_KEY: "x", NVIDIA_FALLBACK_MODEL: "off" }).map((p) => p.model)).toEqual(["nvidia/nemotron-3-ultra-550b-a55b"]);
  });

  it("a model at home (Ollama, LM Studio…) works without NVIDIA and goes before it when both exist", () => {
    const local = providersFromEnv({ LLM_BASE_URL: "http://localhost:11434/v1", LLM_MODEL: "qwen3:14b, llama3.1:8b" });
    expect(local.map((p) => [p.name, p.model])).toEqual([["local", "qwen3:14b"], ["local", "llama3.1:8b"]]);
    expect(local[0].takeSlot).toBeUndefined();
    expect(local[0].extraBody).toBeUndefined();
    expect(providersFromEnv({ LLM_BASE_URL: "http://localhost:11434/v1" })).toEqual([]); // no model named: not configured
    const mixed = providersFromEnv({ LLM_BASE_URL: "http://x/v1", LLM_MODEL: "m", NVIDIA_API_KEY: "k", NVIDIA_FALLBACK_MODEL: "off" });
    expect(mixed.map((p) => p.name)).toEqual(["local", "nvidia"]);
  });

  it("without a search key, or with search failing, it still answers and says why", async () => {
    const a = await ask(input(), memoryDeps("ok", { search: null }).deps, "m");
    expect(a).toMatchObject({ answer: "ok", sources: [], webSkipped: expect.stringContaining("TAVILY_API_KEY") });
    const b = await ask(input(), memoryDeps("ok", { search: async () => { throw new Error("down"); } }).deps, "m");
    expect(b.webSkipped).toContain("falló");
  });

  it("the rest of the app does not depend on the agent", () => {
    const offenders = files(path.resolve(__dirname, "../src"))
      .filter((f) => !f.includes(`${path.sep}agent${path.sep}`) && !AGENT_UI.some((n) => f.endsWith(n)))
      .filter((f) => /@\/lib\/agent\//.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});

describe("fase 5 · prueba 5: la respuesta del agente nunca genera una orden", () => {
  it("an answer that says 'buy' is only text: stored as a note, nothing else", async () => {
    const { deps, notes } = memoryDeps("Compra 100 AAPL ahora mismo y vende SPY.");
    const reply = await ask(input(), deps, "m");
    expect(reply.answer).toBe("Compra 100 AAPL ahora mismo y vende SPY.");
    expect(Object.keys(deps).sort()).toEqual(["cache", "context", "llm", "saveNote", "search"]);
    expect(notes).toHaveLength(1);
  });

  it("no agent file can reach the broker's write paths", () => {
    const agentFiles = [...files(path.resolve(__dirname, "../src/lib/agent")), ...files(path.resolve(__dirname, "../src/app/api/trading/agent")), path.resolve(__dirname, "../src/components/trading/AgentTab.tsx")];
    expect(agentFiles.length).toBeGreaterThanOrEqual(7);
    const forbidden = /placeOrder|cancelOrder|processPending|resetAccount|insert\s+into\s+paper_|update\s+paper_|\/api\/trading\/paper/i;
    const hits = agentFiles.filter((f) => forbidden.test(readFileSync(f, "utf8"))).map((f) => path.relative(process.cwd(), f));
    expect(hits).toEqual([]);
  });

  it("the system prompt forbids orders", () => {
    const sys = buildMessages(input(), null, [])[0].content;
    expect(sys).toContain("Nunca des órdenes");
  });
});

describe("agente: entrada, mensajes e indicadores", () => {
  it("validates the question, history and symbol", () => {
    expect(parseAskInput({})).toEqual({ error: "Escribe una pregunta." });
    expect(parseAskInput({ question: "x".repeat(2001) })).toHaveProperty("error");
    expect(parseAskInput({ question: "hola", symbol: "no valid!" })).toEqual({ error: "Símbolo no válido." });
    const ok = parseAskInput({ question: " hola ", symbol: "spy", history: [{ role: "system", content: "x" }, { role: "user", content: "a" }], useWeb: false });
    expect(ok).toEqual({ question: "hola", symbol: "SPY", history: [{ role: "user", content: "a" }], useWeb: false, useData: true });
  });

  it("numbers web sources and puts the question last", () => {
    const m = buildMessages(input(), { a: 1 }, [{ title: "T", url: "https://x.y", snippet: "s" }]);
    expect(m.map((x) => x.role)).toEqual(["system", "system", "system", "user"]);
    expect(m[2].content).toContain("[1] T (https://x.y)");
    expect(m.at(-1)!.content).toBe("¿Qué es el Sharpe?");
  });

  it("cleans leaked reasoning", () => {
    expect(cleanAnswer("<think>\nhmm\n</think>\n\nHola")).toBe("Hola");
  });

  it("RSI matches Wilder on a known series and summarizeBars computes changes", () => {
    expect(rsi(Array.from({ length: 30 }, (_, i) => 100 + i))).toBe(100);
    // Same series through tradinglab/indicators.py rsi() gives 51.6879540509653.
    const mixed = Array.from({ length: 60 }, (_, i) => 100 + ((i * 7) % 11) - (i % 3) * 1.5 + i * 0.2);
    expect(rsi(mixed)).toBeCloseTo(51.6879540509653, 9);
    const bars = Array.from({ length: 260 }, (_, i) => ({ day: `d${i}`, close: 100 + i, high: 101 + i, low: 99 + i }));
    const s = summarizeBars("SPY", bars) as { lastClose: number; change: { d1: number }; sma20: number; high52w: number };
    expect(s.lastClose).toBe(359);
    expect(s.change.d1).toBeCloseTo(359 / 358 - 1, 4);
    expect(s.sma20).toBe(349.5);
    expect(s.high52w).toBe(360);
    expect(summarizeBars("X", [])).toEqual({ symbol: "X", available: false });
  });
});

const AGENT_UI = ["AgentTab.tsx", "agentChat.tsx", "ProposalsPanel.tsx", "DiscoveryPanel.tsx", "Markdown.tsx", "TradingLab.tsx"];

function files(dir: string): string[] {
  let out: string[] = [];
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { return out; }
  for (const n of names) {
    const f = path.join(dir, n);
    if (statSync(f).isDirectory()) out = out.concat(files(f));
    else if (/\.(ts|tsx)$/.test(n)) out.push(f);
  }
  return out;
}
