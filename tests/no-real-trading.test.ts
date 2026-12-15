import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Fase 0 · prueba 4: "sin trading real".
 * Fails if the code mentions a live broker/exchange trading host, or defines an
 * order-sending route outside the simulated broker.
 */

const ROOT = path.resolve(__dirname, "..");
const SCAN_DIRS = ["src", "api", "db", "strategies", "lib", "tradinglab"];
const EXTS = new Set([".ts", ".tsx", ".js", ".mjs", ".py", ".sql", ".json"]);

// Live trading hosts. Paper/sandbox hosts (e.g. paper-api.alpaca.markets) are allowed.
const LIVE_HOSTS: RegExp[] = [
  /(?<!paper-)api\.alpaca\.markets/i,
  /api\.tradier\.com/i,
  /api-fxtrade\.oanda\.com/i,
  /api\.ibkr\.com|interactivebrokers\.com\/.*api|localhost:5000\/v1\/api/i,
  /api\.schwabapi\.com|api\.tdameritrade\.com/i,
  /api\.etrade\.com/i,
  /api\.robinhood\.com/i,
  /api\.binance\.com|fapi\.binance\.com/i,
  /api\.coinbase\.com|api\.exchange\.coinbase\.com/i,
  /api\.kraken\.com/i,
  /api\.bybit\.com/i,
  /api\.degiro\.|trader\.degiro\.nl/i,
  /api\.trading212\.com|live\.trading212\.com/i,
  /api\.ig\.com/i,
  /api\.saxobank\.com|gateway\.saxobank\.com\/openapi/i,
];

// Order routes may only live under the simulated broker.
const ORDER_ROUTE = /(^|\/)(orders?|trade|execute)(\/|$)/i;
const ALLOWED_ORDER_ROOT = path.join("src", "app", "api", "trading", "paper");

function walk(dir: string): string[] {
  let out: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out = out.concat(walk(full));
    else if (EXTS.has(path.extname(name))) out.push(full);
  }
  return out;
}

export function findLiveHosts(text: string): string[] {
  return LIVE_HOSTS.filter((re) => re.test(text)).map(String);
}

export function isForbiddenOrderRoute(relFile: string): boolean {
  const isRoute = /(^|\/)route\.(ts|js)$/.test(relFile) || relFile.startsWith("api" + path.sep);
  if (!isRoute) return false;
  const dir = path.dirname(relFile);
  return ORDER_ROUTE.test(dir.split(path.sep).join("/")) && !dir.startsWith(ALLOWED_ORDER_ROOT);
}

const files = SCAN_DIRS.flatMap((d) => walk(path.join(ROOT, d)));
const self = path.relative(ROOT, __filename);

describe("sin trading real (fase 0 · prueba 4)", () => {
  it("the scanner actually sees the source tree", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it("the detectors catch planted examples", () => {
    expect(findLiveHosts('fetch("https://api.alpaca.markets/v2/orders")')).not.toHaveLength(0);
    expect(findLiveHosts('fetch("https://api.binance.com/api/v3/order")')).not.toHaveLength(0);
    expect(findLiveHosts('fetch("https://paper-api.alpaca.markets/v2/orders")')).toHaveLength(0);
    expect(isForbiddenOrderRoute(path.join("src", "app", "api", "orders", "route.ts"))).toBe(true);
    expect(isForbiddenOrderRoute(path.join("src", "app", "api", "trading", "orders", "route.ts"))).toBe(true);
    expect(isForbiddenOrderRoute(path.join("src", "app", "api", "trading", "paper", "orders", "route.ts"))).toBe(false);
  });

  it("no file mentions a live trading host", () => {
    const hits = files
      .filter((f) => path.relative(ROOT, f) !== self)
      .map((f) => ({ f: path.relative(ROOT, f), hosts: findLiveHosts(readFileSync(f, "utf8")) }))
      .filter((h) => h.hosts.length);
    expect(hits).toEqual([]);
  });

  it("order routes exist only under the simulated broker", () => {
    const bad = files.map((f) => path.relative(ROOT, f)).filter(isForbiddenOrderRoute);
    expect(bad).toEqual([]);
  });
});
