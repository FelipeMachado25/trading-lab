<!-- Draft for a GitHub issue. Publish with:
gh issue create --repo FelipeMachado25/trading-lab --title "Walk-forward skips the overnight gap at every 6-month window boundary" --label bug --body-file docs/launch/issue-walkforward-boundary-gap.md
-->
## Summary

`walk_forward()` restarts every 6-month test window in cash. Each window starts flat at the last training close and buys at the next open. Two side effects follow:

- The stitched equity never sees the overnight move between that close and that open.
- Every boundary pays one extra round of entry costs.

The same method measures the strategies and the SPY benchmark, so comparisons inside the engine are consistent. The absolute numbers are not continuous buy and hold, though.

## Size, measured on real data

Discovery run 15 (data as of 2026-12-15, test windows 2023-11-27 → 2025-12-23):

| | Return |
|---|---|
| SPY, plain buy & hold (bought once, never re-entered) | **+55.8%** |
| SPY, walk-forward benchmark (`spy_wf`) | **+58.1%** |
| Overnight moves skipped at the 5 boundaries | **−1.75%** in total: −0.09%, +0.16%, −0.59%, −1.03%, −0.22% |
| Extra entries | 5 × (fee + 0.05% slippage) |

The 2.3-point difference is fully explained by the skipped gaps net of the extra entries. Discovery signals that are invested at a boundary get the same treatment.

## Where

- `tradinglab/walkforward.py`: `walk_forward()`. Each window calls `run_backtest(... win.test_start - 1, win.test_end, equity)` with a fresh account.
- Everything built on it is affected: the Lab's walk-forward column, proposal acceptance, discovery validation (`tradinglab/discovery/validate.py`), and the Strategy replay view, which uses the same method on purpose so its numbers match the Discovery tab.

## Proposed fix

Carry positions across window boundaries instead of liquidating them implicitly:

1. Pick each window's parameters on its training data exactly as today.
2. Run **one continuous backtest** over all test windows, with a weights matrix whose rows come from the parameter set chosen for that window.
3. A boundary then only trades the difference between the old and new weights. If the parameters don't change anything, nothing is traded and the overnight gap is earned or lost like any other night.

Expected effect: SPY's walk-forward equals plain buy & hold (minus one entry), and signals that stay invested across a boundary stop getting a free reset.

## Before merging

- [ ] Test: `walk_forward(BuyAndHold)` on SPY matches plain buy & hold within 0.1%.
- [ ] Test: a constant-weight strategy trades only once across all windows.
- [ ] Re-run discovery validation on stored history and document how thresholds and accepted signals change. The rising threshold and past acceptances were calibrated with the current method.
- [ ] Update the Strategy replay footnote once the two methods agree.
