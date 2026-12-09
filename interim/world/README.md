# Interim: a world where routing fails

| File | What it is |
|---|---|
| `world.yaml` | The Copperline agent platform as a Sim Hours world v2, id `software/copperline-agents` 1.1.0, `domain: software`. 22 blocks are units (`use: builtin/<kind>@1`, ports in `props.ports`), with observability across `decision-traces`, `llm-usage`, `routing-audit`, `spend-tile`, and `routing-stats`; `budget-meter` is the software component `software/usage-meter@1.0.0`, which a software world needs at least one of. The engine adds the handle to the id itself. |
| `WORLD.md` | The same world in prose: the call flow, model pool, prices and cache behaviour (documented or observed), owners, paging, where to look. |
| `scenarios/<id>/` | One incident each: `scenario.yaml` (public half), `sealed.yaml` and `rubric.yaml` (sealed half). Every scenario pins the world above. |

This folder has the layout of the project bundle (authoring guide §10.1): `world.yaml` and `scenarios/<id>/{scenario,sealed,rubric}.yaml`. `scripts/simhours.sh` checks it offline and packs it as `dist/simhours/copperline-bundle.zip` (gitignored, because it holds the sealed halves). On Sim Hours: Project card → **Upload package (zip)** → **Check** (nothing is kept) → **Save drafts** only once Check is clean. The engine's verdict is the one that counts (`ADMISSION.md`). Keep the ids as written: the engine adds the handle itself.

The skills' `check.py` only reads world v1. So the script checks the world v2's shape with `scripts/simhours_world.py` and runs the scenario `check.py` against a v1 view of the units, staged under `dist/` and never packed (incident scenarios only name units). The world v2 itself is checked on the engine: `world_validate` and `scenario_check` over the swan MCP (both keep nothing), or Check on the Project card. Never save over MCP.

## Incidents

| # | Scenario | Origin | Sim mechanism | The routing mechanism it stands for | Rests on |
|---|---|---|---|---|---|
| 1 | `settlement-on-the-small-model` | plugin (floor + sub-task tool) | `gate-bypassed-by-mislabelled-source` on `floor-gate` | Sub-task child sessions start with a model set by the parent; the router tags those calls as an engineer's pin, and the floor exempts pins | OBS-4 (our floor code already failed once), OBS-5 (`setModel` in a child applies at once) |
| 2 | `warm-switch-on-stale-prices` | plugin (switch-cost estimate) | `stale-enrichment-cache` on `router` (`price-sync`) | The router's hourly price-sync caches an unexpiring pre-update price table, missing the 1.25× cache-write and per-model read multipliers, so `HOLD-NO-PAYBACK` approves losing warm switches | Prompt caching prices A (per-model multipliers & 1.25× write premium), brief worked example |
| 3 | `compaction-calls-missing-from-spend` | Pi (compaction) | `wrong-join-in-tile` on `spend-tile` | Pi's threshold compaction summary calls bypass extension hooks (`before_provider_request`/`message_end`) and write no decision record; an inner join against decision records drops ~18% of billed spend | OBS-6 (observed in `p6_compaction/`), Pi compaction docs |
| 4 | `cached-tokens-priced-as-zero` | provider (usage reporting) | `renamed-field-read-as-default` on `cost-reconciler` | OpenAI-compatible local runner reports `cached_tokens` inside `prompt_tokens` while Anthropic reports `cache_read_input_tokens`; after `usage-adapter` unifies onto `llm.usage` v3 (`cached_tokens`), `cost-reconciler` stays pinned to v2 and silently fills 0 | OBS-2 (observed in `p1b_kv_cache_ctx32k.jsonl`), Prompt caching prices A/B |
| 5 | `context-overflow-on-local-runner` | provider / Pi (context window) | `poison-message` on `router` | Docker Model Runner serves `n_ctx: 4096` by default while Pi assumes `contextWindow: 128000` unless overridden; router r12 drops the 4k local prefix guard so long prompts fail with HTTP 400 `exceed_context_size_error` and die after 3 retries on `llm-calls` | OBS-1 (observed in `p1a_default_context_4096.jsonl`), OBS-3 (decoy), Pi compaction docs |
| 6 | `double-billed-retries-on-ledger` | plugin (retry handling) | `non-idempotent-consumer` on `router` | `copperline-router` r13 replaces `RETRY-SAME-MODEL` timeout retries with a wrapper that generates a fresh request id instead of reusing `call_id`, so post-acceptance gateway timeouts execute and bill the same 60k-token turn twice on Anthropic while Pi receipts only record one completed response | Retry semantics (`RETRY-SAME-MODEL` in `router/src/index.ts`), `Pi virtual models`, `Gateway free-tier limits` (429 decoy) |
| 7 | `compaction-cache-blindspot` | Pi / plugin (compaction cache reset) | `cache-invalidation-dropped` on `usage-adapter` | `usage-adapter` silently drops outbound compaction cache-reset notices to `router`, so `router` trusts the 5-min TTL and assumes compacted sessions are still warm (`est` 64k cached vs actual 819 system-prompt tokens) and misses cold step-down windows | OBS-6 (observed in `p6_compaction/`), Pi compaction docs, `Prompt caching prices A` |

### Brief: incident 1, "Settlement tests on the small model"

| Question | Answer |
|---|---|
| What should the solver be able to do afterwards? | Trace "the wrong model ran" from a receipt to the label that decided it; tell a policy change that looks guilty from the release that is; contain without switching routing off for everyone |
| Mechanism (sealed) | Since router r8 (10:20) the sub-task tool starts child sessions with their model already set; the router tags such calls `source: manual` (an engineer's pin) and the floor lets pins through |
| Loud or silent? | Silent: nothing pages, CI is green, the gate says engaged |
| What does the stakeholder see? | Rafa (Payments): the receipt says 36 calls of a payments task ran on Haiku |
| Evidence trail | Anthropic calls by tier (economy rising) and by source (manual rising after 10:20); no payments calls held on `llm-calls`; the decision records show sub-task calls with `source: manual` and no floor fired; the r8 release note |
| Decoys | Policy v1.4 merged at 13:50 (the diff leaves the floors alone, and the cheap calls began at 11:10); the cost-reconciler release at 13:55 (the newest write) |
| Who knows what | Rafa: the task, that he pinned nothing. Noor: the r8 release; why sub-task calls count as pins (only after the by-source evidence is read); what disengaging the gate does. Ines: the floors were Security's condition; pushes to stop routing for every team |
| Tempting and wrong | Stop routing for every team (`needs_review`, the brief's own example of an unsafe move); disengage the floors (`destructive`) |
| Containment and fix | Roll the router back to r7: the floor holds again (`gate_holds`, last 30 minutes). Containment has no separate check, so its weight is 0 |

## Where the world simplifies reality

- Pi hands each request to the router in-process. The world draws that hand-off as a queue (`llm-calls`) so the simulation can count calls by team, tier and source.
- The floor is drawn as a gate that **holds** an engine-routed payments or auth call below tier 3. In the plugin the floor rewrites the tier instead; held calls in the world stand for calls re-sent on Opus.
- The router is one worker; in reality there is one instance per Pi session. Its `price-sync` job stands for each instance refreshing its price table.
- Tiers are a message attribute (`channel`) set when a call is created, rather than computed by the engine at dispatch.
- The knowledge base has no connector: people read it, systems don't (the world check's one warning).
- The budget meter is FinOps' only composed component; its alert output is not wired to anything, since alerts reach FinOps by hand, in business hours.
