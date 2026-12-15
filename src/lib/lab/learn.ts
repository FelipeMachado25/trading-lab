/**
 * Plain-English teaching content for the laboratory: what each strategy does, where it comes from,
 * when it tends to work, and why a given result can or cannot be adopted.
 * Written by hand (not generated) so it is reliable and free.
 */
import type { Segments, StrategyResult } from "./types";

export interface StrategyGuide {
  idea: string; // what it does, one paragraph
  basis: string; // what it relies on and where it comes from
  works: string; // when it tends to work
  fails: string; // when it tends to fail
}

export const STRATEGY_GUIDES: Record<string, StrategyGuide> = {
  BuyAndHold: {
    idea: "Buys every asset on day one, in equal parts, and never touches anything again.",
    basis: "The idea behind passive investing, popularized by John Bogle with index funds in the 1970s. SPIVA reports show year after year that most professional managers fail to beat their index over the long run, especially after costs.",
    works: "In markets that rise over the long run, which is what large stock markets have historically done. It pays almost no fees.",
    fails: "It protects you from nothing: if the market falls 30%, you fall 30%. You have to hold on without selling.",
  },
  SmaCross: {
    idea: "Computes two price averages, a fast one (last 20 days) and a slow one (last 50). It stays in while the fast one is above the slow one and exits when it crosses below.",
    basis: "Trend following: the idea that what goes up tends to keep going up for a while. One of the oldest techniques in technical analysis; the 50/200-day cross is known as the \"golden cross\" or \"death cross\".",
    works: "In long, clear trends, up or down: it avoids a good part of the big drops.",
    fails: "In sideways markets: it goes in and out many times in a row, losing a little each time (\"whipsaws\"). It is also always late, because an average needs time to turn.",
  },
  RsiMeanReversion: {
    idea: "The RSI measures from 0 to 100 how much the price has risen or fallen lately. It buys when it drops below 30 (fell \"too much\") and sells above 70 (rose \"too much\").",
    basis: "Invented by J. Welles Wilder in 1978. Mean reversion: the idea that after an exaggerated move the price tends to return to its normal level.",
    works: "In assets that swing within a range, without a strong trend.",
    fails: "In strong sell-offs: something that has fallen a lot can keep falling a lot more, and the strategy buys in the middle of the crash. It also sells too early in strong rallies.",
  },
  MacdTrend: {
    idea: "The MACD is the difference between a fast and a slow average, compared with its own average (the \"signal line\"). It stays in while the MACD is above its signal.",
    basis: "Created by Gerald Appel in the late 1970s. Like the moving-average cross it follows trends, but reacts sooner because it weights recent days more.",
    works: "When a strong trend starts and holds for weeks or months.",
    fails: "It gives many signals: in directionless markets it trades a lot and fees and whipsaws eat the returns.",
  },
  BollingerReversion: {
    idea: "Draws a band around the 20-day average, two standard deviations above and below. It buys when the price closes below the lower band and sells when it gets back to the average.",
    basis: "Bands created by John Bollinger in the 1980s. The idea is statistical: if the price moves far from the usual, it will most likely come back. Another form of mean reversion.",
    works: "In calm markets with short scares that recover quickly. Drawdowns tend to be small because it is out of the market most of the time.",
    fails: "In real crises, when the \"unusual\" becomes normal and the price doesn't come back. And because it spends so much time out, it misses much of the rallies.",
  },
  Momentum12_1: {
    idea: "Once a month it ranks the assets by their return over the last year (skipping the last month) and buys the top 3 in equal parts.",
    basis: "One of the most studied anomalies in finance: Jegadeesh and Titman (1993) showed that winners of the last 3–12 months tend to keep winning. It skips the last month because over very short horizons the opposite happens: the biggest risers tend to pull back a little.",
    works: "In markets with clear, lasting leaders (for example, tech in recent years).",
    fails: "In sharp market turns: when losers rebound all at once the strategy suffers badly (the \"momentum crashes\", as in 2009). Holding only 3 assets makes drawdowns large.",
  },
  DualMomentum: {
    idea: "Once a month it picks the asset that rose the most over the last year and puts everything in it. If even the best one is down, it stays in cash.",
    basis: "Popularized by Gary Antonacci in \"Dual Momentum Investing\" (2014). It combines relative momentum (pick the best) with absolute momentum (only invest if it is rising) to avoid big market drops.",
    works: "In long trends and in prolonged bear markets, where moving to cash saves it.",
    fails: "Everything in a single asset: if it drops suddenly before the next monthly switch, the loss is huge. It also trades very little, so its result depends on very few decisions.",
  },
};

export interface GlossaryEntry { term: string; short: string; long: string }

export const GLOSSARY: Record<string, GlossaryEntry> = {
  score: { term: "Score", short: "A 0–100 grade that combines the metrics.", long: "Blends Sharpe (40%), annual return (30%), profit factor (15%) and win rate (15%). It is for ranking: a strategy with a good score can still be disqualified if it drops too much or trades too little." },
  cagr: { term: "Annual return", short: "How much it earned per year on average.", long: "If a strategy turns $100,000 into $161,000 in 5 years, its annual return is 10%: what it would have earned each year growing at a steady pace." },
  sharpe: { term: "Sharpe", short: "Return per unit of fright.", long: "Created by William Sharpe (Nobel laureate). It divides the return by how much the value swings along the way. Above 1 is good; below 0.5 the ride is very bumpy for what it earns. Two strategies that earn the same are not equal if one scares you twice as much." },
  maxDrawdown: { term: "Max drawdown", short: "The worst drop from a peak.", long: "If the portfolio reaches $120,000 and then falls to $90,000, the drawdown is 25%. It is the metric closest to how it feels: with big drawdowns almost everyone abandons the strategy at the worst moment. The limit here is 20%." },
  winRate: { term: "Win rate", short: "Share of trades that ended in profit.", long: "On its own it misleads: you can win small 90% of the time and lose big the other 10%. That is why it is read together with the profit factor." },
  profitFactor: { term: "Profit factor", short: "Gains divided by losses.", long: "Total won on the good trades divided by total lost on the bad ones. 1.5 means $1.50 won for every dollar lost. Below 1, it loses money. \"∞\" means it had no losing trade." },
  trades: { term: "Trades", short: "How many times it went in and out.", long: "With fewer than 20 in 5 years there are not enough cases to tell skill from luck, so it is disqualified. With very many, fees and slippage weigh more." },
  outOfSample: { term: "Out of sample", short: "Result on data the strategy had not \"seen\".", long: "The data is split in two: the oldest 70% (in sample) and the most recent 30% (out of sample). What matters is how it does on new data: if it only works on the known past, it is probably \"overfitted\", matching the past by chance. To be adopted it must beat SPY out of sample." },
  walkForward: { term: "Walk-forward", short: "A repeated exam on data the strategy hasn't seen.", long: "It picks the best parameters on 2 years of data and tests them on the next 6 months, which it hasn't seen; then moves 6 months forward and repeats. Only those test periods, stitched together, count. Much tougher than a single backtest, because it can't \"memorize\" the past." },
  degradation: { term: "Degradation", short: "What it promised minus what it actually did.", long: "After a tournament, the journal follows each strategy day by day on new real data. If it promised 2% in a month and made 0.5%, degradation is 1.5 points. Strategies that degrade a lot lose points in later tournaments (2 points per point of degradation, max 20)." },
  benchmark: { term: "SPY buy & hold", short: "The benchmark: buy the S&P 500 and do nothing.", long: "If a strategy, with all its work, doesn't beat simply buying SPY and waiting, it isn't worth it: more risk and more complexity to earn less." },
};

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const usd = (x: number) => `$${Math.round(x).toLocaleString("en-US")}`;

/** Why this result can or cannot be adopted, in plain English with its own numbers. */
export function explainVerdict(r: StrategyResult, benchmark: Segments, benchmarkWf?: { totalReturn: number } | null): string[] {
  const out: string[] = [];
  const wf = r.walkForward && benchmarkWf ? r.walkForward.metrics : null;
  const oos = wf ? wf.totalReturn : r.metrics.outOfSample.totalReturn;
  const spyOos = wf ? benchmarkWf!.totalReturn : benchmark.outOfSample.totalReturn;
  const beats = wf ? !!r.beatsBenchmarkWf : r.beatsBenchmarkOos;
  const where = wf ? "in the walk-forward test windows (data it did not use to pick its parameters)" : "on new data (out of sample)";
  for (const d of r.disqualified) {
    if (d.code === "max_drawdown") {
      out.push(`At its worst it was down ${pct(d.value)} from its peak: with $100,000 you would have seen ${usd(100_000 * (1 - d.value))}. The limit is ${pct(d.limit)}, because with drops like that almost everyone abandons the strategy at the worst moment.`);
    } else {
      out.push(`It made only ${d.value} trades in 5 years. With so few cases the result may be pure luck; the minimum to trust it is ${d.limit}.`);
    }
  }
  if (!beats) {
    out.push(`${cap(where)} it made ${pct(oos)}, while SPY doing nothing made ${pct(spyOos)}. If it doesn't beat simply buying SPY, it isn't worth it.`);
  } else if (r.disqualified.length) {
    out.push(`Note: ${where} it did beat SPY (${pct(oos)} vs ${pct(spyOos)}), but that isn't enough if the ride is too risky or there are too few cases.`);
  }
  const gap = r.metrics.inSample.cagr - r.metrics.outOfSample.cagr;
  if (gap > 0.1) {
    out.push(`It did much worse on new data than on old data (${pct(r.metrics.inSample.cagr)} vs ${pct(r.metrics.outOfSample.cagr)} a year): a typical sign that the past favored it by chance.`);
  }
  if (r.penalty) {
    out.push(`It loses ${String(r.penalty)} points because in earlier tournaments it did on average ${pct(r.degradation?.avgDegradation ?? 0)} worse than it promised (degradation).`);
  }
  if (!out.length || r.adoptable) {
    out.unshift(`It passes the filters and ${where} it beats SPY (${pct(oos)} vs ${pct(spyOos)}). It can be adopted: from then on the journal compares what it promised with what really happens.`);
  }
  return out;
}
