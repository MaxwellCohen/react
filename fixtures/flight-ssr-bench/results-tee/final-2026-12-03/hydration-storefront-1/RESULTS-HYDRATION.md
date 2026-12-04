size=full, N=15 interleaved loads per cell, CPU throttle 4x, builds=`/private/tmp/claude-501/-Users-maxcohen-code-react-ecosystem/06b5b122-24aa-475d-bd42-c832a6abf003/scratchpad/builds`.
hydrate ms = __hydrateStart -> __hydrateEnd (median [p25-p75]); script ms = CDP ScriptDuration of the whole load.

| scenario | variant | stubs | HTML B | gzip B | hydrate ms | to-effect ms | busy ms | script ms |
|---|---|---|---|---|---|---|---|---|
| blog-article | off | 0 | 1003820 | 27030 | 50.2 [49.5-51.3] | 49.7 [49.2-50.9] | 50.1 [49.5-51.2] | 103.0 [101.9-103.9] |
| blog-article | all | 301 | 955404 | 26164 | 53.8 [53.4-54.8] | 53.3 [52.9-54.1] | 53.6 [53.3-54.7] | 105.0 [104.1-106.7] |
| realistic-storefront | off | 0 | 156342 | 12256 | 37.0 [36.7-37.6] | 36.7 [36.3-37.0] | 36.9 [36.3-37.2] | 89.3 [88.7-90.5] |
| realistic-storefront | all | 6 | 154086 | 11396 | 38.7 [38.4-39.0] | 38.3 [37.6-38.5] | 38.7 [38.3-39.0] | 91.9 [91.0-92.7] |
