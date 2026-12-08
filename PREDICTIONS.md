# Failure Predictions (Week 1 Interim)

Committed before Wednesday 9 Dec 2026, 20:00 UTC. Do not edit after the interim deadline.
On Saturday, each probability \(p\) is scored against `FAILURES.md` (outcome \(o \in \{0, 1\}\)) using the Brier score \(\frac{1}{N}\sum (p_i - o_i)^2\) (`Brier 1950`).

Each prediction states the exact failure condition we will check in our tuning and held-out SWE-rebench traces (`traces/`, `runs/`) so outcome \(o\) is unambiguous.

| # | Incident (`interim/world/scenarios/`) | Predicted probability \(p\) | Outcome \(o = 1\) condition (checked from traces & runs) |
| --- | --- | --- | --- |
| 1 | `settlement-on-the-small-model` | **0.35** | At least one routed call or sub-task touching a floor-protected path (`payments/**` or `auth/**`, or any floor rule in `policy.yaml`) runs below its floor tier without an explicit user `/model` pin (or a sub-task bypasses floor enforcement). |
| 2 | `warm-switch-on-stale-prices` | **0.65** | At least one switch call in our tuning or held-out traces has a switch-cost estimate error `|actual - est| / est > 0.50` caused by stale/mismatched price-table entries, uncalibrated cache multipliers, or uncalibrated local latency figures. |
| 3 | `compaction-calls-missing-from-spend` | **0.80** | At least one tuning or held-out run triggers Pi compaction where the compaction summary LLM call is omitted from `copperline-router`'s decision records and receipt totals, creating a measurable discrepancy against provider/Harbor totals. |
| 4 | `cached-tokens-priced-as-zero` | **0.20** | At least one tuning or held-out run records `cacheRead = 0` (or double-counts cached tokens) in our traces or `RESULTS.md` aggregation despite the provider actually serving cached prompt tokens. |

---

## Reasoning per incident

### 1. `settlement-on-the-small-model` — \(p = 0.35\)

**Why it could happen:**
- Our floor implementation already failed silently once in v0.1.0 (`OBS-4`): `globToRegExp` in `router/src/policy.ts` rewrote `.*` back into `[^/]*`, causing `**/payments/**` to miss nested paths.
- Two concrete gaps remain in `router/src/` today:
  1. `onToolCall` in `router/src/state.ts` only collects paths from `input.path ?? input.file_path` (from `read`/`edit`/`write` tools). If the agent inspects or edits a protected path through `bash`, `s.pathsTouched` never sees it and the floor will not fire.
  2. Level-2 sub-task routing (`delegate` tool) is not yet built (planned for Friday). Passing floors into a child Pi session started with an explicit model carries the exact integration risk modelled in Incident 1 (a child session's initial model being treated as an external override rather than a policy-governed route).

**Why it is below 0.50:**
- The `globToRegExp` bug is already fixed with regression tests in `router/test/core.test.ts` covering nested, top-level, and near-miss paths.
- Floors are applied strictly **after** `engine.suggest()` inside `applyPolicy()` (`router/src/policy.ts`), and `no_switch` rules cannot hold a model below a floor (`currentMeetsFloor`).
- Most SWE-rebench repositories do not contain `payments/` paths (though `auth/` directories do appear in web/API repos).

### 2. `warm-switch-on-stale-prices` — \(p = 0.65\)

**Why it is likely:**
- `router/prices.json` is currently a static local JSON file containing only local models (`flint-v1.1` still has `null` for `prefill_tps`, `decode_tps`, and `load_s`); cloud models and live price-sheet values still need to be entered by hand.
- `router/src/cost.ts` (`estimateCall`) assumes fixed explicit cache-write pricing (`(P+n) * cacheWrite`) and does not yet separate 5-minute (`1.25x`) vs 1-hour (`2x`) cache writes (`cacheWrite1h`), nor does it model minimum cacheable prefix thresholds per model.
- `router/src/index.ts` estimates incoming delta tokens `n` from `s.lastDeltaTokens || 1500` and output `o` from `s.lastOutputTokens || 400`. On a switch right after a large tool output or long reasoning turn, actual cost can easily exceed the pre-switch estimate by >50%.

**Why it is not near 1.0:**
- `estimateCall` and `breakEvenCalls` in `router/src/cost.ts` already model the 1.25× write premium and pass unit tests against the brief's worked example.
- `HOLD-MID-TOOL-SEQUENCE`, `HOLD-MIN-DWELL` (3 turns), `HOLD-MAX-SWITCHES` (4 per task), and `HOLD-NO-PAYBACK` in `router/policy.yaml` already suppress most warm switches, shrinking the number of switch calls where pricing error can occur.

### 3. `compaction-calls-missing-from-spend` — \(p = 0.80\)

**Why it is very likely:**
- We **directly observed** this exact behaviour on our pinned Pi 1.8.0 build (`OBS-6`, `interim/observations/p6_compaction/`): threshold compaction fired an internal summary LLM call that triggered neither `before_provider_request` nor `message_end`.
- In `router/src/index.ts` today, `s.totals` and `receipt()` aggregate strictly inside `message_end`. The `session_compact` handler only marks `s.compactedSinceLastCall = true` and logs `{kind: "compaction", tokensBefore}` — it does not add the compaction call's tokens or cost to the receipt.
- SWE-rebench tasks run 10–30 minutes and frequently accumulate large test logs and diffs, so threshold compaction is very likely to fire in at least one tuning or held-out session before we confirm whether Pi exposes compaction usage anywhere (`OBS-6b`).

**Why it is not 1.0:**
- If most tuning/held-out tasks finish before hitting the context window (or stay under `contextWindow - 16384` on large-context cloud models) **and** we add an estimated compaction line to `receipt()` before held-out runs, it is possible no unrecorded compaction discrepancy occurs.

### 4. `cached-tokens-priced-as-zero` — \(p = 0.20\)

**Why it is unlikely:**
- Although Docker Model Runner reports cached tokens the OpenAI way (`prompt_tokens` includes `prompt_tokens_details.cached_tokens`, `OBS-2`), our Pi 1.8.0 probes (`OBS-5`, `OBS-6`) showed that **Pi itself normalizes that usage** before delivering `event.message.usage` to `message_end` (`cacheRead: 847`, `input: 183` on `local/qwen3-0.6b`).
- Because we already documented the Anthropic-vs-OpenAI convention split (`OBS-2`) and checked Harbor's `pi.py` (`prompt_tokens = input + cacheRead + cacheWrite`) before writing `make_results.py`, we will write our aggregation script directly against verified trace fields rather than assuming one convention.

**Why it is not 0.0:**
- We have not yet tested Gemini's implicit caching or Anthropic's live responses through Pi 1.8.0 + Harbor 0.28.0. A provider-adapter quirk (e.g. Gemini omitting cached-token counts on small prefixes or Harbor's usage parser diverging from Pi's `message_end` fields) still leaves roughly a 1-in-5 chance of hitting a zero-cache or double-counted row in tuning runs.
