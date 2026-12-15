"use client";

import type { Source } from "@/lib/agent/search";

/** Small, safe markdown subset: paragraphs, "-" and "1." lists, ### headings, **bold**, `code`, [n] citations. */
export function Answer({ text, sources }: { text: string; sources: Source[] }) {
  const blocks: React.ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const items = list.items.map((it, i) => <li key={i}>{inline(it, sources)}</li>);
    blocks.push(list.ordered
      ? <ol key={blocks.length} className="ml-5 list-decimal space-y-1">{items}</ol>
      : <ul key={blocks.length} className="ml-5 list-disc space-y-1">{items}</ul>);
    list = null;
  };
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const num = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const head = line.match(/^#{1,4}\s+(.*)$/);
    if (bullet || num) {
      const ordered = !!num;
      if (list && list.ordered !== ordered) flush();
      if (!list) list = { ordered, items: [] };
      list.items.push((bullet ?? num)![1]);
    } else {
      flush();
      if (head) blocks.push(<p key={blocks.length} className="mt-1 font-semibold text-foreground">{inline(head[1], sources)}</p>);
      else if (line.trim()) blocks.push(<p key={blocks.length}>{inline(line, sources)}</p>);
    }
  }
  flush();
  return (
    <div className="grid gap-2 text-[13px] leading-relaxed text-[#d4d4d4]">
      {blocks}
      {sources.length > 0 && (
        <ol className="mt-1 grid gap-0.5 border-t border-border pt-2 text-[11px] text-muted">
          {sources.map((s, i) => (
            <li key={s.url}>
              [{i + 1}] <a href={s.url} target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground">{s.title}</a>
              <span className="ml-1 text-[#555]">{hostOf(s.url)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function inline(s: string, sources: Source[]): React.ReactNode[] {
  return s.split(/(\*\*[^*]+\*\*|`[^`]+`|\[\d+\])/g).filter(Boolean).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) return <b key={i} className="text-foreground">{part.slice(2, -2)}</b>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={i} className="rounded bg-[#1a1a1a] px-1 font-mono text-[12px]">{part.slice(1, -1)}</code>;
    const cite = part.match(/^\[(\d+)\]$/);
    if (cite) {
      const src = sources[Number(cite[1]) - 1];
      return src
        ? <a key={i} href={src.url} target="_blank" rel="noopener noreferrer" title={src.title} className="align-super text-[10px] text-accent">[{cite[1]}]</a>
        : <span key={i}>{part}</span>;
    }
    return <span key={i}>{part}</span>;
  });
}

function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
}
