# Switch audit: heldout-nesquena__hermes-webui-330_interface

Counterfactual: anthropic/claude-opus-5-5 at reasoning medium. Judge: openrouter/google/gemini-4-neon. Regret = the strongest model's step was judged better, as a share of audited calls.

| Group | Calls | Same | Same target | Different | Judged equal | Cheap better | Strongest better (minor / major) | Unjudged | Regret, major | Regret, any |
|---|---|---|---|---|---|---|---|---|---|---|
| all | 5 | 0 | 0 | 5 | 2 | 1 | 2 / 0 | 0 | 0% | 40% |
| phase: exploring | 5 | 0 | 0 | 5 | 2 | 1 | 2 / 0 | 0 | 0% | 40% |
| model: openrouter/recursive/flint-v1.1:free | 5 | 0 | 0 | 5 | 2 | 1 | 2 / 0 | 0 | 0% | 40% |

Spend: replays $0.1727, judge $0.0601.
