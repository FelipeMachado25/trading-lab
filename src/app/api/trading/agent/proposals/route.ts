import { NextResponse } from "next/server";
import { denyUnlessAllowed } from "@/lib/auth/guard";
import { buildContext } from "@/lib/agent/context";
import { AgentError, completeWithFallback, providersFromEnv } from "@/lib/agent/llm";
import { buildProposalMessages, maxProposals, parseProposals, thresholds } from "@/lib/agent/proposals";
import { latestRunId, listProposals, retireProposal } from "@/lib/agent/proposalsRepo";
import { takeSlot, usage } from "@/lib/agent/repo";
import { latestRun } from "@/lib/lab/repo";
import { withTx } from "@/lib/paper/repo";

export const dynamic = "force-dynamic";
export const maxDuration = 120; // two model attempts of ≤ 55 s + ≤ 50 s
const noStore = { headers: { "Cache-Control": "no-store" } };

/** GET: proposal history, the per-run maximum and the acceptance thresholds. */
export async function GET() {
  const deny = await denyUnlessAllowed();
  if (deny) return deny;
  const [proposals, runId] = await Promise.all([listProposals(), latestRunId()]);
  return NextResponse.json({ proposals, runId, max: maxProposals(), thresholds: thresholds() }, noStore);
}

/**
 * POST {count}: ONE model call that returns at most `count` (≤ AGENT_MAX_PROPOSALS) proposals as JSON.
 * Only when the user presses the button. The browser then sends them to /api/py/lab/proposals for evaluation.
 */
export async function POST(req: Request) {
  const deny = await denyUnlessAllowed();
  if (deny) return deny;
  const body = await req.json().catch(() => ({}));
  const max = maxProposals();
  const count = Math.max(1, Math.min(max, Number.isInteger(body?.count) ? body.count : max));

  const { context, runId } = await withTx(async (c) => {
    const run = await latestRun(c);
    return { context: await buildContext(c, null), runId: run?.id ?? null };
  });
  if (!runId) return NextResponse.json({ error: "Primero ejecuta un torneo en Laboratorio: las propuestas se evalúan con sus datos." }, { status: 409 });

  const past = (await listProposals(25)).map((p) => ({ label: p.label, entry: p.spec.entry, status: p.status, reasons: p.reasons }));
  const providers = providersFromEnv(process.env, () => takeSlot());
  try {
    const out = await completeWithFallback(providers, buildProposalMessages(count, context, past), {
      fetch, sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    }, 6_000);
    return NextResponse.json({ runId, proposals: parseProposals(out.text, count), model: out.model, usage: await usage() }, noStore);
  } catch (e) {
    const err = e instanceof AgentError ? e : new AgentError("unavailable", "El agente no está disponible ahora mismo.");
    if (!(e instanceof AgentError)) console.error("proposals", e);
    return NextResponse.json({ error: err.message, usage: await usage().catch(() => null) }, { status: err.kind === "unavailable" ? 503 : 429, ...noStore });
  }
}

/** DELETE ?id=N: retire an accepted strategy from future tournaments. */
export async function DELETE(req: Request) {
  const deny = await denyUnlessAllowed();
  if (deny) return deny;
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "Id no válido." }, { status: 400 });
  return (await retireProposal(id)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "No es una estrategia aceptada activa." }, { status: 404 });
}
