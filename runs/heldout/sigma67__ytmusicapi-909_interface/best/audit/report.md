# Switch audit: heldout-sigma67__ytmusicapi-909_interface

Counterfactual: anthropic/claude-opus-5-5 at reasoning medium. Judge: openrouter/google/gemini-4-neon. Regret = the strongest model's step was judged better, as a share of audited calls.

| Group | Calls | Same | Same target | Different | Judged equal | Cheap better | Strongest better (minor / major) | Unjudged | Regret, major | Regret, any |
|---|---|---|---|---|---|---|---|---|---|---|
| all | 4 | 0 | 0 | 4 | 2 | 0 | 2 / 0 | 0 | 0% | 50% |
| phase: exploring | 3 | 0 | 0 | 3 | 2 | 0 | 1 / 0 | 0 | 0% | 33% |
| model: openrouter/recursive/flint-v1.1:free | 1 | 0 | 0 | 1 | 0 | 0 | 1 / 0 | 0 | 0% | 100% |
| phase: unknown | 1 | 0 | 0 | 1 | 0 | 0 | 1 / 0 | 0 | 0% | 100% |
| model: anthropic/claude-haiku-5-5 | 3 | 0 | 0 | 3 | 2 | 0 | 1 / 0 | 0 | 0% | 33% |

Spend: replays $0.0562, judge $0.0495.
