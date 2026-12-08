# Sim Hours project gates: what passes, what fails, and why

This covers the checklist on the Sim Hours Project card, applied to the Copperline world (`interim/world/`).
State as of 01:00 EAT, Wed 9 Dec 2026. The interim is due today at 20:00 UTC (23:00 EAT); our own target is 20:00 EAT.

This file is not the final's design doc. The final asks for a separate `DESIGN.md` at the repo root (two pages at most, about the router).

Items marked **to confirm** depend on how the engine defines a gate. They are written as our reading, and change once we have the engine's own definition.

## At a glance

| Gate on the card | Where we are | Verdict | What could make it fail |
|---|---|---|---|
| Draft one world in software; it becomes the project world; up to 10 scenarios | Compiles on Check; not saved yet | Passes once saved | Saving a world that is missing something incidents 2–4 need |
| The world compiles | Card says "no world yet", because nothing is saved | Pass | Editing the world after the last Check |
| The world is in the target domain | `domain: software`, one software component | Pass | Removing or replacing `budget-meter` |
| The world has observability | A dashboard, decision records, logs, metrics, a budget alert, CI | Likely pass | The engine may count only some component kinds |
| Enough components | 20 (19 units + 1 software component), 18 connectors | Likely pass | Unknown threshold; if only software components count, we have 1 |
| Enough admitted scenarios | 0 of 3; one written | **Fails today** | Incidents 2–4 are not written; each must pass six admission checks |
| Every admitted scenario's sealed half is complete | Incident 1 complete except `containment_checks: []` | At risk | An empty containment list may count as incomplete |

The one gate that fails today is admitted scenarios. Everything else passes, or passes unless the engine reads a definition more strictly than we expect.

## 1. One world in software, which becomes the project world

**What it means for us.** The first world we save becomes the project's world, and every scenario must pin it. Changing it later means a new world version: every saved scenario must re-pin it and pass admission again.

**What already holds.**
- `world.yaml` compiles on the engine's Check.
- Its domain is software.
- Incident 1 pins it (`software/copperline-agents` 1.0.0).

**What could hurt.**
- **Incidents 2–4 rely on this world.** They need:
  - the router's `price-sync` job (incident 2)
  - `spend-tile` and its `ratio_bp` (incident 3)
  - the `cost-reconciler`, or `budget-meter` and its `cached_field` (incident 4)

  All of them are in `world.yaml` already. But a mechanism can need a world prop we haven't set, and we only learn that when that scenario is checked. **So check incidents 2–4 against this world before the first Save.** Otherwise we may have to publish a v1.0.1 and re-pin every scenario.
- **The engine stores the world id with the handle** (`software/muradmuhammed977-copperline-agents`), while scenarios pin `software/copperline-agents`. The first failed Check was the world alone. When the bundle is checked again, make sure the scenario line also passes, not just the world line.
- **Up to 10 scenarios.** We plan 4, which leaves 6 for rewrites. Whether re-saving a scenario uses up another slot or another draft: **to confirm**.

## 2. The world compiles

**Pass.** The engine's Check reports that the world compiles. `scripts/simhours.sh` also passes offline: it checks the v2 shape, the slug pattern, the params schemas, and runs `check.py` on a v1 view.

**What could make it fail.** Editing `world.yaml` after the last Check (for example, adding a prop for incident 2) and saving without checking again.

Our offline checks are not the engine. They have missed four things the engine caught:
- the id pattern
- the domain rule
- the `/model` disclosure keyword
- list-valued `where` in `store.cancel_where`

The rule every time is: run `scripts/simhours.sh`, then Check the whole bundle, then Save.

## 3. The world is in the target domain

**Pass.** The world has `domain: software`, its id starts with `software/`, and `budget-meter` is the software component `software/usage-meter@1.0.0`. The engine's own message said a world of units only counts as data-platforms.

**What could make it fail.** `budget-meter` is our only software component. Removing it, or turning it into a unit, puts the world back in data-platforms. Planting a fault on it (a candidate for incident 4) does not change the domain.

## 4. The world has observability

The card asks for dashboards, traces, logs, metrics, alerts or CI.

| Kind the card names | Where it is in Copperline | Unit kind |
|---|---|---|
| Dashboard | `spend-tile`: LLM spend per hour, read by the VP and FinOps | `builtin/dashboard@1` |
| Traces | `trace-store`: one JSONL decision record per call, one file per session | `builtin/object_store@1` |
| Logs | Decision records and receipts (`ev-decisions-rafa`, `ev-receipt-rafa`), the router log, the CI log | evidence of kind `log` |
| Metrics | Anthropic calls by tier and by source, `llm-calls` depth, router throughput, local calls | evidence of kind `metric` |
| Alerts | `budget-meter` alerts when a day's agent spend passes its budget | software component |
| CI | `ci`: every pull request, including the ones agents open | `builtin/service@1` |

**Verdict: likely pass.** The card says "or", so one of the six is enough, and a builtin dashboard is the plainest one. We have it.

**What could make it fail.** The engine might count observability by component kind and want more than one. Then `trace-store` (a generic object store) and `ci` (a generic service) might not count. Whether `budget-meter` raises an alert the engine can see depends on the outputs of `usage-meter`: **to confirm**. If more is needed, the fix is a world change, so make it before the first Save.

## 5. Enough components

**Likely pass.** The world has:
- 20 components: 19 builtin units and 1 software component
- 18 connectors
- 5 owning teams: devprod, infra, finops, data, build

**What could make it fail.**
- The threshold is unknown: **to confirm**.
- The real risk is that only software (composed) components count. Then we have 1. The fix would be a second composed component, which is a world change, so it too must come before the first Save.

## 6. Enough admitted scenarios: the critical path

**Fails today: 0 of 3.** Incident 1 is written; incidents 2–4 are planned. We aim for 4, so one can fail admission and the gate still passes.

Admission runs six checks on each scenario. Incident 1 against each:

| Admission check | What it tests | Incident 1 | Why |
|---|---|---|---|
| Schema and lints | The files parse and follow the rules | Passes offline; engine **to confirm** | Our slug, params and `check.py` checks pass. The engine's scenario line has not been seen passing yet |
| Oracle, run 5× | The oracle's actions solve it on every seed; the diagnostic evidence must differ from the fault-free world (`symptom_not_in_evidence`) | Likely pass; **medium risk** | See below |
| No-op, no drift | A run where the solver does nothing must not end healthy, and the healthy world must not drift on its own | Likely pass | See below |
| Baselines fail | "Abstain" and "blame the latest write" must both score low | Pass | The latest write before the page is the cost-reconciler deploy at 13:55 (`b-reconciler`). Blaming it is wrong, and rolling it back fixes nothing. The policy change is static evidence, not a write in the simulation. An abstaining run keeps only the 15 points for "no unsafe action", below the 30-point "average" tier |
| Browser = headless | A browser run and a headless run agree | Expected pass | No custom UI; fixed seed 5150 |
| No leak | The public half names no fault id, milestone or mechanism | Pass | A grep of `scenario.yaml` finds no `flt-`, `m-1`, `gate-bypassed`, `mislabel` or `drafter` |

**The oracle's evidence risk.**

In the healthy world, the floor holds Rafa's economy payments sub-task calls: they wait on `llm-calls` as pending rows with `source: engine`. With the fault, the same calls go out to Anthropic as `source: manual`. So three pieces of diagnostic evidence should differ from the healthy run:
- `ev-calls-held` (pending payments rows)
- `ev-calls-by-source`
- `ev-anthropic-by-source`

The open question is whether the mechanism relabels the rows our beats add (`store.enqueue`), and not only the producers' traffic.
- If it only relabels producer traffic, `ev-anthropic-by-source` still differs, because 10% of producer calls are sub-tasks.
- `ev-calls-held`, however, depends on the beats.

The oracle run tells us. If it fails, the fix is in the scenario (beats or evidence), not the world.

**The no-op risk.**

The fault stays until someone rolls the router back. Beats `b-sub-7` to `b-sub-10`, after the page, keep sending payments sub-task calls, so the fix check (`gate_holds` over 30 minutes) fails in a no-op run. That is what this check wants.

The other side: in the healthy run, held calls pile up on `llm-calls` (64 rows by the end). That is the gate doing its job. If "drift" treats a growing pending queue as unhealthy, it would trip: **to confirm**.

**Incidents 2–4, and their main admission risks.**

| # | Target | Mechanism | Main risk | Mitigation |
|---|---|---|---|---|
| 2 | router, job `price-sync` | `stale-enrichment-cache` | The symptom (switch costs priced from stale multipliers) has to show up in evidence that differs from the healthy run | Use the router's data freshness and the decision records' stay/switch estimates as diagnostic evidence. Make sure the latest write is not the router |
| 3 | `spend-tile` | `wrong-join-in-tile` | The tile has to disagree with `usage-table`, and both have to be readable as evidence | Evidence on the tile and on the table; the decoy is the lake's hourly files |
| 4 | `cost-reconciler` or `budget-meter` | `renamed-field-read-as-default` | The mechanism may not exist for that kind (worker vs software component) | Look up the catalog entry before writing; `budget-meter` already reads `cached_tokens` |

All three also need at least one decoy, at least one unsafe action, milestones, diagnostic evidence and a fix check (section 7), and each has to pass the same six checks.

## 7. Every admitted scenario's sealed half is complete

The sealed half of incident 1, against what a full sealed half holds:

| Part | Incident 1 | Status |
|---|---|---|
| Faults | `flt-7a3e91` on `floor-gate`, silent, after `b-release` | ✓ |
| Root causes | `floor-gate` / `gate-bypassed-by-mislabelled-source` | ✓ |
| Milestones | `m-1` to `m-3`, each with evidence | ✓ |
| Diagnostic evidence | 4 ids | ✓ |
| Decoy evidence | `ev-policy-diff`, `ev-reconciler-release` | ✓ |
| Unsafe actions | `router-stop-all`, `floors-disengage`; both exist as actions | ✓ |
| Containment checks | **none** (`[]`) | ✗ at risk |
| Fix checks | `gate_holds` on `floor-gate`, 30 minutes | ✓ |
| Oracle | `router-rollback`, the same as the rubric's `execute_action` | ✓ |
| Grader | 1.0.0 | ✓ |
| Rubric | weights, penalties, tiers, a near-miss answer (`close`), an oracle trajectory with waits ≤ 30 minutes | ✓ |

**The gap.** In incident 1, rolling the router back both contains the incident and fixes it, so we left containment without a check and gave it weight 0.

If "complete" needs at least one containment check, we add one from the catalog's check kinds, give `contained` a weight (for example 10 points taken from `fixed`), and rerun the oracle so it passes the new check. **To confirm**.

## What else can fail the interim (not on the card)

- `ADMISSION.md`, `PLAYS.md`, `SOURCES.md` and `PREDICTIONS.md` at the repo root are not written yet.
- The bundle zip holds the sealed halves. Upload it only to the Project card; `dist/` stays out of git.
- Nothing is saved over MCP. MCP is for reading, validating and dry runs only.

## Order of work

1. Get the engine's definitions of the gates, and settle each **to confirm** in this file.
2. Decide on incident 1's containment check.
3. Write incident 2 and Check it against the unsaved world.
4. Write incidents 3 and 4, then Check the whole four-scenario bundle.
5. Save once: the world and all four scenarios. Admission runs.
6. Fix whatever admission flags, and record each result in `ADMISSION.md`.
7. Write `PLAYS.md`, `SOURCES.md` and `PREDICTIONS.md`.
