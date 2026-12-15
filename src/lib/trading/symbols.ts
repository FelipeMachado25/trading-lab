/** Same rule as SYMBOL in api/py/index.py. */
const SYMBOL = /^[A-Z0-9][A-Z0-9.\-^=]{0,14}$/;

export function normalizeSymbol(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const s = input.trim().toUpperCase();
  return SYMBOL.test(s) ? s : null;
}

export const DEFAULT_UNIVERSE = ["SPY", "QQQ", "IWM", "AAPL", "MSFT", "NVDA", "AMZN", "ASML", "SAN.MC", "ITX.MC"];
