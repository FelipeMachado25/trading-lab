import { NextResponse } from "next/server";
import { denyUnlessAllowed } from "@/lib/auth/guard";
import { ask } from "@/lib/agent/agent";
import { buildContext } from "@/lib/agent/context";
import { parseAskInput } from "@/lib/agent/input";
import { AgentError, completeWithFallback, providersFromEnv } from "@/lib/agent/llm";
import { pgCache, recentNotes, saveNote, takeSlot, usage } from "@/lib/agent/repo";
import { tavilySearch } from "@/lib/agent/search";
import { withTx } from "@/lib/paper/repo";

export const dynamic = "force-dynamic";
export const maxDuration = 120;
const noStore = { headers: { "Cache-Control": "no-store" } };

function config() {
  const providers = providersFromEnv(process.env, () => takeSlot());
  return {
    providers,
    public: {
      nvidia: Boolean(process.env.NVIDIA_API_KEY),
      hermes: Boolean(process.env.HERMES_API_URL),
      web: Boolean(process.env.TAVILY_API_KEY),
      model: providers.find((p) => p.name === "nvidia")?.model ?? providers[0]?.model ?? null,
    },
  };
}

/** GET: counters, configuration and recent notes. Never calls a model. */
export async function GET() {
  const deny = await denyUnlessAllowed();
  if (deny) return deny;
  const [u, notes] = await Promise.all([usage(), recentNotes()]);
  return NextResponse.json({ usage: u, config: config().public, notes }, noStore);
}

/** POST {question, history, symbol, useWeb, useData}: one answer. Only when the user presses the button. */
export async function POST(req: Request) {
  const deny = await denyUnlessAllowed();
  if (deny) return deny;
  const input = parseAskInput(await req.json().catch(() => null));
  if ("error" in input) return NextResponse.json({ error: input.error }, { status: 400 });

  const { providers, public: pub } = config();
  const tavilyKey = process.env.TAVILY_API_KEY;
  try {
    const reply = await ask(input, {
      context: (symbol) => withTx((c) => buildContext(c, symbol)),
      search: tavilyKey ? (q) => tavilySearch(q, tavilyKey) : null,
      llm: (messages) => completeWithFallback(providers, messages, { fetch, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) }),
      cache: pgCache,
      saveNote,
    }, pub.model ?? "none");
    return NextResponse.json({ reply, usage: await usage() }, noStore);
  } catch (e) {
    const err = e instanceof AgentError ? e : new AgentError("unavailable", "El agente no está disponible ahora mismo.");
    if (!(e instanceof AgentError)) console.error("agent", e);
    const status = err.kind === "unavailable" ? 503 : 429;
    return NextResponse.json({ error: err.message, kind: err.kind, usage: await usage().catch(() => null) }, { status, ...noStore });
  }
}
