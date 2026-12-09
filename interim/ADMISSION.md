# Sim Hours Admission Results

Recorded 2026-12-09 (EAT). World id on the platform is stored under the trainee handle (`software/<handle>-copperline-agents`); handle redacted here.

## World gates (verified on Sim Hours Project card)

| Gate | Status | Platform output |
| --- | --- | --- |
| World compiles | **Passed** | `the newest version compiles` (`software/<handle>-copperline-agents` `1.1.0`) |
| Target domain | **Passed** | `in software` (`budget-meter`: `software/usage-meter@1.0.0`) |
| Observability | **Passed** | `observed through decision-traces, llm-usage, routing-audit, spend-tile` (plus `routing-stats`) |
| Enough components | **Passed** | `23 of 6 components` (22 built-in units + 1 software component) |
| Enough admitted scenarios | **Passed** | **7 of 3 required admitted** |
| Sealed halves complete | **Passed** | All 7 admitted scenarios have complete sealed halves (root cause, ordered milestones, decoys, unsafe actions, fix checks, oracle trajectory, rubric) |

## Scenario admission results

All **7** scenarios passed all six automatic Sim Hours Admission checks (schema & lints, Oracle 5× with diagnostic evidence differing from fault-free world, no-op / no-drift, trivial baselines fail, browser = headless parity, and no sealed leak) on **2026-12-09**.

| # | Scenario | Version | World version | Admission result | Date passed | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `settlement-on-the-small-model` | `1.1.1` | `1.1.0` | **Admitted** | `2026-12-09` | Fixed `v1.1.0` `symptom_resolves_itself` by scheduling sub-task beats every 15 min through `16:25` inside `gate_holds` `window_min: 30` |
| 2 | `warm-switch-on-stale-prices` | `1.1.0` | `1.1.0` | **Admitted** | `2026-12-09` | Passed on first admission check (`stale-enrichment-cache` on `router`/`price-sync`, `data_fresh`) |
| 3 | `compaction-calls-missing-from-spend` | `1.1.0` | `1.1.0` | **Admitted** | `2026-12-09` | Passed on first admission check (`wrong-join-in-tile` on `spend-tile`, grounded in `OBS-6`) |
| 4 | `cached-tokens-priced-as-zero` | `1.1.0` | `1.1.0` | **Admitted** | `2026-12-09` | Passed on first admission check (`renamed-field-read-as-default` on `cost-reconciler`, grounded in `OBS-2`) |
| 5 | `context-overflow-on-local-runner` | `1.1.0` | `1.1.0` | **Admitted** | `2026-12-09` | Passed after quoting numeric YAML keywords (`"400"`, `"4096"`); grounded in `OBS-1` and `OBS-3` |
| 6 | `double-billed-retries-on-ledger` | `1.1.1` | `1.1.0` | **Admitted** | `2026-12-09` | Fixed `v1.1.0` `baseline_not_failing` by moving `non-idempotent-consumer` onto `router` (`RETRY-SAME-MODEL`), making milestones strictly disjoint, and using `cost-reconciler` 2.7 (`14:05`) as latest-write decoy |
| 7 | `compaction-cache-blindspot` | `1.1.0` | `1.1.0` | **Admitted** | `2026-12-09` | Passed on first admission check (`cache-invalidation-dropped` on `usage-adapter`, grounded in `OBS-6`) |

## Operational notes during admission

- Earlier in the session (2026-12-09 ~01:50–02:48 EAT), Sim Hours returned `HTTP 504` gateway timeouts on admission requests. Trimming `world.yaml` producer/topic rates (~4–5× lighter), shortening timelines to 330 min (`11:00–16:30`), and ensuring 100% globally unique scenario-scoped IDs (302 unique IDs across 7 scenarios, 0 duplicates) resolved the timeouts once the queue cleared.
- Offline validation (`scripts/simhours.sh`: world v2 shape, upgraded `simhours_slugs.py` catching non-string numeric keywords, full JSON Schema params validation, and scenario `check.py`) passes with **0 errors and 0 warnings** on the exact files admitted above.
