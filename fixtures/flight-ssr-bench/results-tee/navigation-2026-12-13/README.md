# Navigation after hydration, December 13, 2026

A full Flight payload updates a page that hydrated from HTML-first stubs. Three experimental production builds, all with HTML-first enabled:

| Variant | Build |
| --- | --- |
| `before` | `af7e6d59c4`, the original POC |
| `merged` | `e25d9da86c`: patches applied during commit, original markup kept for Back |
| `fixed` | `adfb67c513`: `merged` plus a direct comparison of a single text node and string `className` |

| Full payload update | Rounds | `before` | `merged` | `fixed` |
| --- | ---: | ---: | ---: | ---: |
| Change the class on all 1,000 rows (`server-table-client-rows`) | 18 | 70.0 ms | 85.1 ms | 69.8 ms |
| Change one cell in a 1,000 × 20 grid (`data-grid-server-cells`) | 12 | 196.6 ms | 205.7 ms | 152.4 ms |

Medians from navigation start to the first React effect after commit. Chromium 139.0.7258.5 headless shell, 4× CPU throttling, rounds rotated through all six build orders. Each run checked that the table element survived and that the new classes or cell text were in the DOM.

Files: `table-final.json` and `grid-final.json` hold every sample (`ms` elapsed, `cpu` CDP script duration, `k` round). `table.js` and `grid.js` are the drivers, run from `fixtures/flight-ssr-bench` with `scenarios-lib`. `manifest.json` describes the run.
