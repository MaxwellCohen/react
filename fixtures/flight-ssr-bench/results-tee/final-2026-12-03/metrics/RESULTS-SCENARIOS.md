# Scenario corpus results

size=full, N=1 interleaved renders per cell, builds=`/private/tmp/claude-501/-Users-maxcohen-code-react-ecosystem/06b5b122-24aa-475d-bd42-c832a6abf003/scratchpad/builds`. Bytes are deterministic; times are in-process Flight->Fizz render (median ms [Q1-Q3]) and noisy on a shared machine.
Percentages are vs the flags-off build. REGRESSION: any bytes +0.5% or time ratio >1.05 with non-overlapping IQRs. NO-BENEFIT: gzip change within +-1%.

| scenario | expected | variant | HTML B | gzip B | brotli B | inlined Flight B | median ms [IQR] | time x off | flags |
|---|---|---|---|---|---|---|---|---|---|
| all-client | none | off | 5336 | 997 | 632 | 365 | 1.32 [1.32-1.32] | 1.00 |  |
| all-client | none | all | 5336 (0.0%) | 997 (0.0%) | 632 (0.0%) | 365 (0.0%) | 1.43 [1.43-1.43] | 1.08 | REGRESSION NO-BENEFIT |
| attributes-styles-aria | high | off | 1132167 | 52946 | 30183 | 704093 | 33.74 [33.74-33.74] | 1.00 |  |
| attributes-styles-aria | high | all | 806654 (-28.8%) | 43850 (-17.2%) | 25473 (-15.6%) | 378580 (-46.2%) | 20.00 [20.00-20.00] | 0.59 |  |
| blog-article | high | off | 1003820 | 27030 | 12684 | 562730 | 11.79 [11.79-11.79] | 1.00 |  |
| blog-article | high | all | 955404 (-4.8%) | 26164 (-3.2%) | 13036 (+2.8%) | 514314 (-8.6%) | 13.06 [13.06-13.06] | 1.11 | REGRESSION |
| cart-quantity-steppers | low | off | 128173 | 7112 | 4374 | 72860 | 3.68 [3.68-3.68] | 1.00 |  |
| cart-quantity-steppers | low | all | 101442 (-20.9%) | 6087 (-14.4%) | 3711 (-15.2%) | 46129 (-36.7%) | 2.55 [2.55-2.55] | 0.69 |  |
| client-aschild-slot | low | off | 145715 | 9301 | 4116 | 96044 | 4.75 [4.75-4.75] | 1.00 |  |
| client-aschild-slot | low | all | 145715 (0.0%) | 9301 (0.0%) | 4116 (0.0%) | 96044 (0.0%) | 4.17 [4.17-4.17] | 0.88 | NO-BENEFIT |
| client-children-inspect | low | off | 23626 | 2394 | 1575 | 14270 | 1.26 [1.26-1.26] | 1.00 |  |
| client-children-inspect | low | all | 23626 (0.0%) | 2394 (0.0%) | 1575 (0.0%) | 14270 (0.0%) | 1.10 [1.10-1.10] | 0.87 | NO-BENEFIT |
| client-composition-slot | low | off | 21008 | 3007 | 1542 | 14326 | 1.22 [1.22-1.22] | 1.00 |  |
| client-composition-slot | low | all | 21008 (0.0%) | 3007 (0.0%) | 1542 (0.0%) | 14326 (0.0%) | 1.28 [1.28-1.28] | 1.04 | NO-BENEFIT |
| client-only-wrapper | low | off | 1065 | 551 | 448 | 847 | 0.26 [0.26-0.26] | 1.00 |  |
| client-only-wrapper | low | all | 1065 (0.0%) | 551 (0.0%) | 448 (0.0%) | 847 (0.0%) | 0.26 [0.26-0.26] | 1.00 | NO-BENEFIT |
| client-suspends-in-ssr | high | off | 258520 | 18906 | 8170 | 167779 | 27.02 [27.02-27.02] | 1.00 |  |
| client-suspends-in-ssr | high | all | 124680 (-51.8%) | 12610 (-33.3%) | 5408 (-33.8%) | 14201 (-91.5%) | 24.04 [24.04-24.04] | 0.89 | NONDETERMINISTIC-BYTES |
| comments-thread-recursive | high | off | 426839 | 13776 | 10570 | 280221 | 20.58 [20.58-20.58] | 1.00 |  |
| comments-thread-recursive | high | all | 227529 (-46.7%) | 10108 (-26.6%) | 7271 (-31.2%) | 80911 (-71.1%) | 8.30 [8.30-8.30] | 0.40 |  |
| dangerous-inner-html | high | off | 316609 | 19812 | 9822 | 183727 | 3.95 [3.95-3.95] | 1.00 |  |
| dangerous-inner-html | high | all | 136925 (-56.8%) | 9886 (-50.1%) | 4803 (-51.1%) | 4043 (-97.8%) | 2.46 [2.46-2.46] | 0.62 |  |
| dashboard-client-widgets | low | off | 42053 | 3953 | 2631 | 15898 | 1.85 [1.85-1.85] | 1.00 |  |
| dashboard-client-widgets | low | all | 40234 (-4.3%) | 3692 (-6.6%) | 2399 (-8.8%) | 14079 (-11.4%) | 2.00 [2.00-2.00] | 1.08 | REGRESSION |
| data-grid-client-cells | none | off | 536705 | 69651 | 33898 | 331177 | 22.04 [22.04-22.04] | 1.00 |  |
| data-grid-client-cells | none | all | 535249 (-0.3%) | 69593 (-0.1%) | 34141 (+0.7%) | 329721 (-0.4%) | 26.81 [26.81-26.81] | 1.22 | REGRESSION NO-BENEFIT |
| data-grid-server-cells | high | off | 2298816 | 227141 | 112168 | 1611175 | 95.84 [95.84-95.84] | 1.00 |  |
| data-grid-server-cells | high | all | 688392 (-70.1%) | 92333 (-59.3%) | 50968 (-54.6%) | 751 (-100.0%) | 32.76 [32.76-32.76] | 0.34 |  |
| deep-tree | high | off | 47201 | 3139 | 1610 | 29539 | 2.22 [2.22-2.22] | 1.00 |  |
| deep-tree | high | all | 47252 (+0.1%) | 3140 (+0.0%) | 1600 (-0.6%) | 29590 (+0.2%) | 1.80 [1.80-1.80] | 0.81 | NO-BENEFIT EXPECTED-HIGH-GOT-NONE |
| docs-sidebar-toc | high | off | 697962 | 39528 | 17574 | 456020 | 84.52 [84.52-84.52] | 1.00 |  |
| docs-sidebar-toc | high | all | 251341 (-64.0%) | 16446 (-58.4%) | 6889 (-60.8%) | 9399 (-97.9%) | 13.91 [13.91-13.91] | 0.16 |  |
| form-controls-uncontrolled | high | off | 324433 | 26409 | 9460 | 208309 | 11.37 [11.37-11.37] | 1.00 |  |
| form-controls-uncontrolled | high | all | 324484 (+0.0%) | 26416 (+0.0%) | 9345 (-1.2%) | 208360 (+0.0%) | 15.64 [15.64-15.64] | 1.38 | REGRESSION NO-BENEFIT EXPECTED-HIGH-GOT-NONE |
| fragments-arrays-keys | low | off | 2051 | 790 | 649 | 1533 | 0.51 [0.51-0.51] | 1.00 |  |
| fragments-arrays-keys | low | all | 2051 (0.0%) | 790 (0.0%) | 649 (0.0%) | 1533 (0.0%) | 0.48 [0.48-0.48] | 0.94 | NO-BENEFIT |
| full-refresh-focus | low | off | 1266 | 658 | 527 | 871 | 0.44 [0.44-0.44] | 1.00 |  |
| full-refresh-focus | low | all | 1266 (0.0%) | 658 (0.0%) | 527 (0.0%) | 871 (0.0%) | 0.42 [0.42-0.42] | 0.97 | NO-BENEFIT |
| head-hoistables | low | off | 66589 | 4837 | 2839 | 40014 | 2.34 [2.34-2.34] | 1.00 |  |
| head-hoistables | low | all | 66538 (-0.1%) | 4844 (+0.1%) | 2810 (-1.0%) | 39963 (-0.1%) | 2.59 [2.59-2.59] | 1.11 | REGRESSION NO-BENEFIT |
| huge-inline-svg | high | off | 1181376 | 113793 | 48716 | 736823 | 44.38 [44.38-44.38] | 1.00 |  |
| huge-inline-svg | high | all | 570951 (-51.7%) | 57128 (-49.8%) | 20761 (-57.4%) | 126398 (-82.8%) | 24.10 [24.10-24.10] | 0.54 |  |
| i18n-text-heavy | high | off | 251241 | 11165 | 5962 | 150804 | 5.78 [5.78-5.78] | 1.00 |  |
| i18n-text-heavy | high | all | 108646 (-56.8%) | 6437 (-42.3%) | 3118 (-47.7%) | 8209 (-94.6%) | 3.01 [3.01-3.01] | 0.52 |  |
| islands-many-tiny | low | off | 428823 | 14699 | 6988 | 232150 | 7.35 [7.35-7.35] | 1.00 |  |
| islands-many-tiny | low | all | 428631 (-0.0%) | 14625 (-0.5%) | 6873 (-1.6%) | 231958 (-0.1%) | 6.74 [6.74-6.74] | 0.92 | NO-BENEFIT |
| keyed-list-client-reorder | low | off | 1482 | 623 | 506 | 1017 | 0.40 [0.40-0.40] | 1.00 |  |
| keyed-list-client-reorder | low | all | 1482 (0.0%) | 623 (0.0%) | 506 (0.0%) | 1017 (0.0%) | 0.34 [0.34-0.34] | 0.85 | NO-BENEFIT |
| marketing-style-jsonld | high | off | 624279 | 70071 | 23643 | 318652 | 3.88 [3.88-3.88] | 1.00 |  |
| marketing-style-jsonld | high | all | 306450 (-50.9%) | 35578 (-49.2%) | 19404 (-17.9%) | 823 (-99.7%) | 3.09 [3.09-3.09] | 0.80 |  |
| modal-children-toggle | low | off | 1022 | 554 | 451 | 790 | 1.37 [1.37-1.37] | 1.00 |  |
| modal-children-toggle | low | all | 1022 (0.0%) | 554 (0.0%) | 451 (0.0%) | 790 (0.0%) | 1.37 [1.37-1.37] | 1.00 | NO-BENEFIT |
| nested-layouts-context | low | off | 89824 | 5291 | 2661 | 55561 | 3.19 [3.19-3.19] | 1.00 |  |
| nested-layouts-context | low | all | 40151 (-55.3%) | 3123 (-41.0%) | 1668 (-37.3%) | 5888 (-89.4%) | 1.59 [1.59-1.59] | 0.50 |  |
| nested-suspense-waterfall | low | off | 3155 | 1230 | 1001 | 1518 | 96.83 [96.83-96.83] | 1.00 |  |
| nested-suspense-waterfall | low | all | 3155 (0.0%) | 1230 (0.0%) | 1001 (0.0%) | 1518 (0.0%) | 96.47 [96.47-96.47] | 1.00 | NO-BENEFIT |
| product-detail-reviews | high | off | 391176 | 16498 | 11469 | 236789 | 8.35 [8.35-8.35] | 1.00 |  |
| product-detail-reviews | high | all | 162164 (-58.5%) | 8666 (-47.5%) | 5734 (-50.0%) | 7777 (-96.7%) | 4.49 [4.49-4.49] | 0.54 |  |
| product-listing | high | off | 1133625 | 55789 | 25042 | 747443 | 42.94 [42.94-42.94] | 1.00 |  |
| product-listing | high | all | 1133319 (-0.0%) | 55756 (-0.1%) | 24653 (-1.6%) | 747137 (-0.0%) | 84.52 [84.52-84.52] | 1.97 | REGRESSION NO-BENEFIT EXPECTED-HIGH-GOT-NONE |
| realistic-storefront | high | off | 156342 | 12256 | 6455 | 101533 | 5.42 [5.42-5.42] | 1.00 |  |
| realistic-storefront | high | all | 154086 (-1.4%) | 11396 (-7.0%) | 6191 (-4.1%) | 99277 (-2.2%) | 6.29 [6.29-6.29] | 1.16 | REGRESSION |
| repeated-long-strings | low | off | 1016770 | 11727 | 4477 | 607475 | 10.81 [10.81-10.81] | 1.00 |  |
| repeated-long-strings | low | all | 1016566 (-0.0%) | 11714 (-0.1%) | 4357 (-2.7%) | 607271 (-0.0%) | 12.80 [12.80-12.80] | 1.18 | REGRESSION NO-BENEFIT |
| repeated-object-props | low | off | 67486 | 2811 | 1588 | 39916 | 4.44 [4.44-4.44] | 1.00 |  |
| repeated-object-props | low | all | 67486 (0.0%) | 2811 (0.0%) | 1588 (0.0%) | 39916 (0.0%) | 4.78 [4.78-4.78] | 1.08 | REGRESSION NO-BENEFIT |
| server-action-form | low | off | 1628 | 869 | 681 | 796 | 0.72 [0.72-0.72] | 1.00 |  |
| server-action-form | low | all | 1628 (0.0%) | 869 (0.0%) | 681 (0.0%) | 796 (0.0%) | 0.42 [0.42-0.42] | 0.59 | NO-BENEFIT |
| server-element-via-props | low | off | 1835 | 777 | 635 | 1270 | 0.62 [0.62-0.62] | 1.00 |  |
| server-element-via-props | low | all | 1835 (0.0%) | 777 (0.0%) | 635 (0.0%) | 1270 (0.0%) | 0.73 [0.73-0.73] | 1.18 | REGRESSION NO-BENEFIT |
| server-error-in-suspense | low | off | 1308 | 623 | 510 | 991 | 1.06 [1.06-1.06] | 1.00 |  |
| server-error-in-suspense | low | all | 1308 (0.0%) | 623 (0.0%) | 510 (0.0%) | 991 (0.0%) | 1.20 [1.20-1.20] | 1.14 | REGRESSION NO-BENEFIT |
| server-table-client-rows | high | off | 635613 | 42257 | 21782 | 491373 | 46.41 [46.41-46.41] | 1.00 |  |
| server-table-client-rows | high | all | 173664 (-72.7%) | 22871 (-45.9%) | 9365 (-57.0%) | 29424 (-94.0%) | 26.43 [26.43-26.43] | 0.57 |  |
| suspense-fallback-shown-late | low | off | 1286 | 643 | 523 | 951 | 15.93 [15.93-15.93] | 1.00 |  |
| suspense-fallback-shown-late | low | all | 1286 (0.0%) | 643 (0.0%) | 523 (0.0%) | 951 (0.0%) | 0.79 [0.79-0.79] | 0.05 | NO-BENEFIT |
| suspense-many-boundaries | low | off | 57510 | 5597 | 3374 | 33286 | 65.91 [65.91-65.91] | 1.00 | NONDETERMINISTIC-BYTES |
| suspense-many-boundaries | low | all | 41961 (-27.0%) | 5430 (-3.0%) | 3204 (-5.0%) | 15460 (-53.6%) | 66.91 [66.91-66.91] | 1.02 | NONDETERMINISTIC-BYTES |
| suspense-staggered | low | off | 13360 | 2107 | 1500 | 7630 | 65.88 [65.88-65.88] | 1.00 | NONDETERMINISTIC-BYTES |
| suspense-staggered | low | all | 10726 (-19.7%) | 2056 (-2.4%) | 1487 (-0.9%) | 4540 (-40.5%) | 96.70 [96.70-96.70] | 1.47 | REGRESSION NONDETERMINISTIC-BYTES |
| tabs-panels-prop | low | off | 1398 | 633 | 525 | 956 | 0.50 [0.50-0.50] | 1.00 |  |
| tabs-panels-prop | low | all | 1398 (0.0%) | 633 (0.0%) | 525 (0.0%) | 956 (0.0%) | 0.46 [0.46-0.46] | 0.91 | NO-BENEFIT |
| tiny-static | low | off | 1632 | 512 | 391 | 1094 | 0.94 [0.94-0.94] | 1.00 |  |
| tiny-static | low | all | 862 (-47.2%) | 419 (-18.2%) | 313 (-19.9%) | 324 (-70.4%) | 0.73 [0.73-0.73] | 0.78 |  |
| tiny-stubs-many | none | off | 568932 | 35302 | 13590 | 379831 | 35.30 [35.30-35.30] | 1.00 |  |
| tiny-stubs-many | none | all | 568881 (-0.0%) | 35288 (-0.0%) | 13626 (+0.3%) | 379780 (-0.0%) | 31.36 [31.36-31.36] | 0.89 | NO-BENEFIT |
| whitespace-entities-text | high | off | 462719 | 22337 | 11767 | 275408 | 9.01 [9.01-9.01] | 1.00 |  |
| whitespace-entities-text | high | all | 193887 (-58.1%) | 11302 (-49.4%) | 5756 (-51.1%) | 6576 (-97.6%) | 5.21 [5.21-5.21] | 0.58 |  |
| wide-tree | high | off | 983513 | 129412 | 46936 | 724323 | 47.21 [47.21-47.21] | 1.00 |  |
| wide-tree | high | all | 259926 (-73.6%) | 26691 (-79.4%) | 7378 (-84.3%) | 736 (-99.9%) | 7.96 [7.96-7.96] | 0.17 |  |
