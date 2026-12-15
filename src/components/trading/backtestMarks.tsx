"use client";

import { createContext, useContext, useState } from "react";
import type { LabTrade } from "@/lib/lab/types";

/** The backtest chosen in the laboratory, drawn as ▲▼ on the market chart (spec section 6). */
export interface BacktestMarks { label: string; trades: LabTrade[] }

const Ctx = createContext<{ marks: BacktestMarks | null; setMarks: (m: BacktestMarks | null) => void }>({ marks: null, setMarks: () => {} });

export function BacktestMarksProvider({ children }: { children: React.ReactNode }) {
  const [marks, setMarks] = useState<BacktestMarks | null>(null);
  return <Ctx.Provider value={{ marks, setMarks }}>{children}</Ctx.Provider>;
}

export const useBacktestMarks = () => useContext(Ctx);
