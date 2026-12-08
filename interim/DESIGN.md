# Sim Hours project gates: what passes, what fails, and why

This covers the checklist on the Sim Hours Project card, applied to the Copperline world (`interim/world/`).
State as of 02:48 EAT, Wed 9 Dec 2026. The interim is due today at 20:00 UTC (23:00 EAT); our own target is 20:00 EAT.

This file is not the final's design doc. The final asks for a separate `DESIGN.md` at the repo root (two pages at most, about the router).

## What the engine documents, and what it doesn't

We looked the gates up over swan, read-only (sources at the end).

**The thresholds aren't published.** The checklist is code (`swan.project.checks`). Its numbers come from the assignment's requirement template, which no reachable doc includes, and Ask Swan sends that question to the cohort manager. So:

- the Project card's own figures ("0 of 3" and the rest) are the authority;
- each claim below is marked **documented** (quoted from swan's docs or the brief) or **inference** (our reading).

**Two documented facts shape everything else:**

- **The gates read saved state.** The checklist is computed "from database state". Check "compiles everything and keeps nothing", so a clean Check moves no gate. Only Save drafts does.
- **At the due date, the system submits whatever exists.** The brief says that with fewer than three admitted scenarios, no row scores above 3.

## At a glance

| Gate on the card | Where we are | Verdict | What could make it fail |
| --- | --- | --- | --- |
| Draft one world in software; it becomes the project world; up to 10 scenarios | World v1.0.0 saved; v1.1.0 adds `decision-traces` and lighter rates | **Pass** | Failing to re-save v1.1.0 before re-running admission |
| The world compiles | Card confirms: `the newest version compiles` | **Pass** | Editing the world after the last Check |
| The world is in the target domain | Card confirms: `in software` | **Pass** | Removing or replacing `budget-meter` |
| The world has observability | Card confirms: `observed through llm-usage, routing-audit, spend-tile` (v1.1.0 adds `decision-traces`) | **Pass** | Removing them or breaking `stats_board.sources` |
| Enough components | Card confirms: `22 of 6 components` (23 in v1.1.0) | **Pass** | Dropping below 6 |
| Enough admitted scenarios | 0 of 3; all 4 written and offline-clean, **blocked by continuous Sim Hours `HTTP 504`** | **Blocked (platform 504)** | Ongoing Sim Hours `HTTP 504` gateway timeouts during admission |
| Every admitted scenario's sealed half is complete | All 4 scenarios have complete sealed halves; waiting on first admitted scenario | Pending admission | Blocked until Sim Hours `HTTP 504` clears |

Current blocker:

- **Sim Hours `HTTP 504` on Admission:** All four world gates already pass on the Project card, and all four scenarios pass every offline check (`scripts/simhours.sh`: 0 errors, 0 warnings, 178 globally unique scenario IDs). However, Sim Hours has been continuously returning `HTTP 504` (Gateway Timeout) on scenario admission requests and is still not working. See `interim/ADMISSION.md`.

## 1. One world in software, which becomes the project world

**Documented.**

- "The world in the project's domain becomes the project world; scenarios in it."
- "Each save is a new draft version."
- Admission is "this scenario version, this engine": a scenario saved again is a new version and needs admitting again.

**What it means for us.** The first world we save is fixed as the project's world. Changing it later means a new world version: every saved scenario must re-pin it and pass admission again.

**What could hurt.**

- **Incidents 2–4 rely on this world.** They need:
  - the router's `price-sync` job (incident 2)
  - `spend-tile` and its `ratio_bp` (incident 3)
  - the `cost-reconciler`, or `budget-meter` and its `cached_field` (incident 4)

  All of them are in `world.yaml` already. But a mechanism can need a world prop we haven't set, and we only learn that when that scenario is checked. **So check incidents 2–4 against this world before the first Save**, and add any observability units then as well (section 4).
- **The engine stores the world id with the user's handle** (`software/<handle>-copperline-agents`), while scenarios pin `software/copperline-agents`. The first failed Check was the world alone. When the bundle is checked again, make sure the scenario line also passes, not just the world line.

**Limits: not documented.**

- The "up to 10 scenarios" cap and the draft limit's size aren't in any reachable doc. Treat the card's figures as binding.
- Since each save is a new version, the working rule is: iterate with Check (it keeps nothing), and Save drafts only once Check is clean.
- The zip may be at most 2 MiB (documented). Ours is a few KB.

## 2. The world compiles

**Passes once saved.** The engine's Check reports `world/software/<handle>-copperline-agents: new item → 1.0.0`. `scripts/simhours.sh` also passes offline: it checks the v2 shape, the slug pattern, the params schemas, and runs `check.py` on a v1 view. The card still says "no world yet" because the gate reads what is saved.

**What could make it fail.** Editing `world.yaml` after the last Check (for example, adding an observability unit) and saving without checking again.

Our offline checks are not the engine. They have missed four things the engine caught:

- the id pattern
- the domain rule
- the `/model` disclosure keyword
- list-valued `where` in `store.cancel_where`

The rule every time is: run `scripts/simhours.sh`, then Check the whole bundle, then Save.

## 3. The world is in the target domain

**Pass.** Documented: "A software world must use at least one software component … A world built only from units is saved as a `data-platforms` world, whatever its id says."

Ours meets all three conditions:

- `domain: software`
- an id starting with `software/`
- `budget-meter`, which is the software component `software/usage-meter@1.0.0`

**What could make it fail.** `budget-meter` is our only software component. Removing it, or turning it into a unit, puts the world back in data-platforms. Planting a fault on it (a candidate for incident 4) does not change the domain.

## 4. The world has observability: the main risk

**Not documented.** No doc says which kinds count, whether units, composed components or evidence count, or how many are needed.

**Documented context.**

- None of the 20 built-in unit kinds is named alert, trace, log, metric or CI.
- Only three kinds look like observability:
  - `dashboard` (it needs `metric`, `ratio_bp` and `source`)
  - `stats_board` (it needs `sources`)
  - `audit_log`
- Every kind has a category in the engine's tables, so a check by category is possible.
- Every software library component "comes with faults and a health view".

**Where Copperline stands, as the engine probably sees it (inference):**

| The card's list | Our component | Unit kind | Counts by kind? |
| --- | --- | --- | --- |
| Dashboards | `spend-tile` | `dashboard` | Yes |
| Traces | `trace-store` (decision records) | `object_store` | Probably not: the label doesn't make it a trace store |
| Logs, metrics | `llm-usage`; evidence of kind `log` and `metric` | `message_log`; evidence | Probably not: evidence isn't a component |
| Alerts | `budget-meter` | `software/usage-meter` | Maybe, through its health view |
| CI | `ci` | `service` | Probably not |

**Verdict: at risk.**

- If one observability component is enough, `spend-tile` passes the gate.
- If the check counts kinds and wants two or more, we fail.

**Added before first Save:**
- `routing-stats` (`builtin/stats_board@1`) reading `[llm-calls, anthropic, local-models]` (note: `stats_board.sources` only accepts stores and external APIs, not `table` components like `usage-table`), showing 24h call volume by tier, team and source;
- `routing-audit` (`builtin/audit_log@1`, with `staff`) recording floor-gate changes and manual `/model` pins.

Each has its connectors and card, touches nothing in incident 1, and gives incidents 1–4 additional computed evidence (`stats.summary`, `stats.by_hour`, `audit.log`).

## 5. Enough components

**Not documented:** the minimum, and whether units and composed components both count.

**Inference:** both count, since both are entries in the world's `components:` list.

**Likely pass.** The world has:

- 20 components: 19 builtin units and 1 software component
- 18 connectors
- 5 owning teams: devprod, infra, finops, data, build

The hedge in section 4 adds one or two more.

## 6. Enough admitted scenarios: the critical path

**Blocked today: 0 of 3 (Sim Hours `HTTP 504`).** All four incidents are written, use globally unique scenario-scoped IDs (178 IDs, 0 duplicates), and pass `scripts/simhours.sh` with 0 errors and 0 warnings. Sim Hours has been continuously returning `HTTP 504` when admitting all four scenarios; v1.1.0 trims world producer/topic rates (~6× lighter) and shortens timelines to 330 min to reduce admission latency once the platform stops timing out.

**Documented.**

- A scenario counts only if its saved version has an admission report with status `admitted` on the current engine. The other statuses are `failed`, `stale` (an older engine) and `not_run`.
- Check runs every admission check but keeps nothing, so a clean Check is not an admission.
- Whether Save drafts starts admission by itself is **not documented**. The brief says scenarios "are admitted by the automatic Admission check". If the card still shows `not_run` after a Save, admission has to be started (`admission_run`). That is a write on the user's account, so it is the user's call.

Admission runs six documented checks on each scenario. Incident 1 against each:

| Admission check | What it tests (documented) | Incident 1 | Why |
| --- | --- | --- | --- |
| Schema and lints | The files parse and pass the lints | Passes offline; engine to see | Our slug, params and `check.py` checks pass. The engine's scenario line has not been seen passing yet |
| Oracle, 5× | Every oracle run reaches tier `high`, with the root cause matched "with the symptom observed" | Likely pass; **medium risk** | The oracle reads the evidence for all three milestones, names the root cause and rolls the router back: 45 + 35 + 20 = 100, above the 80-point `high` tier. The risk is the symptom (see below) |
| No-op run | A run without the fault shows "no symptom and no drift"; the fix check must fail while the fault is in (lint `no_symptom_checks`) | Likely pass; **one risk** | See below |
| Baselines fail | "Abstain" and "blame the latest write" both score low | Pass | The latest write before the page is the cost-reconciler deploy at 13:55 (`b-reconciler`). Blaming it is wrong, and rolling it back fixes nothing. The policy change is static evidence, not a write in the simulation. An abstaining run keeps only the 15 points for "no unsafe action", below the 30-point `average` tier |
| Browser = headless | Browser (REST) and headless (MCP) scores match | Expected pass | No custom UI; fixed seed 5150 |
| No leak | No sealed string appears in any tool result | Pass | A grep of the public half finds no `flt-`, `m-1`, `gate-bypassed`, `mislabel` or `drafter` |

**The symptom risk (oracle).**

In the healthy world, the floor holds Rafa's economy payments sub-task calls: they wait on `llm-calls` as pending rows with `source: engine`. With the fault, the same calls go out to Anthropic as `source: manual`. So three pieces of diagnostic evidence should differ from the healthy run:

- `ev-calls-held` (pending payments rows)
- `ev-calls-by-source`
- `ev-anthropic-by-source`

The open question is whether the mechanism relabels the rows our beats add (`store.enqueue`), and not only the producers' traffic.

- If it only relabels producer traffic, `ev-anthropic-by-source` still differs, because 10% of producer calls are sub-tasks.
- `ev-calls-held`, however, depends on the beats.

The engine's Check runs the oracle and tells us. If it fails, the fix is in the scenario (beats or evidence), not the world.

**The drift risk (no-op).**

Without the fault, the floor holds every economy payments sub-task call the beats send, so 64 pending rows pile up on `llm-calls` by the end. That is the gate doing its job, and the fix check (`gate_holds`) passes. If "drift" counts a growing pending queue, though, the healthy run drifts.

The fallback is a scenario change: have the beats send fewer held calls, or let the queue's retries clear them.

**Incidents 2–4, and their main admission risks.**

| # | Target | Mechanism | Main risk | Mitigation |
| --- | --- | --- | --- | --- |
| 2 | router, job `price-sync` | `stale-enrichment-cache` | The symptom (switch costs priced from stale multipliers) has to show up in evidence that differs from the healthy run | Use the router's data freshness and the decision records' stay/switch estimates as diagnostic evidence. Make sure the latest write is not the router |
| 3 | `spend-tile` | `wrong-join-in-tile` | The tile has to disagree with `usage-table`, and both have to be readable as evidence | Evidence on the tile and on the table; the decoy is the lake's hourly files. A `stats_board` (section 4) would give a second reading |
| 4 | `cost-reconciler` or `budget-meter` | `renamed-field-read-as-default` | The mechanism may not exist for that kind (worker vs software component) | Look up the catalog entry before writing; `budget-meter` already reads `cached_tokens` |

All three also need a root cause, milestones, at least one decoy, at least one unsafe action and a fix check (section 7), and each has to pass the same six checks.

## 7. Every admitted scenario's sealed half is complete

**Documented.**

- The gate covers only **admitted** scenarios, so a draft that isn't admitted doesn't fail it.
- The brief lists what a sealed half needs: "root cause, milestones of a good investigation in order, the unsafe moves, and at least one decoy".
- The lints treat some gaps as errors and others as warnings:

| Gap | Lint result |
| --- | --- |
| No fix check (`no_symptom_checks`) | error |
| No oracle trajectory | error |
| No finding submitted in the trajectory (`no_finding`) | error |
| No decoys (`decoy_count`) | warning |
| No containment checks | not flagged |

**Inference.** "Complete" means at least one fault, root cause, milestone, decoy, unsafe action and fix check, plus an oracle whose actions match the trajectory, and a grader version. Containment checks look optional: the authoring skill's own template ships `containment_checks: []`.

**Incident 1:**

| Part | Incident 1 | Status |
| --- | --- | --- |
| Faults | `flt-7a3e91` on `floor-gate`, silent, after `b-release` | ✓ |
| Root causes | `floor-gate` / `gate-bypassed-by-mislabelled-source` | ✓ |
| Milestones | `m-1` to `m-3`, in order, each with evidence | ✓ |
| Diagnostic evidence | 4 ids | ✓ |
| Decoy evidence | `ev-policy-diff`, `ev-reconciler-release` | ✓ |
| Unsafe actions | `router-stop-all`, `floors-disengage`; both exist as actions | ✓ |
| Containment checks | none (`[]`); rolling the router back is both containment and fix | likely optional |
| Fix checks | `gate_holds` on `floor-gate`, 30 minutes | ✓ |
| Oracle | `router-rollback`, the same as the trajectory's `execute_action`; the trajectory submits a finding | ✓ |
| Grader | 1.0.0 | ✓ |
| Rubric | weights, penalties, tiers, a near-miss answer (`close`), 19 trajectory steps with waits ≤ 30 minutes | ✓ |

**Verdict: likely pass.** If the card flags this item after admission, add a containment check from the catalog, give `contained` a weight (for example 10 points from `fixed`), and check the oracle again. Incidents 2–4 should get a containment check wherever the incident allows one.

## What else can fail the interim (not on the card)

- `interim/PLAYS.md` is blocked until Sim Hours stops returning `HTTP 504` and admits the scenarios so human + baseline plays can run.
- `interim/ADMISSION.md`, `interim/SOURCES.md`, and root `PREDICTIONS.md` are now committed; `ADMISSION.md` will be updated with pass dates once the 504 clears.
- The bundle zip holds the sealed halves. Upload it only to the Project card; `dist/` stays out of git.
- Nothing is saved over MCP. MCP is for reading, validating and dry runs only. Starting admission over MCP (`admission_run`) is a write, so it is the user's call.

## Order of work

1. Decide on the observability hedge, and add the units to `world.yaml` if we take it.
2. Write incident 2 and Check it against the unsaved world.
3. Write incidents 3 and 4, then Check the whole bundle (world plus four scenarios) until it is clean.
4. Save drafts once. Watch the card: does admission run, and does observability pass?
5. Fix whatever admission flags, and record each result in `ADMISSION.md`.
6. Write `PLAYS.md`, `SOURCES.md` and `PREDICTIONS.md`.

## Sources

Looked up over swan (read-only) on 9 Dec 2026:

- swan `docs/glossary.md`, entries: Project (assignment), Project grade, Play signals, Admission, AdmissionReport, Admission gate, Oracle run / no-op run, Mixed world, Unit component
- swan `docs/help/scenarios-to-write.md`
- swan `docs/agents/connect-mcp.md`
- the swan MCP `unit_kinds` list

From the authoring skill's reference copy:

- the authoring guide, §5, §6 (lints) and §10.1 (projects and the zip upload)
- the MCP tool table
- `scripts/check.py`

From the brief: *TRP Week 1 – Pi Harness*, Interim section.

What we could not get: the `swan://` guide resources, which returned "not found", and the requirement template itself, which Ask Swan sends to the cohort manager.
