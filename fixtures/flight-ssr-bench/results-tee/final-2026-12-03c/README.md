# Final validation, PR #28 head `af7e6d59c4` (2026-12-03, third run)

Same commands as `../final-2026-12-03/README.md`. The head adds a 256-level cap on stub depth (`b9b38f7cce`, passed as an argument in `af7e6d59c4`) and test-only commits to `e1ccb8fd59`. Hydration ran on all 15 pages in one call (load 2.8-3.8).

- Check, smoke: Chromium 45/45, Firefox 45/45.
- Check, full: Chromium 44/45, Firefox 44/45. `client-children-inspect` fails in `off` and `all` alike, as before.
- Totals: `totals.md` (gzip -41.3%, inlined Flight -61.1%), the same as `../final-2026-12-03/` within a few bytes.
- Hydration: `hydration-table.md`.

`attributes-styles-aria` is bimodal with the flag on. In every run since December 3, about half the loads finish hydrating in about 61 ms and the rest in about 84 ms (25th and 75th percentiles 60.9 / 84.6 ms on December 3, 62.3 / 84.2 ms here), against 66-69 ms off. The median falls in either group, so it read -7% on December 3 and +22% to +24% since, on both builds. Its script time is lower with the flag (113 ms against 120 ms) and so is its total task time (348 against 372 ms), so the slow loads wait rather than work more. The cause is not known.
