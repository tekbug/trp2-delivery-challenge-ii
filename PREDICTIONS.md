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
| 5 | `context-overflow-on-local-runner` | **0.55** | At least one tuning or held-out run routed to the local Docker Model Runner tier fails with HTTP 400 context-size overflow (`exceed_context_size_error`) because the prompt exceeds the runner's active `n_ctx` before Pi compacts or the router routes away. |
| 6 | `double-billed-retries-on-ledger` | **0.15** | At least one tuning or held-out task double-counts a retried or resumed LLM call in our JSONL traces or `RESULTS.md` cost/call totals compared against the provider's unique completed calls. |
| 7 | `compaction-cache-blindspot` | **0.25** | At least one tuning or held-out decision right after a compaction (or early cache eviction inside the TTL) predicts `cache: "warm"` (`est.tokens.cached > 0.5 * prefixTokens`) while actual `cacheRead` collapses below `0.2 * prefixTokens`. |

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

### 5. `context-overflow-on-local-runner` — \(p = 0.55\)

**Why it is moderately likely:**
- We **already hit this live in `OBS-1`** (`interim/observations/p1a_default_context_4096.jsonl`): Docker Model Runner defaulted to `n_ctx: 4096` and rejected an 8,385-token request with HTTP 400 while Pi defaults to `128000`.
- In `router/src/policy.ts` today, there is **no `max_prefix_tokens` ceiling on tier-0 local routing**. Even after configuring Docker Model Runner to `32768` for `flint-v1.1` (not yet pulled/configured as of v0.1.0), a long SWE-rebench session exceeding 32k tokens that routes to tier 0 (or hits a fresh unconfigured model) can still trigger a 400 context overflow before Pi compacts.

**Why it is not near 1.0:**
- `docker/pi-dev/agent/models.json` already sets `contextWindow: 32768` for our local models so Pi's threshold compaction (`32768 - 16384 = 16384`) triggers early whenever `models.json` and `docker model configure --context-size=32768` stay aligned.

### 6. `double-billed-retries-on-ledger` — \(p = 0.15\)

**Why it is unlikely:**
- In `router/src/index.ts`, `route()` handles `request.reason === "retry"` via `RETRY-SAME-MODEL` without writing a trace record until `message_end` fires on the completed assistant message, so failed transient retries do not emit duplicate completed usage records.
- Our evaluation aggregator (`make_results.py`, planned for F10) will read per-task directories in `runs/<config>/<task>/` and deduplicate by session/call index.

**Why it is not 0.0:**
- `router/src/index.ts`'s `message_end` handler does not currently filter `m.stopReason === "error"` before appending to `trace` and incrementing `s.totals`, and our resumable runner (`scripts/run.sh`) could append duplicate JSONL entries if an interrupted task is retried into the same trace directory.

### 7. `compaction-cache-blindspot` — \(p = 0.25\)

**Why it is unlikely:**
- `router/src/index.ts` already wires Pi's `session_compact` event to `s.compactedSinceLastCall = true`, and `isWarm()` in `router/src/cost.ts` explicitly returns `false` whenever `s.compactedSinceLastCall` is set — verified by our unit test in `router/test/core.test.ts` (even when `sinceLastCallS = 12`, well inside Anthropic's 300 s TTL).

**Why it is not 0.0:**
- A cache blindspot can still occur if an upstream provider evicts a prefix early (inside the advertised 5-minute TTL), if a session resumes from a compacted branch without re-firing `session_compact`, or if a future compaction path runs without emitting `session_compact` to our extension.
