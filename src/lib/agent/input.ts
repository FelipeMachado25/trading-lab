import type { AskInput } from "./agent";
import { normalizeSymbol } from "@/lib/trading/symbols";

export const MAX_QUESTION = 2_000;

export function parseAskInput(body: unknown): AskInput | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const question = typeof b.question === "string" ? b.question.trim() : "";
  if (!question) return { error: "Type a question." };
  if (question.length > MAX_QUESTION) return { error: `The question is too long (max ${MAX_QUESTION} characters).` };
  const history = (Array.isArray(b.history) ? b.history : [])
    .filter((h): h is { role: "user" | "assistant"; content: string } =>
      !!h && typeof h === "object" && ((h as { role?: unknown }).role === "user" || (h as { role?: unknown }).role === "assistant") && typeof (h as { content?: unknown }).content === "string")
    .slice(-6)
    .map((h) => ({ role: h.role, content: h.content.slice(0, 4_000) }));
  const symbol = b.symbol == null || b.symbol === "" ? null : normalizeSymbol(b.symbol);
  if (b.symbol && !symbol) return { error: "Invalid symbol." };
  return { question, history, symbol, useWeb: b.useWeb !== false, useData: b.useData !== false };
}
