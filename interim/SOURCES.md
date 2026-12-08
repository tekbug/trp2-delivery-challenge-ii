# Mechanism Sources

For every mechanism in the Copperline world ([interim/world/world.yaml](world/world.yaml), [interim/world/WORLD.md](world/WORLD.md)) and its four incidents, this file records whether the underlying behaviour comes from documentation or from our own runs, cited by alias.

## Incidents

| # | Incident | Origin | Sim mechanism | Real-world mechanism | Basis | Aliases |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `settlement-on-the-small-model` | Plugin (floor + sub-task handoff) | `gate-bypassed-by-mislabelled-source` on `floor-gate` | Sub-task child sessions start with a model set explicitly by the parent; a router that treats explicitly set models as engineer pins bypasses path floors, and `setModel` takes effect on the very next LLM call. Path-floor matching also failed silently once in our own v0.1.0 unit tests. | **Observed** (own runs & unit tests) + documented | `OBS-4`, `OBS-5`, `Pi extensions`, `Jev injection report 2026` |
| 2 | `warm-switch-on-stale-prices` | Plugin (switch-cost estimator) | `stale-enrichment-cache` on `router` (`price-sync`) | Switching off a warm prompt cache forfeits cached reads (0.05× on Opus/Sonnet 5.5; 0.10× on Haiku 5.5) and pays a 1.25× cache-write premium on the new model. If the router's price table stops refreshing per-model multipliers, `HOLD-NO-PAYBACK` approves warm switches that cost several times more than staying. | Documented + brief worked example | `Prompt caching prices A`, `Pi virtual models`, `Auto routers` |
| 3 | `compaction-calls-missing-from-spend` | Pi harness (compaction) | `wrong-join-in-tile` on `spend-tile` | Threshold compaction rebuilds the context via an internal summary LLM call that emits neither `before_provider_request` nor `message_end` to extensions (so no router decision record is written) and cools the prompt cache back down to the system prompt. An inner join between gateway usage and decision records silently drops compaction spend. | **Observed** (own Pi 1.8.0 run) + documented | `OBS-6`, `Pi compaction` |
| 4 | `cached-tokens-priced-as-zero` | Provider (usage reporting) | `renamed-field-read-as-default` on `cost-reconciler` | Providers report cached prompt tokens differently: Anthropic's `input_tokens` excludes `cache_read_input_tokens`, whereas OpenAI-compatible endpoints (including Docker Model Runner's llama.cpp) include `prompt_tokens_details.cached_tokens` inside `prompt_tokens`. When a usage normaliser standardises the field name (`cached_tokens`), a consumer pinned to the older schema fills `0` and prices cached calls as uncached input. | **Observed** (own Docker Model Runner probe) + documented | `OBS-2`, `Prompt caching prices A`, `Prompt caching prices B`, `Harbor Pi adapter` |

## World behaviours (documented vs observed)

| Behaviour in `WORLD.md` / `world.yaml` | Basis | Alias |
| --- | --- | --- |
| Anthropic Opus/Sonnet 5.5 cache read 0.05×, Haiku 5.5 cache read 0.10×, 5-min TTL refreshed on hit, 1.25× write (1-hour TTL at 2×) | Documented | `Prompt caching prices A`, `OpenRouter models list` |
| OpenAI-style usage reporting (`prompt_tokens` includes `prompt_tokens_details.cached_tokens`) | Documented + **observed** | `Prompt caching prices B`, `OBS-2` |
| Local Docker Model Runner default 4,096-token context window (vs Pi's 128,000 default unless configured) | **Observed** | `OBS-1` |
| Local KV-prefix cache speedup (~8.6× faster warm wall time: 0.53 s warm vs 4.58 s cold on an 8,385-token prompt) | **Observed** | `OBS-2` |
| Two interleaved 8.4k-token sessions did not evict each other on Docker Model Runner (used to rule out shared-host thrashing as a decoy) | **Observed** | `OBS-3` |
| `pi.setModel()` mid-run applies at the very next LLM call (same turn, no new user prompt) and drops the prior model's thinking/reasoning blocks | **Observed** + documented | `OBS-5`, `Pi extensions`, `Pi virtual models` |
| Pi threshold compaction runs an internal LLM summary call invisible to `before_provider_request` / `message_end` and resets cache hits down to the system prompt | **Observed** + documented | `OBS-6`, `Pi compaction` |
| Floor glob bug (`**/payments/**` compiled to a single-level match in router v0.1.0 before fix) | **Observed** | `OBS-4` |

## Full references

- **Auto routers**: OpenRouter, *Auto and Auto Code routers* (cited in Week 1 brief; notes commercial routers prefer changing reasoning effort over switching models because a model switch rebuilds the prompt cache).
- **Brier 1950**: Glenn W. Brier, *Verification of forecasts expressed in terms of probability*, Monthly Weather Review 78(1):1–3, 1950. Scoring rule applied on Saturday to `PREDICTIONS.md` against `FAILURES.md`.
- **Harbor Pi adapter**: `laude-institute/harbor` v0.28.0, `src/harbor/agents/installed/pi.py` (inspected 8 Dec 2026; computes `prompt_tokens = input + cacheRead + cacheWrite`).
- **Jev injection report 2026**: Pulumi, *Route every Claude Code message to the right model with Jev*, Pulumi blog (cited in Week 1 brief; reports an injected sentence moved an LLM router's choice on 73.5% of tickets, motivating post-engine policy floors).
- **OBS-1**: Own probe run, 8 Dec 2026 — Docker Model Runner v0.1.39 default `n_ctx: 4096` HTTP 400 on an 8,385-token prompt. Record: `interim/observations/p1a_default_context_4096.jsonl`; script: `probes/p1_kv_cache.mjs`; summary: `interim/observations/README.md`.
- **OBS-2**: Own probe run, 8 Dec 2026 — Docker Model Runner KV-prefix cache speedup (4.58 s cold vs 0.53 s warm, 8,370/8,385 tokens cached) and OpenAI-style `prompt_tokens_details.cached_tokens` reporting. Record: `interim/observations/p1b_kv_cache_ctx32k.jsonl`; summary: `interim/observations/README.md`.
- **OBS-3**: Own probe run, 8 Dec 2026 — Interleaved sessions A/B/A/B (8.4k tokens each) retained warm KV prefixes without evicting each other. Record: `interim/observations/p1b_kv_cache_ctx32k.jsonl`; summary: `interim/observations/README.md`.
- **OBS-4**: Own unit-test observation, 8 Dec 2026 — Router v0.1.0 `globToRegExp` rewrote `.*` back into `[^/]*`, silently skipping `FLOOR-PAYMENTS` on `services/ledger/payments/refund.py`. Fixed and regression-tested in `router/src/policy.ts` and `router/test/core.test.ts`; summary: `interim/observations/README.md`.
- **OBS-5**: Own Pi 1.8.0 probe run, 8 Dec 2026 — `pi.setModel()` inside `tool_result` switched the very next LLM call (same run) and stripped 1,643 characters of prior reasoning from history; also uncovered external-switch receipt undercounting (fixed in `router/src/index.ts`). Records: `interim/observations/p5_setmodel_midrun/`; probe: `probes/run_pi_probes.sh`, `probes/probe-ext.ts`.
- **OBS-6**: Own Pi 1.8.0 probe run, 8 Dec 2026 — Threshold compaction (`reason: "threshold"`, `tokensBefore: 3788`, 2.8 s) fired an internal LLM call that emitted neither `before_provider_request` nor `message_end`, and cooled the next turn's cache down to the 819-token system prompt. Records: `interim/observations/p6_compaction/`.
- **OpenRouter models list**: OpenRouter `/api/v1/models` list prices inspected 8 Dec 2026 (Opus 5.5 $4/$20, cache read 0.05×; Sonnet 5.5 $2/$10, cache read 0.05×; Haiku 5.5 $0.10/$0.50, cache read 0.10×; write 1.25×), cross-checked against the Week 1 brief's 5 Dec 2026 worked example.
- **Pi compaction**: `@earendil-works/pi-coding-agent` v1.8.0 (`earendil-works/pi`, published 3 Dec 2026), `docs/compaction.md` (threshold `contextTokens > contextWindow - reserveTokens`, default 16,384; summary requests disable cache writes).
- **Pi extensions**: `@earendil-works/pi-coding-agent` v1.8.0, Extension API documentation (`pi.setModel`, `model_select`, `before_provider_request`, `session_compact`).
- **Pi virtual models**: `@earendil-works/pi-coding-agent` v1.8.0, `docs/virtual-models.md` (`pi.registerVirtualModel`, `route(request, ctx)`, cache and thinking-signature loss on model switches).
- **Prompt caching prices A**: Anthropic, *Prompt caching*, Claude developer documentation (explicit cache read/write multipliers, 5-minute TTL refreshed on hit, 1-hour TTL tier, `input_tokens` excluding `cache_read_input_tokens`).
- **Prompt caching prices B**: OpenAI, *Prompt caching*, API documentation (implicit prompt caching, `prompt_tokens` including `prompt_tokens_details.cached_tokens`).
