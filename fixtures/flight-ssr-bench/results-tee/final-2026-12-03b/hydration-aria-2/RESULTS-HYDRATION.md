size=full, N=15 interleaved loads per cell, CPU throttle 4x, builds=`/private/tmp/claude-501/-Users-maxcohen-code-react-ecosystem/06b5b122-24aa-475d-bd42-c832a6abf003/scratchpad/builds2`.
hydrate ms = __hydrateStart -> __hydrateEnd (median [p25-p75]); script ms = CDP ScriptDuration of the whole load.

| scenario | variant | stubs | HTML B | gzip B | hydrate ms | to-effect ms | busy ms | script ms |
|---|---|---|---|---|---|---|---|---|
| attributes-styles-aria | off | 0 | 1132167 | 52946 | 68.5 [67.9-69.3] | 67.8 [67.0-68.4] | 68.6 [67.9-68.8] | 119.9 [119.0-120.8] |
| attributes-styles-aria | all | 1298 | 806654 | 43850 | 84.1 [62.8-86.1] | 82.2 [62.4-84.3] | 84.1 [62.8-85.7] | 113.2 [112.7-113.8] |
