# Trading Lab

> [!WARNING]
> **Educational, simulation only, not financial advice.** No real money and no real orders, ever. Past or simulated results do not predict future returns.

**A personal lab to learn trading without risking a cent.** Market data, a paper portfolio, a strategy tournament
that refuses to fool itself, a daily journal of *promised vs. real*, and an AI agent that explains, proposes
strategies, tests them on the spot, and keeps discovering new ones on its own.

Self-hosted: download it, run it on your computer, bring your own model (NVIDIA's free Nemotron or one running at home).

The interface is in Spanish; the code and docs are in English.

![Market tab](docs/screenshots/market.png)

## What's inside

| Tab | What you do there |
|---|---|
| **Mercado** (Market) | Candles, volume, SMA 20/50/200 and RSI 14 on TradingView Lightweight Charts. A watchlist for US and European tickers, and paper buy/sell orders. |
| **Cartera** (Portfolio) | Your simulated account: positions, realized/unrealized P&L, equity curve against SPY with the same capital, and history. Orders fill at the next open with commission and slippage. |
| **Laboratorio** (Lab) | A tournament of strategies (momentum, trend, mean reversion, buy & hold…) scored out of sample with walk-forward, always against SPY. Adopt the winner, or run your own formula. |
| **Diario** (Journal) | Every day, what the backtest *promised* vs. what *actually happened* for the strategy you adopted. It shows when a strategy starts to break. |
| **Agente** (Agent) | Ask anything about the market or your data, with optional web search. It proposes strategies in a small, safe formula language, and the lab tests them right there. |
| **Descubrimiento** (Discovery) | An engine that runs every weekday by itself. It proposes signals, validates them, promotes the ones that hold up into its own paper portfolio, and retires those that degrade. |

![Lab tab](docs/screenshots/lab.png)

## The lab that doesn't fool itself

Most backtests look amazing because they were tuned on the same data they are judged on. Here every idea, yours or the AI's, has to pass the same filter:

1. **Walk-forward.** Parameters are chosen on 2 years, tested on the next 6 months, and the window moves forward. Only out-of-sample results count.
2. **Beat the S&P 500.** A strategy that earns less than simply holding SPY is rejected, however good it looks.
3. **A reserved year.** The last year of data is never seen while designing. It is used once, as the final exam.
4. **A rising bar.** The more ideas are tested, the higher the threshold, because with enough tries something always "works" by chance.
5. **Live trial.** Accepted signals trade on paper for 20 market days before they are trusted. They are retired if they fall behind SPY or underdeliver on their promise.

The discovery engine **learns from its own trials**. It remembers every family of indicators it tried, stops proposing exhausted ones, and mutates the near misses and the known winners.

![Agent tab](docs/screenshots/agent.png)

## Architecture

```mermaid
flowchart LR
  UI["Next.js 16 · React 19<br/>Lightweight Charts"] -->|/api/trading| API["Route handlers<br/>(TypeScript)"]
  UI -->|/api/py + short-lived token| PY["FastAPI · pandas<br/>backtests, walk-forward, tournament"]
  API --> DB[(Postgres)]
  PY --> DB
  PY --> YF["Market data<br/>(yfinance)"]
  API --> LLM["LLM: NVIDIA Nemotron<br/>or your own (Ollama…)"]
  API --> WEB["Web search<br/>(Tavily, optional)"]
  CRON["Daily job<br/>(cron / npm run daily)"] --> API
  CRON --> DISC["Discovery engine<br/>Python · CVXPY Mean-CVaR"]
  DISC --> DB
  DISC --> LLM
```

| Layer | Stack |
|---|---|
| Web | Next.js 16 (App Router), React 19, Tailwind 4, TradingView Lightweight Charts |
| Quant | Python 3.12, FastAPI, pandas, a closed formula language (hand-written parser, 19 operators), CVXPY for Mean-CVaR allocation |
| Data | Any Postgres (local, Docker, Neon, Supabase…), daily bars from yfinance |
| AI | Any OpenAI-compatible endpoint: NVIDIA Nemotron (free tier) or a local model via Ollama / LM Studio / llama.cpp / vLLM |
| Auth | `AUTH_MODE=local` (no login, this computer only) or GitHub login with an allowlist |
| Quality | 100+ Node tests (Vitest), 130+ Python tests (pytest), secret scanning (gitleaks) on every push |

## Run it on your computer

You need Node 20+, Python 3.12 and any Postgres 14+. Pick one:

- **On your machine:** `brew install postgresql@17 && brew services start postgresql@17 && createdb trading_lab`, then use
  `DATABASE_URL=postgresql://localhost/trading_lab`. With Docker:
  `docker run -d --name trading-lab-db -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:17`, then use
  `DATABASE_URL=postgresql://postgres:postgres@localhost:5432/postgres`.
- **In the cloud, free:** a [Neon](https://neon.tech) project. Its URL is detected automatically.

```bash
git clone https://github.com/<you>/trading-lab && cd trading-lab
npm install
python3.12 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt -r requirements-discovery.txt   # 3.12+, not macOS's 3.9
cp .env.example .env.local      # fill DATABASE_URL, PY_TOKEN_SECRET and CRON_SECRET (AUTH_MODE=local is already set)
set -a && . ./.env.local && set +a && npm run db:migrate
npm run dev:all                 # Python API + web on http://localhost:3000
```

Then:

1. Open **Laboratorio** and press *Ejecutar torneo*. This downloads 5 years of data and ranks the strategies.
2. Load each day's data and the journal with `npm run daily`, either by hand or scheduled with cron or launchd after the US close.
3. Run the discovery engine with `npm run discovery`. It can also run on GitHub Actions; see `.github/workflows/discovery.yml`.

### Choose your AI

- **NVIDIA (free):** get a key at [build.nvidia.com](https://build.nvidia.com) and set `NVIDIA_API_KEY`.
- **Your own model at home:** with [Ollama](https://ollama.com) running, set:
  ```bash
  LLM_BASE_URL=http://localhost:11434/v1
  LLM_MODEL=qwen3:14b
  ```
  Nothing leaves your machine.
- **No model:** everything except the agent and discovery still works.

### Deploy it (optional)

The repo also runs on Vercel, using `vercel.json` for the Python function and the daily cron. On any public URL, set `AUTH_MODE=github`, a GitHub OAuth app and `ALLOWED_GITHUB_LOGIN=you,a-friend`. Never deploy with `AUTH_MODE=local`.

## Security

- Secrets only live in `.env.local` or your host's environment variables, never in the code. `.env*` is git-ignored except `.env.example`.
- CI runs [gitleaks](https://github.com/gitleaks/gitleaks) on every push and fails if anything that looks like a key, token or connection string is committed.
- In local mode, requests from any host other than `localhost` get a 403.
- The Python API only accepts short-lived HMAC tokens minted by the web app.
- The agent can read your data and explain, but it **never creates orders**.

## Credits

Charts by [TradingView Lightweight Charts™](https://www.tradingview.com/lightweight-charts/) (Apache 2.0). Market data via
[yfinance](https://github.com/ranaroussi/yfinance), for personal and educational use; check Yahoo's terms. Built with
[Claude Code](https://claude.com/claude-code).

## License

MIT. See [LICENSE](LICENSE).
