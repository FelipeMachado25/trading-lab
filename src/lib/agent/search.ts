/** Web search through Tavily (optional: without TAVILY_API_KEY the agent answers without internet). */

export interface Source { title: string; url: string; snippet: string }

export async function tavilySearch(query: string, apiKey: string, fetchImpl: typeof fetch = fetch): Promise<Source[]> {
  const res = await fetchImpl("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ query: query.slice(0, 380), max_results: 5, search_depth: "basic", topic: "general" }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Tavily ${res.status}`);
  const body = await res.json();
  const results: unknown[] = Array.isArray(body?.results) ? body.results : [];
  return results
    .map((r) => r as { title?: unknown; url?: unknown; content?: unknown })
    .filter((r) => typeof r.url === "string" && /^https?:\/\//.test(r.url))
    .slice(0, 5)
    .map((r) => ({ title: String(r.title ?? r.url).slice(0, 200), url: String(r.url), snippet: String(r.content ?? "").replace(/\s+/g, " ").slice(0, 700) }));
}
