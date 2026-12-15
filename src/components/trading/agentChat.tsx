"use client";

import { createContext, useContext, useState } from "react";
import type { AgentReply } from "@/lib/agent/agent";

/** The agent conversation outlives tab switches; other tabs can prefill a question ("Pregúntale al agente"). */
export interface ChatTurn { id: number; question: string; symbol: string | null; reply?: AgentReply; error?: string }
export interface AgentDraft { question: string; symbol: string | null }

interface Ctx {
  turns: ChatTurn[];
  setTurns: React.Dispatch<React.SetStateAction<ChatTurn[]>>;
  draft: AgentDraft | null;
  setDraft: (d: AgentDraft | null) => void;
}

const C = createContext<Ctx>({ turns: [], setTurns: () => {}, draft: null, setDraft: () => {} });

export function AgentChatProvider({ children }: { children: React.ReactNode }) {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [draft, setDraft] = useState<AgentDraft | null>(null);
  return <C.Provider value={{ turns, setTurns, draft, setDraft }}>{children}</C.Provider>;
}

export const useAgentChat = () => useContext(C);
