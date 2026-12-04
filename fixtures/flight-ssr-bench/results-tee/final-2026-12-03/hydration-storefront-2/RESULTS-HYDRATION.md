size=full, N=15 interleaved loads per cell, CPU throttle 4x, builds=`/private/tmp/claude-501/-Users-maxcohen-code-react-ecosystem/06b5b122-24aa-475d-bd42-c832a6abf003/scratchpad/builds`.
hydrate ms = __hydrateStart -> __hydrateEnd (median [p25-p75]); script ms = CDP ScriptDuration of the whole load.

| scenario | variant | stubs | HTML B | gzip B | hydrate ms | to-effect ms | busy ms | script ms |
|---|---|---|---|---|---|---|---|---|
| blog-article | off | 0 | 1003820 | 27030 | 50.2 [49.9-50.6] | 49.5 [49.3-49.8] | 50.2 [49.9-50.5] | 102.2 [101.6-103.5] |
| blog-article | all | 301 | 955404 | 26164 | 53.1 [52.4-53.4] | 52.5 [52.1-52.9] | 53.0 [52.3-53.4] | 104.1 [103.1-105.0] |
| realistic-storefront | off | 0 | 156342 | 12256 | 37.7 [37.2-38.4] | 37.3 [37.0-37.8] | 37.5 [37.0-38.4] | 90.3 [88.4-91.0] |
| realistic-storefront | all | 6 | 154086 | 11396 | 38.5 [38.0-40.1] | 38.3 [37.5-39.7] | 38.4 [37.9-40.1] | 92.1 [91.0-93.0] |
