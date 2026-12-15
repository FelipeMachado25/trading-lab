/** Starting the discovery engine on GitHub Actions (workflow_dispatch). No model is called here: the engine runs
 * on GitHub's machines. Used by the "Lanzar descubrimiento" button and by the daily cron. */

export interface GithubConfig { token?: string; repo: string; workflow: string; ref: string }

export function githubConfig(env: Record<string, string | undefined> = process.env): GithubConfig {
  return {
    token: env.GITHUB_DISPATCH_TOKEN || undefined,
    repo: env.GITHUB_DISCOVERY_REPO || "",
    workflow: "discovery.yml",
    ref: env.GITHUB_DISPATCH_REF || "main",
  };
}

export interface WorkflowStatus { status: string; conclusion: string | null; createdAt: string; url: string; event: string }

export async function lastWorkflowRun(cfg: GithubConfig, fetchImpl: typeof fetch = fetch): Promise<WorkflowStatus | null> {
  if (!cfg.token || !cfg.repo) return null;
  const r = await fetchImpl(`https://api.github.com/repos/${cfg.repo}/actions/workflows/${cfg.workflow}/runs?per_page=1`, {
    headers: { Authorization: `Bearer ${cfg.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
    signal: AbortSignal.timeout(10_000), cache: "no-store",
  });
  if (!r.ok) throw new Error(`GitHub ${r.status}`);
  const run = (await r.json())?.workflow_runs?.[0];
  return run ? { status: run.status, conclusion: run.conclusion, createdAt: run.created_at, url: run.html_url, event: run.event } : null;
}

/** "Lanzar descubrimiento": one workflow_dispatch. Refuses while a run is queued or in progress. */
export async function dispatchDiscovery(cfg: GithubConfig, fetchImpl: typeof fetch = fetch, trigger: "manual" | "daily" = "manual"): Promise<{ ok: true } | { error: string; status: number }> {
  if (!cfg.token || !cfg.repo) return { error: "Faltan GITHUB_DISPATCH_TOKEN o GITHUB_DISCOVERY_REPO.", status: 503 };
  const last = await lastWorkflowRun(cfg, fetchImpl).catch(() => null);
  if (last && (last.status === "queued" || last.status === "in_progress")) return { error: "Ya hay una ejecución en marcha.", status: 409 };
  const r = await fetchImpl(`https://api.github.com/repos/${cfg.repo}/actions/workflows/${cfg.workflow}/dispatches`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" },
    body: JSON.stringify({ ref: cfg.ref, inputs: { trigger } }),
    signal: AbortSignal.timeout(10_000),
  });
  return r.status === 204 ? { ok: true } : { error: `GitHub respondió ${r.status}.`, status: 502 };
}
