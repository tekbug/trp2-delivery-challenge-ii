# Switch audit: smoke-stock

Counterfactual: anthropic/claude-haiku-5-5 at reasoning medium. Judge: claude-opus-5-5. Regret = the strongest model's step was judged better, as a share of audited calls.

| Group | Calls | Same | Same target | Different | Judged equal | Cheap better | Strongest better (minor / major) | Unjudged | Regret, major | Regret, any |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| all | 6 | 0 | 0 | 6 | 0 | 1 | 5 / 0 | 0 | 0% | 83% |
| phase: unknown | 6 | 0 | 0 | 6 | 0 | 1 | 5 / 0 | 0 | 0% | 83% |
| model: harbor-endpoint/flint-v1.1 | 6 | 0 | 0 | 6 | 0 | 1 | 5 / 0 | 0 | 0% | 83% |

Spend: replays $0.0196, judge $0.0431.
