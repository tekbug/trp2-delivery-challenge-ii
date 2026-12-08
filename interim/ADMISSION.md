# Sim Hours Admission Status

Recorded 2026-12-09 (EAT). World id on the platform is stored under the trainee handle (`software/<handle>-copperline-agents`); handle redacted here.

## World gates (verified on Sim Hours Project card)

| Gate | Status | Platform output |
| --- | --- | --- |
| World compiles | **Passed** | `the newest version compiles` |
| Target domain | **Passed** | `in software` |
| Observability | **Passed** | `observed through llm-usage, routing-audit, spend-tile` (v1.1.0 adds `decision-traces` as a `message_log` so decision traces are directly observed as well) |
| Enough components | **Passed** | `22 of 6 components` (23 in v1.1.0 with `decision-traces`) |

## Scenario admission results

> **Platform blocker (ongoing):** Sim Hours has been continuously returning **`HTTP 504` (Gateway Timeout)** on admission requests for all four scenarios and is still not working as of 2026-12-09 02:48 EAT (2026-12-08 23:48 UTC). Offline validation (`scripts/simhours.sh`: world v2 shape, slug lint, full JSON Schema params validation, scenario `check.py`, and global ID uniqueness across 178 IDs) passes with **0 errors and 0 warnings** for all four scenarios.

| # | Scenario | Version | Offline check (`scripts/simhours.sh`) | Sim Hours Admission | Date passed | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `settlement-on-the-small-model` | 1.1.0 | Pass (0 errors, 0 warnings) | **Blocked (`HTTP 504`)** | pending | Continuous platform `HTTP 504` on admission; v1.1.0 trims queue/topic rates (~6× lighter) and uses unique IDs to reduce simulation time |
| 2 | `warm-switch-on-stale-prices` | 1.1.0 | Pass (0 errors, 0 warnings) | **Blocked (`HTTP 504`)** | pending | Continuous platform `HTTP 504` on admission |
| 3 | `compaction-calls-missing-from-spend` | 1.1.0 | Pass (0 errors, 0 warnings) | **Blocked (`HTTP 504`)** | pending | Continuous platform `HTTP 504` on admission |
| 4 | `cached-tokens-priced-as-zero` | 1.1.0 | Pass (0 errors, 0 warnings) | **Blocked (`HTTP 504`)** | pending | Continuous platform `HTTP 504` on admission |

## Mitigations already applied locally (v1.1.0)

1. Reduced world producer/topic volume (`llm-calls` 19 → 5/min, `usage-events` 20 → 4/min, `llm-usage` 20 → 4/min) and shortened scenario timelines from 460 min (`27,600,000 ms`) to 330 min (`19,800,000 ms`) to cut per-episode simulation work ~6×.
2. Made all 178 scenario-scoped references (beats, personas, facts, evidence, actions, milestones, checks, findings, faults, seeds) globally unique across all four scenarios.
3. Added `decision-traces` (`builtin/message_log@1`) so decision traces register directly under the platform's observability gate.
4. Will re-attempt Admission one scenario at a time once Sim Hours stops returning `HTTP 504`, and update the table above with the exact pass dates and debrief/play records (`interim/PLAYS.md`).
