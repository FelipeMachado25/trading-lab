# Trading Lab — architecture (one slide)

```mermaid
flowchart LR
  A["Market data<br/>daily bars · yfinance"] --> B[("Postgres")]
  B --> C["Research & discovery agents<br/>LLM proposes formulas"]
  C --> D["Safe formula compiler<br/>closed list of 19 operators"]
  D --> E["Walk-forward<br/>2y train → 6m test, rolling"]
  E --> F["Holdout year<br/>last 252 days, used once"]
  F --> G{"SPY gate<br/>beats buy & hold?"}
  G -->|yes| H["Live paper trial<br/>20 market days · 5% sleeve"]
  H --> I["Simulated portfolio<br/>Mean-CVaR allocation"]
  I --> J["Web UI<br/>Market · Portfolio · Lab · Journal · Agent"]
```

## Stack

- **Frontend:** Next.js 16 (App Router), React 19, Tailwind 4, TradingView Lightweight Charts.
- **Backend:** TypeScript route handlers + Python 3.12 FastAPI (pandas backtests, walk-forward, CVXPY Mean-CVaR).
- **Data / DB:** any Postgres 14+ (node-postgres, or Neon's serverless driver for Neon URLs); daily bars from yfinance.
- **Models:** any OpenAI-compatible endpoint — NVIDIA Nemotron (hosted) or a local model (Ollama, LM Studio, llama.cpp, vLLM).
- **Deploy / CI:** runs locally (`npm run dev:all`) or on Vercel with a daily cron; GitHub Actions for tests, gitleaks and the discovery engine.
