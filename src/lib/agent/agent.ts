import { createHash } from "node:crypto";
import { GLOSSARY, STRATEGY_GUIDES } from "@/lib/lab/learn";
import type { ChatMessage, LlmAnswer } from "./llm";
import type { Source } from "./search";

/**
 * The agent answers questions. It only reads (context, web) and writes notes and cache entries:
 * none of its dependencies can place, change or cancel an order (spec rule: outputs are never orders).
 */

export const CACHE_HOURS = 24;

export interface AskInput {
  question: string;
  history: { role: "user" | "assistant"; content: string }[];
  symbol: string | null;
  useWeb: boolean;
  useData: boolean;
}

export interface AgentReply {
  answer: string;
  sources: Source[];
  provider: LlmAnswer["provider"];
  model: string;
  cached: boolean;
  webSkipped?: string;
}

export interface AgentDeps {
  context: (symbol: string | null) => Promise<Record<string, unknown>>;
  /** null when there is no search key. */
  search: ((query: string) => Promise<Source[]>) | null;
  llm: (messages: ChatMessage[]) => Promise<LlmAnswer>;
  cache: { get: (key: string) => Promise<AgentReply | null>; set: (key: string, value: AgentReply) => Promise<void> };
  saveNote: (note: { question: string; symbol: string | null; reply: AgentReply }) => Promise<void>;
}

const glossary = Object.values(GLOSSARY).map((g) => `- ${g.term}: ${g.long}`).join("\n");
const guides = Object.entries(STRATEGY_GUIDES).map(([name, g]) => `- ${name}: ${g.idea} Based on: ${g.basis}`).join("\n");

export const SYSTEM_PROMPT = `You are the agent of the Trading Lab, a personal app to learn trading with simulated money.
The person asking is a beginner: explain in plain English, with examples and concrete numbers, and no unexplained jargon. Be brief (about 250 words at most unless asked for more).

Rules:
- This is an educational simulation. Never give orders or buy/sell instructions ("buy X", "sell Y", "put a stop at…"). You can explain risks, read a chart, compare strategies and suggest ideas to research in the lab.
- If asked what to buy, explain how to think about it and remind them it is not financial advice.
- Use the APP DATA when relevant and quote its figures. Percentages in the data are fractions (0.12 = 12%).
- If you use WEB RESULTS, cite them as [1], [2]… by their number. Don't invent sources or figures; if you don't know, say so.
- Format: short paragraphs and lists with "-". Bold with **text**. No tables, no LaTeX or math notation.

How the app works (to answer questions about it):
- Long only (buy and sell what you hold; no shorts, no leverage).
- Simulated broker: $1,000,000 starting cash by default, market orders fill at the next bar's open, a $1.10 fee per order and 0.05% slippage.
- Tournament: 7 strategies on 5 years of data, 70% in sample and 30% out of sample; disqualified with max drawdown > 20% or fewer than 20 trades. Adopted only if it beats SPY buy-and-hold in the walk-forward test windows.
- Walk-forward: picks parameters on 2 years and tests the next 6 months, moving 6 months at a time.
- Journal: after each tournament it compares promised vs real day by day; degradation costs points (2 per point, max 20).

Glossary:
${glossary}

Lab strategies:
${guides}`;

export function buildMessages(input: AskInput, context: Record<string, unknown> | null, sources: Source[]): ChatMessage[] {
  const msgs: ChatMessage[] = [{ role: "system", content: SYSTEM_PROMPT }];
  if (context) msgs.push({ role: "system", content: `APP DATA (JSON):\n${JSON.stringify(context)}` });
  if (sources.length) {
    msgs.push({ role: "system", content: `WEB RESULTS:\n${sources.map((s, i) => `[${i + 1}] ${s.title} (${s.url})\n${s.snippet}`).join("\n\n")}` });
  }
  for (const h of input.history.slice(-6)) msgs.push({ role: h.role, content: h.content.slice(0, 4_000) });
  msgs.push({ role: "user", content: input.question });
  return msgs;
}

/** Same question, same conversation, same data, same options → same key (the web results are not part of it). */
export function cacheKey(model: string, input: AskInput, context: Record<string, unknown> | null): string {
  const payload = JSON.stringify({ model, q: input.question.trim().toLowerCase(), h: input.history.slice(-6), web: input.useWeb, ctx: context });
  return createHash("sha256").update(payload).digest("hex");
}

export async function ask(input: AskInput, deps: AgentDeps, model: string): Promise<AgentReply> {
  const context = input.useData ? await deps.context(input.symbol) : null;
  const key = cacheKey(model, input, context);
  const hit = await deps.cache.get(key);
  if (hit) {
    const reply = { ...hit, cached: true };
    await deps.saveNote({ question: input.question, symbol: input.symbol, reply });
    return reply;
  }

  let sources: Source[] = [];
  let webSkipped: string | undefined;
  if (input.useWeb) {
    if (!deps.search) webSkipped = "Web search not configured (no TAVILY_API_KEY).";
    else {
      try {
        sources = await deps.search(input.question);
      } catch {
        webSkipped = "Web search failed; answering without it.";
      }
    }
  }

  const out = await deps.llm(buildMessages(input, context, sources));
  const reply: AgentReply = { answer: out.text, sources, provider: out.provider, model: out.model, cached: false, ...(webSkipped ? { webSkipped } : {}) };
  if (!webSkipped) await deps.cache.set(key, reply);
  await deps.saveNote({ question: input.question, symbol: input.symbol, reply });
  return reply;
}
