"""Phase 7: discovery engine. Runs on GitHub Actions after the US close (see .github/workflows/discovery.yml).
It proposes signals with the agent, validates them without touching a reserved final year, trials them
live in its own simulated portfolio, promotes or retires them, and allocates capital with Mean-CVaR."""
