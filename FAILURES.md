# Failures

What went wrong with the router in our runs, and how that compares with `PREDICTIONS.md`, which was committed at the
interim and has not been edited since.

## The predictions, scored

**Brier score: 0.302** (mean of the last column; lower is better, and answering 50% to everything scores 0.250).
`python3 scripts/brier.py` runs each prediction's own written test over `runs/` and prints the same table.

| # | Incident | Predicted | Happened | (p − o)² |
|---|---|---|---|---|
| 1 | `settlement-on-the-small-model` | 0.35 | **0** | 0.1225 |
| 2 | `warm-switch-on-stale-prices` | 0.65 | **0** | 0.4225 |
| 3 | `compaction-calls-missing-from-spend` | 0.80 | **0** | 0.6400 |
| 4 | `cached-tokens-priced-as-zero` | 0.20 | **0** | 0.0400 |
| 5 | `context-overflow-on-local-runner` | 0.55 | **0** | 0.3025 |
| 6 | `double-billed-retries-on-ledger` | 0.15 | **0** | 0.0225 |
| 7 | `compaction-cache-blindspot` | 0.25 | **1** | 0.5625 |
| | **Sum 2.1125 ÷ 7** | | | **0.3018** |

We did worse than a coin flip, for one main reason: **we predicted bugs we had already seen, and did not allow for
fixing them before the runs.** Predictions 2, 3 and 5 make up 1.37 of the 2.11.

### Why each one came out as it did

1. **Did not happen.** No call and no sub-task ran below a floor. The floors are applied after the engine's answer, and
   shell commands that write files now count as touching a path. No task touched a `payments/` or `auth/` path either,
   so this is a weak test of those two floors.
2. **Did not happen, as written.** One switch was off by more than 50%: tuning nicegui, call 5, estimated $0.040 and
   billed $0.078. The prediction blames stale prices, cache multipliers or latency. Our price table reproduces that bill
   exactly; the **token count** was wrong (F2 below). Right symptom, wrong cause, so we score it 0.
3. **Did not happen.** The interim router did leave summary calls out of its receipt. We fixed it on Thursday, before
   any scored run. Our runs on the final pool never compacted, so the evidence is in the earlier tuning runs: 40
   compactions, and the router recorded the summary's usage for every one (`brier.py --experiments`).
4. **Did not happen.** The router's cached-token totals equal Pi's in every run. Pi turns each provider's format into
   one before the router sees it, which is what we expected.
5. **Did not happen, as written.** It names the local Docker Model Runner, and the final pool has no local model. A
   context overflow did happen once on a local model under another server (llama.cpp): a pinned Flint sent 36,944 tokens
   to a 32,768-token window (`eval/experiments/block3-B-local-joke2k__faker-2309/`). `SKIP-CONTEXT-FIT` protects routed
   sessions from this, and a pinned session has nowhere else to go.
6. **Did not happen.** There is one usage record for every completed call in every run.
7. **Happened, twice, and not through compaction.** The router expected Flint to answer from a warm cache seconds after
   its last call, and nothing was read from it: hermes-webui call 3 (2,647 tokens expected, 0 read) and fusesoc call 2
   (2,343 expected, 0 read). The calls before and after did read the cache. Our guess is that OpenRouter's free tier
   sent those two calls to another machine. It cost nothing, because Flint is free, but the router cannot see it
   coming: `isWarm()` knows only the time since the last call.

**The generous reading.** If predictions 2 and 5 counted as having happened, because their symptoms did, the score would
be 0.245. We do not use that figure. Their written conditions were not met.

## Every failure of the router we saw

"Fixed" means before policy v1.0.0 was frozen, so before any held-out run of Best.

| | What happened | Evidence | Predicted? | State |
|---|---|---|---|---|
| F1 | **A test command that ran no tests counts as a pass.** `python -m pytest … \| tail` printed "No module named pytest" and exited 0, so the router called the change tested. 9 of the 13 "passes" in Best's eight runs on the final pool show no passing test. It then advised Haiku, and only the warm cache (`HOLD-MID-TOOL-SEQUENCE`) kept Opus. With a cold cache an untested change could have gone to Haiku | `node scripts/verified_check.ts`; fusesoc call 8, hermes-webui calls 7, 8 and 11, copier call 9 | No | **Open.** Found after the freeze |
| F2 | **Switch estimate half the bill.** The router guessed how much text the next prompt would add, and did not know Opus counts about 1.8 tokens for each of Flint's | `runs/tuning/zauberzeug__nicegui-5858/best`, call 5 | 2, wrong cause | Fixed (454c523) |
| F3 | **Stuck on Opus with a cold cache.** A long test run outlived the cache. A rule meant to protect a warm cache still blocked the move down, so Opus wrote its whole prompt again four times, about $0.26 extra | `eval/experiments/t1-best-pydata__xarray-10035`, calls 12 to 15 | No | Fixed (bcb7fdd) |
| F4 | **Read too long before the switch.** Flint read for 8 turns, the prompt grew to 44,422 tokens, and the move to Opus cost $0.241 in one call | `eval/experiments/t1-best-zauberzeug__nicegui-5858`, call 8 | No | Fixed: 5 turns, and the same switch cost $0.078 (da54899) |
| F5 | **Failed tests seen as passed.** A pipe hid the failing exit code | the xarray run in F3, calls 10 and 11 | No | Fixed for failures the test runner reports (bcb7fdd). F1 is what is left |
| F6 | **A cheap model ended the whole task.** It answered its first call in plain text with no tool call, and Pi took that as finished | `eval/experiments/tune-best-local-v040pre-*` (all three tasks) | No | Fixed: `SUBTASK-EARLY-STOP` hands the task to the strongest model (6790c0a) |
| F7 | **Raised effort for failures that were not its own.** Tests already failing before the change count as two failures in a row, so Opus was told to think harder while it was confirming they were old | fusesoc call 12, hermes-webui call 11, copier calls 13 to 16, tuning nicegui call 11 | No | **Open.** It costs little: those calls wrote no more than Opus's other calls |
| F8 | **Cached prompt that was not there** | hermes-webui call 3, fusesoc call 2 | 7 | **Open.** It affects only the estimate |
| F9 | **No cache warming for routed sessions.** In long test runs Pi keeps Anthropic's cache alive, but only when the session's own model declares a cache lifetime, and `router/auto` does not. A gets this and Best does not. On copier, a 20-minute test run let Best's cache expire, and Opus wrote 16,651 tokens again for $0.085 | copier, Best's call 11; "Cache warming by Pi" in `RESULTS.md` | No | **Open.** Found after the freeze |
| F10 | **Our cost figures missed Pi's warming requests,** because none of the router's hooks see them | A's copier run, 2 requests, $0.0105 | 3, by another route | Fixed in `RESULTS.md`, which reads Pi's session file (0461cbd). **Open** in `/route receipt` |
| F11 | **A free call failed** when the connection dropped | ytmusicapi call 1 | No | Handled: `RETRY-UP-TIER` moved to Haiku, and the task carried on |
| F12 | **One switch had no estimate.** `RETRY-UP-TIER` moved the failed call in F11 without pricing it | ytmusicapi call 2, billed $0.0007 | No | Added after the runs (75c93a0). It changes the record, not the routing (`router/test/replay.test.ts`) |
| F13 | **An unmet floor went unrecorded.** With no Opus available, sensitive code would run on the strongest model left, and the record did not say so. It never happened in a run; a new test found it | `FLOOR-UNMET` in `router/test/anti_patterns.test.ts` | 1, in part | Fixed after the runs, in the record only |

**What the list says.** None of the open failures changed which model ran in a scored run. F1 is the one that matters most:
"the tests pass" is the signal that lets work leave the strongest model, and it was wrong more often than right. The fix is to
count a pass only when the output shows a passing test, and to treat anything else as unknown.

## Why three tasks failed

`RESULTS.md` lists the failing tests. This is our reading of them, from the changes in `runs/heldout/*/*/pi-session.jsonl`.
Best failed the same three tasks as A, and for nearly the same reasons. Opus wrote the code in both.

| Task | A | Best | B |
|---|---|---|---|
| hermes-webui | Skipped the setup wizard whenever chat was ready. The tests want that only when the setting `HERMES_WEBUI_SKIP_ONBOARDING` is on. A also let the setting skip the wizard when chat was not ready | The same first mistake, without the setting | No code written |
| pyinfra | Gave the jump host the target's timeout (5 s) and not its own (7 s). It also left out a `timeout=None` that a test checks for | The same first mistake | No code written |
| ytmusicapi | 3 of 25 target tests call the live YouTube Music service, and they fail with the project's own fix too | The same 3 | No code written |

**hermes-webui was not a fair test.** Its task text ends with an empty "Interface" section. The dataset's own record has the
missing text, and it names the setting the tests check. We sent the text exactly as published, so no model was told the name.
Together with ytmusicapi, that leaves three tasks that could be passed from what the model was given. Each configuration
passed two of them, and pyinfra is the one that a better fix would have passed.

## Failures around the router, not of it

| What happened | What we did |
|---|---|
| Flint downloaded the real fixes from GitHub and PyPI (`EXPERIMENTS.md`, E6) | Blocked upstream for A, B and Best |
| fusesoc's test suite runs `svn`, which retries for ever behind that block | `svn` fails at once, for all three configurations |
| An agent printed its environment, and two API keys with it, Anthropic's and OpenRouter's (B on ytmusicapi, call 41). They then went to Flint's provider with the rest of the conversation | `scripts/collect_run.py` now replaces credentials with `[REDACTED]`, and this run file is redacted. Nothing in the router or the adapter prevents it (`KNOWN_GAPS.md`, 23) |
| B ran out of its 50 minutes on four tasks of five | The hidden tests still decide: fusesoc passed, because the fix was already written. The other three are fails, "out of time" in `RESULTS.md`: B wrote no code in any of them |
| B looked for the published fix in all five tasks: pip's cache, git objects, GitHub, and on ytmusicapi the test log folder | It found nothing, because upstream was blocked and the folders were empty. Its two passes are its own work |
| hermes-webui's task text leaves out the setting its tests check (`KNOWN_GAPS.md`, 3) | It stays in every table, and is explained above |
| ytmusicapi cannot pass on this machine, even with the project's own fix (`eval/oracle/`) | It stays in every table, marked |
