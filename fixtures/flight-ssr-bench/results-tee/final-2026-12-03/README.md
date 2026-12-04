# Final validation, PR #28 head `e1ccb8fd59` (2026-12-03)

PR #28 after merging react/main `d27a4db0e2` (Andrew's #38401 late rows, #38242 unpaired surrogates). Fresh experimental production builds (`yarn build-for-flight-prod`). `off` = flag false, `all` = `enableFlightHTMLFirst` forced true. Chromium 139 headless shell, Firefox 159, Apple silicon Mac.
Commands are those of `../final-2026-11-24/README.md`, with `--variants off,all`.

- Check, smoke: Chromium 45/45, Firefox 45/45.
- Check, full: Chromium 44/45, Firefox 44/45. `client-children-inspect` fails in `off` and `all` alike (its expected count is for smoke size), as on November 24.
- Totals: `totals.md`, within a few bytes of `../final-2026-11-24b/totals.md` (gzip -41.3%, inlined Flight -61.1%).
- `scenarios:metrics` exits 1 on its non-determinism note (Suspense-heavy pages), as before.

Hydration (N=15, 4x throttle):

- `hydration/`: first run of the 9 pages in the README's `--only` list. The machine's load average rose to 10-20 from other work during it (`realistic-storefront` +34%, other pages off by up to 25%), so it is not used.
- `hydration-rerun/` (the same 9 pages, load 2-3 at the start) and `hydration-extra/` (the other 6 of the 15 pages, load about 5): the run of record, in `hydration-table.md`.
- `hydration-storefront-1/`, `-2/`: two more runs of `blog-article` and `realistic-storefront`. Across the runs, `blog-article` is 4-7% slower with the flag on (November 24: +4%) and `realistic-storefront` 2-5% (November 24: +2%).
