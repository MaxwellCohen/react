size=full, N=15 interleaved loads per cell, CPU throttle 4x, builds=`/private/tmp/claude-501/-Users-maxcohen-code-react-ecosystem/06b5b122-24aa-475d-bd42-c832a6abf003/scratchpad/builds`.
hydrate ms = __hydrateStart -> __hydrateEnd (median [p25-p75]); script ms = CDP ScriptDuration of the whole load.

| scenario | variant | stubs | HTML B | gzip B | hydrate ms | to-effect ms | busy ms | script ms |
|---|---|---|---|---|---|---|---|---|
| attributes-styles-aria | off | 0 | 1132167 | 52946 | 68.8 [68.0-70.1] | 68.1 [67.3-69.5] | 69.0 [67.7-70.2] | 121.1 [119.8-122.3] |
| attributes-styles-aria | all | 1298 | 806654 | 43850 | 83.8 [73.8-85.1] | 82.1 [72.8-83.7] | 83.3 [73.7-85.0] | 113.3 [111.8-114.5] |
