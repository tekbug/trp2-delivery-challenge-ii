# The final: plan from the interim to submission

Revised Thu 10 Dec 2026, 00:30 EAT; the pool was revised the same afternoon (§2.0). The interim was graded 60, the highest grade.

**Due:** Sat 12 Dec, 20:00 UTC (23:00 EAT). The final is 70% of the week.

**How it is graded:** from the repository, plus an interview with Parrot. Parrot draws five decision records from our Best traces.

**Target:** a 5 on every rubric row (section 4).

**Budget:**
- $10 of Anthropic credit
- $10 of OpenRouter credit (bought for the free-model quota)

This file supersedes §3.6 of `ROADMAP.md`. The requirements and rubric in `ROADMAP.md` §3.1–3.4 still hold.

## 1. Where we stand

| Requirement | Status | What is missing |
|---|---|---|
| 1. Policy separate from engine | `policy.yaml` v0.1.0; `applyPolicy()` runs after `engine.suggest()` | The real pool (v0.1.0 lists only local Flint); `POLICY.md` |
| 2. Two engines, one with no LLM | Rules engine behind the `Engine` interface | A second engine |
| 3. Every switch priced first | `cost.ts`: stay and switch estimates, warm/cold, break-even | Per-provider cache rules; Haiku's price step above 100K prompt tokens; free models priced in tokens and seconds |
| 4. Two levels of routing | Level 1: per call (`router/auto`) | Level 2: sub-tasks with a written spec |
| 5. Context integrity | Compaction resets the cache; `before_provider_request` only times the call; OBS-5 and OBS-6 | Each switch's losses named in its trace record |
| 6. Run signals | Four signals and a step-down rule, in code | Seeing them fire in a real trace |
| 7. See it and stop it | `/route`, `/route off`, a receipt at shutdown | The receipt's "cost of staying pinned to A's model" figure |
| 8. Traces | One JSONL record per decision | `outcome` from the Harbor result |
| 9. Pinned platform | Pi 1.8.0 pinned; the setModel test is done (OBS-5) | **Harbor is not installed**, and there is no adapter yet |

The evaluation does not exist yet. **The Harbor pipeline is the critical path**: every reported number comes out of it, and the held-out list arrives Friday.

## 2. Model pool: built around $10 of Anthropic credit

### 2.0 Revision, Thu 10 Dec afternoon: Sonnet 5.5 is the strongest model

Decided Thursday afternoon: Claude Sonnet 5.5 replaces Haiku 5.5 as tier 2 and as configuration A's model (`router/policy.yaml` v0.3.0, `POLICY.md`). The two free models stay as they are. Claude Opus 5.5 stays out of the pool; it judges switches in the switch audit (`eval/audit/`), where the counterfactual is now Sonnet. §2.1–2.3 below are the earlier reasoning, kept for the record; where they differ, this section holds.

- **Prices** (per million tokens): $2 input, $0.10 cache read, $2.50 cache write (5 minutes), $10 output. No long-context step.
- **Estimate:** §2.3's assumptions give **$1.18 a task** for A on Sonnet (1.8M cached × $0.10 + 200K written × $2.50 + 50K output × $10), about 17× Haiku.
- **Measured (3 tuning tasks, config A):** 5 calls each, **$0.025, $0.053 and $0.045**, mean **$0.041** a task, about 1/30 of the $1.18 estimate. 1 of 3 passed (`xarray-10035`). Sonnet at `medium` never ran the test suite; it passed only where it ran the issue's example. Three short tasks are a small sample, so keep a margin.
- **What the credit covers:** $8.91 left before the $9 stop (`scripts/spend.py`). At $1.18 for A plus about half that again for Best's Sonnet calls, that is about 5 held-out tasks. **The held-out count is set after tuning, from measured costs**, and `scripts/spend.py` is checked before every task.
- **Fallback:** Sonnet through OpenRouter (`anthropic/claude-sonnet-5.5`, the same price) from the OpenRouter credit, decided before the held-out runs, never during them.

### 2.1 Why there is no Opus or Sonnet

Config A is "Pi pinned to the strongest model in the pool". With Opus in the pool, A pins Opus on every held-out task, at about $2.40 a task. $10 would cover four tasks. Sonnet is about $1.20 a task, and doesn't fit either. **So the strongest model in the pool has to be Haiku 5.5.**

### 2.2 Pool (policy v1.0.0)

Now in `router/policy.yaml` as v0.2.0 (before tuning; v1.0.0 is frozen after it). How the pool is used so that Best keeps A's quality (phases, effort before model, Opus 5.5 for the switch audit only): `planning/SWITCH-QUALITY.md`.

| Tier | Model | Provider | Price per 1M tokens: input / cache read / cache write / output | Context | Role |
|---|---|---|---|---|---|
| 2 | Claude Haiku 5.5 | Anthropic, direct | 0.10 / 0.01 / 0.125 / 0.50, and **×5 on any prompt over 100K tokens** | 1M | **Config A**; floors for `payments/` and `auth/` |
| 1 | Muse Ember 1.1 (Meta) | OpenRouter, `:free` | 0 | 1M | Best's everyday tier |
| 0 | Flint 1.1 (Recursive; 2.5B active of 39.8B) | OpenRouter, `:free` | 0 | 262K | **Config B**; sub-tasks |

- **Two providers** (Anthropic and OpenRouter), and the most expensive model costs more than 3× the cheapest per token. ✓
- **"Strongest" and the tier order of the two free models are assumptions until tuning confirms them.** We found no SWE-rebench scores for these three models.
- **B is a tie at $0.** It is pinned to whichever free model is weaker on tuning (expected: Flint). `POLICY.md` and `KNOWN_GAPS.md` say so.
- **Disclosed gap:** the 3× spread exists only because two models are free. At list prices, Muse Ember's paid predecessor costs the same as Haiku.
- **Local Flint stays out of the evaluated pool,** unless Thursday's free speed probe shows it is fast enough to take quota pressure off OpenRouter (see §5).

### 2.3 The Anthropic $10

Each per-task cost is an assumption until the first tuning task. It assumes 50 calls, a 40K-token average prefix, 90% read from cache, and 1K output tokens a call.

**A on Haiku, about $0.07 a task:**
- cache reads: 1.8M × $0.01/M ≈ $0.02
- cache writes: 200K × $0.125/M ≈ $0.03
- output: 50K × $0.50/M ≈ $0.03

**Above 100K prompt tokens, every price is ×5,** which brings a task to about $0.34.

| Use | Cap |
|---|---|
| Smoke tests: the Haiku cache check (2 calls) and the plugin loaded in Harbor | $0.20 |
| Tuning: 3 tasks × (A + Best) | $1.00 |
| Held-out: N × (A + Best) | $6.00 |
| Reserve: reruns of infrastructure failures, and interview demos | $2.80 |

Guards:
1. **`scripts/spend.py`** sums Haiku spend from `runs/` at list price after every task. **The runner refuses to start a task** if spend so far plus the projected cost would pass the phase's cap.
2. **Stop at $9.** The prepaid credit is a hard stop: hitting it mid-task fails the task with "credit balance too low". So we never go near it.
3. **The price step at 100K.** If tuning shows prompts over 100K tokens, we give every model in Pi's `models.json` a 100K context window, the same harness for A, B and Best. Pi then compacts before the price step. This is decided once, after tuning.
4. **Never run a (task, configuration) pair twice.** Infrastructure failures are rerun only under a rule written down before the held-out runs, and applied the same way to all three configurations.

### 2.4 OpenRouter: $10 credit, 1,000 free requests a day

**Quota.** Flint and Muse Ember share one counter: 1,000 requests per UTC day, which resets at 03:00 EAT, and 20 a minute.

**Credit.** Free calls don't spend the credit; it only lifts the cap. The balance is the reserve for two things:
- the paid Jev engine (§3);
- if Anthropic credit runs short, Haiku through OpenRouter, at the same price. That fallback is decided before the held-out runs, never in the middle of them.

**Never let the balance go negative.** A negative balance blocks free models too (402). Give the key a credit limit of $8, so that $2 always stays.

| UTC day | Use | Requests |
|---|---|---|
| Thu 10 Dec | Smoke tests and tuning | ≤ 700 |
| Fri 11 Dec | Held-out runs | about 950 |
| Sat 12 Dec (until about 17:00 UTC) | Held-out runs | about 950 |

**Capacity:** each held-out task needs about 90 free requests (B about 60, Best's free share about 30), so **N ≤ about 20** across Friday and Saturday. Tuning replaces these guesses with measured numbers.

**If N > 20:**
- Best leans on Haiku, at about $0.07 a task more, which leaves the free quota for B.
- B takes the first slot after each 03:00 EAT reset.
- If B alone needs more than the quota (N above about 30), the missing runs are reported as missing, never filled in.

### 2.5 Keys and security

- **Where keys live:** `ANTHROPIC_API_KEY` and `OPENROUTER_API_KEY` (plus `OPENCODE_API_KEY`, if we use free Jev) go only in the gitignored `.env`. Please type them in yourself rather than pasting them into chat.
- **Who sees them:** `scripts/pi-dev.sh` passes keys by name from a whitelist; add the new names. Harbor's task containers get the same names and nothing else.
- **Where Pi runs:** only in containers. Never mount the host's `~/.pi/agent`.

## 3. Engines

| Engine | What it is | LLM? | Plan |
|---|---|---|---|
| `rules` | Session features → tier, effort, confidence | No | Done. Default for Best |
| `jev` | TypeSafe's Jev decision model through `ctx.modelRegistry.classify()`; state = features, question = pick a tier | Hosted decision model | Start from Pi's `jev-router.ts` example (credited). Paid Jev on the OpenRouter credit (a fraction of a cent a call); free fallbacks: `jev-1.13-free` (OpenCode) or Gemini Decision 1 |
| `logreg` | Logistic regression on tuning-trace features | No | Only if at least 5 tuning tasks' traces exist by Friday noon; otherwise a disclosed gap |

**Which engine is Best** is decided on tuning tasks only, and the choice is written down before the held-out runs.

## 4. Scoring 5 on every row

The gates come first:
- a number without a run file scores 0, and a fabricated number disqualifies the submission;
- an undisclosed gap caps every row at 3.

So **every figure comes from a script, and `KNOWN_GAPS.md` lists everything.**

| Row (weight) | What a 5 needs | What we build for it |
|---|---|---|
| **Results integrity (20%)** | Every figure matches its runs; RESULTS says plainly where Best did worse than A | `scripts/make_results.py` writes the whole RESULTS table from `runs/` and `traces/`, and **fails** if any `HELDOUT.md` id × {A, B, Best} is missing or an extra id appears. RESULTS has a fixed "Where Best did worse than A" section |
| **Switch economics (15%)** | Estimates hold against reported usage; we say with numbers when a switch pays | Estimates in **tokens** (cached, uncached, written, output), **dollars** and **seconds**, so the free models' estimates can be checked even at $0. Every record carries `est_stay` and `est_switch`, switch or not. `scripts/estimate_check.py` gives the error per call and per provider. A unit test reproduces the brief's 60K-prefix example (3,000 vs 15,000). DESIGN gives the break-even with Haiku's real numbers |
| **Policy and engines (15%)** | Every POLICY.md rule matches the code; floors hold; each rule explained from traces | A **rule-coverage test**: every rule id in `policy.yaml` appears in `POLICY.md` and has a code path that fires it, and nothing else exists. A hostile-engine test and a prompt-injection test (task text can't lower a floor). An engine swap by config only. A script counts rule firings in traces; rules that never fired on held-out tasks are shown firing in tests, and RESULTS says so |
| **Calibrated claims (15%)** | Every claim holds at its stated confidence, and none reaches beyond held-out | `CLAIMS.md`: each claim with its file and confidence. Pass-rate claims carry an interval for small N. `KNOWN_GAPS.md` starts from §2.2's assumptions, plus every gap found on the way |
| **Context integrity (10%)** | We name what each switch point loses, show it in a trace, and treat compaction as a cache reset | Each switch record carries `loses: [thinking blocks of <model>, <P> cached tokens, provider format]`. Compaction writes a `cache_reset` record. No request rewriting outside the sub-task spec; the hook only times the call |
| **Failure prediction (10%)** | A low Brier score, with the misses explained | `scripts/brier.py` checks each of the 7 predictions against traces with a written detector, and `FAILURES.md` explains every miss. Prediction 5 (local runner overflow) cannot happen with this pool: we say so rather than add a local tier to make it come true |
| **Explanation (10%)** | All 5 drawn decisions explained; the memo leads with the recommendation the results support | `scripts/explain_decision.py <record>` prints which model ran, why (rule and signals), and the cost of staying, using the same code as `/route`. Drill on 10 random records. MEMO is written last, from RESULTS |
| **Ownership (5%)** | A finding with evidence nobody asked for | Candidates: OBS-6 (Pi's compaction summary call is invisible to extension hooks, so a router's receipt misses it); Haiku's ×5 price step above 100K, and what it does to switch economics; whether free OpenRouter models report cached tokens. Pick the one with the strongest evidence |

Honest limit: Parrot's interview counts toward every row, and a 5 also depends on what the results turn out to be. The plan makes every row reachable. Nothing here guarantees 100.

## 5. Schedule (EAT)

| When | Milestone | Done when |
|---|---|---|
| **Thu 08:00–10:00** | **K: keys, pool, probes.** Keys in `.env`; whitelist; `policy.yaml` v1.0.0 and `prices.json` (prices cited from Anthropic and OpenRouter). Probes (under $0.01, about 10 free requests): Haiku cache (2 calls); Flint and Muse Ember (do they answer from here, report `cached_tokens`, how fast?); the quota endpoint; local Flint's speed (free) | Each probe's result is in `interim/observations` |
| **Thu 10:00–16:00** | **H: Harbor pipeline (critical path).** `uv` and a pinned Harbor; the Pi agent adapter; our plugin loaded in the task container; one tuning task on B end to end | `runs/<task>/B/` holds the test result and usage, and a trace from inside Harbor shows the plugin loaded |
| Thu 16:00–20:00 | **E: engines, tests, costs.** The `jev` engine; the swap, hostile-engine, injection and rule-coverage tests; per-provider cost rules; the Haiku price step | Tests pass |
| Thu 20:00 → night | **T: tuning** (background): 3 tasks × A, B, Best | Measured $ and requests per task; §2.3 and §2.4 recomputed; Best engine chosen |
| **Fri 08:00–12:00** | **S: sub-tasks.** Fork Pi's sub-agent example: a written spec, a child routed on its own, its usage counted | A trace shows the spec, the child's model and its usage |
| Fri 12:00–15:00 | **R: scripts.** `make_results.py` (with the integrity check), `brier.py`, `estimate_check.py`, `explain_decision.py`, `spend.py` | They reproduce the tuning numbers |
| **Fri, when the list arrives** | **HO: held-out runs.** `HELDOUT.md` committed unchanged. Task-major order, 2 in parallel, B first after each 03:00 reset | All ids × A, B and Best in `runs/`; Best's traces in `traces/` |
| Fri evening | Drafts of DESIGN, POLICY.md and README while the runs go | |
| Sat → 16:00 | Runs finish. **W:** RESULTS, FAILURES and Brier, CLAIMS, KNOWN_GAPS, MEMO, DESIGN final | Every number traces to a file |
| Sat 18:00–21:00 | **D: drill** on 10 random Best decision records | Each explained from the trace alone |
| **Sat 21:00–22:30** | Push and submit the SHA | Before 23:00 EAT |

## 6. What will fail, and what will not

**Likely to hold:** floors and the policy/engine split (in code, pinned by tests); context integrity (no rewriting; compaction resets the cache; OBS-5 and OBS-6); the setModel answer.

| Risk | Effect | Mitigation |
|---|---|---|
| Harbor + the Pi adapter take more than a day | No runs: most rows fail | It starts Thursday morning, proven on a free B run first |
| The free quota runs out, or free providers return 429s | Missing or failed B and Best runs | §2.4: B has priority; reruns follow a rule set in advance; each 429 is recorded and disclosed |
| Anthropic credit runs out mid-run | Failed A tasks | §2.3: spend checked before every task, stop at $9, the OpenRouter fallback decided in advance |
| Muse Ember free isn't served from our region | One pool model missing | Thursday's probe decides; fallback: Gemma 4 31B or Nemotron 3 Ultra (also free on OpenRouter) |
| The held-out list comes late Friday | An id or configuration missing | Task-major order and a resumable runner; RESULTS states exactly what ran |
| Estimates drift from reported usage | Switch economics capped at 3 | Per-provider rules, the price step, a reconciliation on every call, and the drift explained |
| Best does worse than A | Not a failure in itself | RESULTS says so plainly (the rubric's 5 asks for that); MEMO recommends what the results support |

## 7. What you need to do

1. **Put the keys in `.env` yourself:** `ANTHROPIC_API_KEY` and `OPENROUTER_API_KEY`.
2. **On OpenRouter:** buy the $10, and set the key's credit limit to $8.
3. **Optional:** create an OpenCode account, if we want free Jev instead of paid.

## Sources

- Anthropic and OpenRouter prices, contexts and descriptions: OpenRouter `/api/v1/models`, read 10 Dec 2026 00:20 EAT (Haiku 5.5's override above 100K prompt tokens is in its pricing entry)
- OpenRouter API limits: <https://openrouter.ai/docs/api/reference/limits>
- OpenRouter prompt caching: <https://openrouter.ai/docs/guides/best-practices/prompt-caching>
- OpenCode Zen: <https://opencode.ai/docs/zen>
- Gemini rate limits: <https://aistudio.google.com/docs/rate-limits>
- Groq rate limits: <https://console.groq.com/docs/rate-limits>
- Pi 1.8.0 `docs/providers.md` and `docs/models.md`, read from the pinned image
