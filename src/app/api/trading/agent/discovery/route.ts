import { NextResponse } from "next/server";
import { denyUnlessAllowed } from "@/lib/auth/guard";
import { discoveryOverview, dispatchDiscovery, githubConfig, lastWorkflowRun } from "@/lib/agent/discovery";

export const dynamic = "force-dynamic";
const noStore = { headers: { "Cache-Control": "no-store" } };

/** GET: what the discovery engine did (read-only) and the state of its last GitHub Actions run. */
export async function GET() {
  const deny = await denyUnlessAllowed();
  if (deny) return deny;
  const cfg = githubConfig();
  const [overview, workflow] = await Promise.all([discoveryOverview(), lastWorkflowRun(cfg).catch(() => null)]);
  return NextResponse.json({ ...overview, workflow, canDispatch: Boolean(cfg.token && cfg.repo) }, noStore);
}

/** POST: "Lanzar descubrimiento" — starts the GitHub Actions workflow. It never runs the engine here. */
export async function POST() {
  const deny = await denyUnlessAllowed();
  if (deny) return deny;
  const out = await dispatchDiscovery(githubConfig());
  return "ok" in out ? NextResponse.json(out, noStore) : NextResponse.json({ error: out.error }, { status: out.status, ...noStore });
}
