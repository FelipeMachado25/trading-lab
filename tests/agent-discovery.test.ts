import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { dispatchDiscovery, githubConfig, lastWorkflowRun } from "@/lib/agent/discovery";
import { rebase } from "@/lib/agent/discoveryView";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("fase 7 · botón y lectura del motor de descubrimiento", () => {
  it("without a token nothing is called and the panel says why", async () => {
    const fetch = vi.fn();
    const cfg = githubConfig({});
    expect(cfg).toMatchObject({ repo: "", workflow: "discovery.yml", ref: "main" });
    expect(await dispatchDiscovery(cfg, fetch)).toEqual({ error: "Faltan GITHUB_DISPATCH_TOKEN o GITHUB_DISCOVERY_REPO.", status: 503 });
    expect(await dispatchDiscovery(githubConfig({ GITHUB_DISPATCH_TOKEN: "t" }), fetch)).toMatchObject({ status: 503 }); // no repo named
    expect(await lastWorkflowRun(cfg, fetch)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("dispatches the workflow once, and refuses while one is running", async () => {
    const cfg = githubConfig({ GITHUB_DISPATCH_TOKEN: "t", GITHUB_DISCOVERY_REPO: "owner/repo" });
    const idle = vi.fn()
      .mockResolvedValueOnce(json({ workflow_runs: [{ status: "completed", conclusion: "success", created_at: "x", html_url: "u", event: "schedule" }] }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await dispatchDiscovery(cfg, idle)).toEqual({ ok: true });
    const [url, init] = idle.mock.calls[1] as [string, RequestInit];
    expect(url).toBe("https://api.github.com/repos/owner/repo/actions/workflows/discovery.yml/dispatches");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ ref: "main", inputs: { trigger: "manual" } });

    const busy = vi.fn().mockResolvedValueOnce(json({ workflow_runs: [{ status: "in_progress", conclusion: null, created_at: "x", html_url: "u", event: "workflow_dispatch" }] }));
    expect(await dispatchDiscovery(cfg, busy)).toEqual({ error: "Ya hay una ejecución en marcha.", status: 409 });
    expect(busy).toHaveBeenCalledTimes(1);
  });

  it("the Vercel cron only starts the workflow (trigger daily): it never calls the model", () => {
    const cron = readFileSync(path.resolve(__dirname, "../src/app/api/cron/daily/route.ts"), "utf8");
    expect(cron).not.toMatch(/@\/lib\/agent/);
    expect(cron).toContain('from "@/lib/jobs/discoveryDispatch"');
    expect(cron).toContain('dispatchDiscovery(gh, fetch, "daily")');
    expect(cron).toContain("GitHub Actions not configured");
    expect(cron).toContain('DISCOVERY_DISPATCH === "off"');
  });

  it("rebases curves to % from the agent's first day", () => {
    const pts = [{ d: "2026-11-01", v: 100 }, { d: "2026-11-02", v: 110 }, { d: "2026-11-03", v: 99 }];
    expect(rebase(pts, (p) => p.d, (p) => p.v, "2026-11-02")).toEqual([{ day: "2026-11-02", pct: 0 }, { day: "2026-11-03", pct: 99 / 110 - 1 }]);
    expect(rebase([], (p: { d: string }) => p.d, () => 1, "2026-11-01")).toEqual([]);
  });
});
