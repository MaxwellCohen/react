size=full, N=15 interleaved loads per cell, CPU throttle 4x, builds=`/private/tmp/claude-501/-Users-maxcohen-code-react-ecosystem/06b5b122-24aa-475d-bd42-c832a6abf003/scratchpad/builds2`.
hydrate ms = __hydrateStart -> __hydrateEnd (median [p25-p75]); script ms = CDP ScriptDuration of the whole load.

| scenario | variant | stubs | HTML B | gzip B | hydrate ms | to-effect ms | busy ms | script ms |
|---|---|---|---|---|---|---|---|---|
| attributes-styles-aria | off | 0 | 1132167 | 52946 | 67.8 [67.3-68.9] | 67.1 [66.6-68.8] | 67.8 [67.1-68.7] | 120.2 [119.2-121.3] |
| attributes-styles-aria | all | 1298 | 806654 | 43850 | 82.4 [62.1-84.2] | 80.4 [61.5-82.3] | 82.1 [62.0-84.0] | 111.9 [110.5-114.6] |
