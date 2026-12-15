/** OpenAI-compatible chat clients with backoff and fallback: NVIDIA (hosted Nemotron), or your own model at home
 * (Ollama, LM Studio, llama.cpp, vLLM… via LLM_BASE_URL + LLM_MODEL), plus an optional Hermes gateway. */

export interface ChatMessage { role: "system" | "user" | "assistant"; content: string }

export type AgentErrorKind = "unavailable" | "rate_limited" | "saturated";

export class AgentError extends Error {
  constructor(public kind: AgentErrorKind, message: string) {
    super(message);
  }
}

export interface Provider {
  name: "nvidia" | "hermes" | "local";
  baseUrl: string;
  apiKey?: string;
  model: string;
  timeoutMs: number;
  /** Rate limiter: called before every HTTP attempt, retries included. Only NVIDIA has one. */
  takeSlot?: () => Promise<boolean>;
  /** Extra request fields, e.g. turning the model's hidden reasoning off. */
  extraBody?: Record<string, unknown>;
}

export interface LlmDeps {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
}

export interface LlmAnswer { text: string; provider: Provider["name"]; model: string }

export const RETRY_DELAYS_MS = [1_000, 2_000, 4_000];
const RETRYABLE = new Set([429, 502, 503, 504]);
const MAX_RETRY_AFTER_MS = 15_000;

/** One provider: retries 429/5xx with growing waits (1 s, 2 s, 4 s, or Retry-After if larger); then gives up. */
export async function complete(p: Provider, messages: ChatMessage[], deps: LlmDeps, maxTokens = 1_500): Promise<LlmAnswer> {
  for (let attempt = 0; ; attempt++) {
    if (p.takeSlot && !(await p.takeSlot())) {
      throw new AgentError("rate_limited", "Se han usado las 30 peticiones del último minuto. Espera unos segundos y vuelve a preguntar.");
    }
    let res: Response;
    const t0 = Date.now();
    try {
      res = await deps.fetch(`${p.baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(p.apiKey ? { Authorization: `Bearer ${p.apiKey}` } : {}) },
        body: JSON.stringify({ model: p.model, messages, max_tokens: maxTokens, temperature: 0.4, ...p.extraBody }),
        signal: AbortSignal.timeout(p.timeoutMs),
      });
    } catch (e) {
      const err = e as { name?: string; message?: string; cause?: { code?: string; message?: string } };
      const timedOut = err?.name === "TimeoutError" || err?.name === "AbortError";
      console.warn(`[agent] ${p.name} ${p.model} fetch failed after ${Date.now() - t0} ms: ${err?.name} ${err?.message} ${err?.cause?.code ?? ""} ${err?.cause?.message ?? ""}`);
      throw new AgentError("unavailable", timedOut
        ? `${label(p)} tardó más de ${Math.round(p.timeoutMs / 1000)} s en responder.`
        : `${label(p)} no responde.`);
    }
    if (!res.ok) console.warn(`[agent] ${p.name} ${p.model} HTTP ${res.status} after ${Date.now() - t0} ms`);
    if (res.ok) {
      const body = await res.json().catch(() => null);
      const text = body?.choices?.[0]?.message?.content;
      if (typeof text !== "string" || !text.trim()) throw new AgentError("unavailable", `${label(p)} devolvió una respuesta vacía.`);
      return { text: cleanAnswer(text), provider: p.name, model: p.model };
    }
    if (!RETRYABLE.has(res.status) || attempt >= RETRY_DELAYS_MS.length) {
      if (res.status === 429) throw new AgentError("saturated", `${label(p)} sigue saturado tras ${RETRY_DELAYS_MS.length} reintentos. Prueba dentro de un minuto.`);
      throw new AgentError("unavailable", `${label(p)} respondió con un error (${res.status}).`);
    }
    const retryAfter = Number(res.headers.get("retry-after")) * 1000;
    await deps.sleep(Math.min(MAX_RETRY_AFTER_MS, Math.max(RETRY_DELAYS_MS[attempt], Number.isFinite(retryAfter) ? retryAfter : 0)));
  }
}

/** Tries each provider in order (Hermes first when configured, then NVIDIA). */
export async function completeWithFallback(providers: Provider[], messages: ChatMessage[], deps: LlmDeps, maxTokens?: number): Promise<LlmAnswer> {
  if (!providers.length) throw new AgentError("unavailable", "Agente no disponible: configura NVIDIA_API_KEY o un modelo local (LLM_BASE_URL y LLM_MODEL).");
  let last: AgentError | null = null;
  for (const p of providers) {
    try {
      return await complete(p, messages, deps, maxTokens);
    } catch (e) {
      last = e instanceof AgentError ? e : new AgentError("unavailable", `${label(p)} falló.`);
    }
  }
  throw new AgentError(last!.kind, providers.length > 1 ? `Agente no disponible. ${last!.message}` : last!.message);
}

const label = (p: Provider) => (p.name === "nvidia" ? "NVIDIA" : p.name === "local" ? "El modelo local" : "Hermes");

/** Some reasoning models leak <think> blocks into the content. */
export function cleanAnswer(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

export function providersFromEnv(env: Record<string, string | undefined>, takeSlot?: () => Promise<boolean>): Provider[] {
  const out: Provider[] = [];
  if (env.HERMES_API_URL) {
    out.push({ name: "hermes", baseUrl: env.HERMES_API_URL, apiKey: env.HERMES_API_KEY, model: env.HERMES_MODEL || "hermes", timeoutMs: 20_000 });
  }
  if (env.LLM_BASE_URL && env.LLM_MODEL) {
    // A model on your own machine: no rate limiter (it is yours), longer timeout (home hardware is slower).
    for (const model of env.LLM_MODEL.split(",").map((m) => m.trim()).filter(Boolean)) {
      out.push({ name: "local", baseUrl: env.LLM_BASE_URL, apiKey: env.LLM_API_KEY, model, timeoutMs: Number(env.LLM_TIMEOUT_MS) || 110_000 });
    }
  }
  if (env.NVIDIA_API_KEY) {
    // Nemotron "thinks" before answering; on the free endpoint that can eat the whole token budget and minutes
    // (measured: 6.000 reasoning tokens and no answer). Off by default: 3–10 s with the same quality of JSON.
    const extraBody = env.NVIDIA_THINKING === "on" ? undefined : { chat_template_kwargs: { enable_thinking: false } };
    const base = { name: "nvidia" as const, baseUrl: "https://integrate.api.nvidia.com/v1", apiKey: env.NVIDIA_API_KEY, takeSlot, extraBody };
    // The free endpoint's latency swings with load: a big model first, a fast one if it does not answer in time.
    // Both fit in the function's 120 s together.
    out.push({ ...base, model: env.NVIDIA_MODEL || "nvidia/nemotron-3-ultra-550b-a55b", timeoutMs: 55_000 });
    const fallback = env.NVIDIA_FALLBACK_MODEL ?? "nvidia/nemotron-3.5-super-vl-120b-a12b";
    if (fallback && fallback !== "off") out.push({ ...base, model: fallback, timeoutMs: 50_000 });
  }
  return out;
}
