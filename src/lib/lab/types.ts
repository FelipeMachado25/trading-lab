/** Shapes produced by tradinglab/tournament.py and stored in runs.payload. */

export interface Metrics {
  totalReturn: number; cagr: number; sharpe: number; maxDrawdown: number;
  winRate: number; profitFactor: number | null; trades: number;
}
export interface Segments { full: Metrics; inSample: Metrics; outOfSample: Metrics }
export interface Disqualification { code: "max_drawdown" | "few_trades"; value: number; limit: number }
export interface LabTrade { symbol: string; entry: string; exit: string; entryPrice: number; exitPrice: number; qty: number; pnl: number; open: boolean }

export interface WalkForwardWindow { train: [string, string]; test: [string, string]; params: Record<string, number>; trainScore: number; testReturn: number }
export interface WalkForward { windows: WalkForwardWindow[]; metrics: Metrics; currentParams: Record<string, number>; testDays: number; equity?: [string, number][] }
export interface DegradationSummary { runs: number; avgDegradation: number; penalty: number }

export interface StrategyResult {
  rank: number; name: string; label: string; description: string; params: Record<string, number>;
  metrics: Segments; score: number; disqualified: Disqualification[]; beatsBenchmarkOos: boolean; adoptable: boolean;
  seconds: number;
  scoreRaw?: number; penalty?: number; degradation?: DegradationSummary | null;
  walkForward?: WalkForward; beatsBenchmarkWf?: boolean;
  formula?: { name: string; idea: string; entry: string; exit: string | null; params: Record<string, number> };
  equity?: [string, number][];
  trades?: LabTrade[];
}

export interface RunSummary {
  id: number; createdAt: string; seconds: number;
  universe: string[]; skipped: string[]; from: string; to: string; splitDate: string;
  costs: { capital: number; slippage: number; commission: number };
  benchmark: { name: string; label: string; metrics: Segments; walkForward?: WalkForward };
  results: StrategyResult[];
}

export interface Adoption { id: number; runId: number; strategy: string; params: Record<string, number>; adoptedAt: string }
