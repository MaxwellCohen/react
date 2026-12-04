# Intermediate run, PR #28 head `b9b38f7cce` (2026-12-03)

Same commands as `../final-2026-12-03/README.md`, on the head that added the 256-level stub depth cap. Superseded by `../final-2026-12-03c/` (head `af7e6d59c4`, which passes the depth as an argument). Kept for the `attributes-styles-aria` runs:

- Check: 45/45 smoke and 44/45 full in Chromium and Firefox (`client-children-inspect` fails off and on, as before).
- Totals (`totals.md`): gzip -41.3%, inlined Flight -61.1%.
- Hydration, all 15 pages in one run (`hydration/`, load 3.3-4.6). `attributes-styles-aria` measured +22%. `hydration-aria-1/`, `-2/` repeat it on this build, and `hydration-aria-dec3/` on the December 3 build (`../final-2026-12-03/`, which measured -7% then): all three are +20% to +23%. The page is bimodal with the flag on; see `../final-2026-12-03c/README.md`.
