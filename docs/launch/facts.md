# Trading Lab — launch facts

Exact values only, each with where it comes from. As of 2026-12-15.

## Discovery engine results

| Fact | Value | Source |
|---|---|---|
| Proposals processed by the engine | **65** (63 evaluated, 1 skipped as an exhausted family, 1 invalid formula) | GitHub Actions logs of every successful `discovery.yml` run, 2026-11-28 → 2026-12-15 (`tested` array in each run's output) |
| Signals accepted | **1** | Same logs (`"accepted": true`) |
| Name of the accepted signal | **Zscore_Momentum_Alta** (family `sma+zscore`) | Run 49511674557, 2026-12-15 |
| Its walk-forward and holdout result vs SPY | **Not in the logs.** Read both values on the card at Agent → Discovery → Candidates, "Walk-forward … vs …" and "Holdout year … vs …". | `signals.metrics` in the production DB |

The app's own counter at Agent → Discovery → "Signals tested" counts evaluated formulas only, so it should read 63. Check it on screen before quoting.

## Method

| Fact | Value | Source |
|---|---|---|
| Holdout year | The last **252 market days** (~12 months) of the 5-year window. It is never used to choose parameters, only once as the final acceptance exam with the parameters fixed. | `tradinglab/discovery/rules.py` (`HOLDOUT_DAYS = 252`), `tradinglab/discovery/validate.py` |
| Walk-forward | Picks parameters on 2 years, tests the next 6 months, then rolls forward 6 months. Only the test windows count. | `tradinglab/walkforward.py`; Lab glossary in `src/lib/lab/learn.ts` |
| SPY gate | Walk-forward total return must beat SPY buy-and-hold. In the holdout year it must beat SPY by a margin that rises with the number of signals tested. | `tradinglab/discovery/rules.py` (`acceptance_reasons`, `threshold`) |
| Disqualification | Max drawdown > 20% or fewer than 20 trades | `tradinglab/discovery/rules.py`, `tradinglab/tournament.py` |
| Fee | **$1.10 per order**, fixed, in USD, the same in the paper broker, backtests, discovery and the replay. Trades made before this change keep the fee they were charged (€1 at that day's rate). | `PAPER_COMMISSION_USD` (default 1.10) in `src/lib/paper/core.ts` and `tradinglab/tournament.py` |
| Slippage | **0.05%** of the price, against you, on every fill | `PAPER_SLIPPAGE` default `0.0005` in `src/lib/paper/core.ts` and `tradinglab/tournament.py` |
| Fills | Market orders fill at the **next bar's open**; limit orders fill when a later bar touches the price | `src/lib/paper/core.ts` |
| Paper account | **$1,000,000** starting cash by default; max **20%** per position | `PAPER_STARTING_CASH`, `PAPER_MAX_POSITION_PCT` in `src/lib/paper/core.ts` |
| Agent's own portfolio | **$10,000**; each signal in trial gets **5%**; promotion after **20** market days | `AGENT_STARTING_CASH` in `tradinglab/discovery/engine.py`; `tradinglab/discovery/rules.py` |

## Models

| Fact | Value | Source |
|---|---|---|
| Default hosted models | `nvidia/nemotron-3-ultra-550b-a55b`, falling back to `nvidia/nemotron-3.5-super-vl-120b-a12b` | `src/lib/agent/llm.ts`, `tradinglab/discovery/llm.py` |
| Local models | Any OpenAI-compatible server through `LLM_BASE_URL` + `LLM_MODEL`: Ollama, LM Studio, llama.cpp server, vLLM | `src/lib/agent/llm.ts`, `tradinglab/discovery/llm.py` |
| How local models were tested | **With unit tests and mocked HTTP only.** No real Ollama or LM Studio run was done. | `tests/agent.test.ts`, `tests_py/test_discovery.py` |
| NVIDIA free tier | The app caps itself at **30 requests/min** and notes that the free key allows **40/min**. Not re-verified against NVIDIA's current terms: check build.nvidia.com before quoting. Safe wording: "on NVIDIA's free tier, which has usage limits". | `src/lib/agent/limiter.ts`, tooltip in `src/components/trading/AgentTab.tsx` |

## Tests

| Fact | Value | Source |
|---|---|---|
| Python tests | **139** (+2 opt-in smoke tests against a real DB) | `pytest tests_py` |
| Node tests | **104** unit (+8 opt-in integration tests, `SMOKE=1`) | `npm test`, `tests/integration/` |
| Total run in CI on every push | **243**, plus a gitleaks secret scan of the full history | `.github/workflows/ci.yml` |

## Strategy replay (Portfolio → Strategy replay) — final, like for like

Historical replay · not live trading · past results don't predict future ones. Source: `tradinglab/replay.py`, run on
the production bars as of **2026-12-15** (data day of discovery run 15, trials #63 and #64), read-only.

### Setup

- **Window:** **2023-11-27 → 2025-12-23**. These are the discovery engine's walk-forward test windows. The last year (2025-12-24 → 2026-12-15) is the engine's holdout and is not in the window.
- **Method:** all four lines use the engine's walk-forward method. It restarts every 6 months, so the lines match the Discovery tab.
- **Capital and costs:** $100,000 each; **$1.10 per order** + 0.05% slippage; decisions at the close, fills at the next open.
- **Returns:** total return. Prices are adjusted for splits and dividends (yfinance `auto_adjust=True`), the same for every line.
- **Metric conventions:** Sharpe uses a 0% risk-free rate. Volatility is annualized from daily returns on SPY's trading days. Time invested is the average share of equity in positions.

### Results

| Strategy | Total return | CAGR | Max drawdown | Volatility | Sharpe | Time invested | Orders | Fees + slippage |
|---|---|---|---|---|---|---|---|---|
| SPY buy & hold (benchmark) | **+58.12%** | 24.74% | 18.8% | 16.2% | 1.45 | 99.8% | 5 | $324 ($6 + $319) |
| Equal-weight watchlist (SPY, QQQ, IWM, AAPL, MSFT, NVDA, AMZN, ASML; monthly) | **+77.76%** | 31.99% | 23.7% | 23.0% | 1.33 | 99.8% | 240 | $666 ($264 + $402) |
| Zscore_Momentum_Alta (accepted) | **+64.06%** | 26.98% | 14.2% | 15.6% | 1.62 | 85.2% | 116 | $876 ($128 + $748) |
| Ret_Momentum_Filtro_Tendencia (rejected near miss) | **+54.39%** | 23.31% | 12.8% | 13.8% | 1.60 | 77.0% | 227 | $1,651 ($250 + $1,401) |

### Notes shown in the app

- Under the table: "Signals trade a 10-symbol universe and hold cash when their rule is out. Watchlist picked today (hindsight: NVDA +292.5% in this window)."
- Footnote: "Plain SPY buy & hold returned +55.8%. The walk-forward method restarts every 6 months and skips overnight gaps at the boundaries."
- Issue draft for that boundary gap: `docs/launch/issue-walkforward-boundary-gap.md` (not published).

### Checks against the engine

| Check | Result |
|---|---|
| SPY line vs the engine's benchmark | +58.12% vs +58.12% (exact) |
| Ret_Momentum_Filtro_Tendencia vs the engine | +54.39% vs +54.39% (exact) |
| Zscore_Momentum_Alta vs the engine | +64.06% vs +64.06% (exact) |
| Plain SPY (footnote) vs the raw SPY price change | within 0.05% of the final value |

### Rules of the two discovery signals

These are their exact rules, from `signal_trials.spec`. Walk-forward re-picks the parameters from the grid every 6 months.

- **Zscore_Momentum_Alta**
  - Entry: `close > sma(close, lento) and zscore(close, corto) > 0`
  - Exit: `close < sma(close, lento)`
  - Grid: corto ∈ {10, 20, 30}, lento ∈ {150, 200, 250}
- **Ret_Momentum_Filtro_Tendencia**
  - Entry: `ret(close, mom) > 0 and close > sma(close, lenta)`
  - Exit: `close < sma(close, lenta)`
  - Grid: mom ∈ {30, 63, 90}, lenta ∈ {80, 100, 120}
