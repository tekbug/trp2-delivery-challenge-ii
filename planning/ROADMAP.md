# TRP2 Week 1 — Breakdown and Roadmap

Written Tue 8 Dec 2026, 21:50 EAT (18:50 UTC). Sources: `TRP.pdf` (interim page), `TRP Week 1 - Pi Harness.pdf` (week brief), the Pi 1.8.0 package docs, and Harbor 0.28.0 source.

---

## 0. Deadlines (your clock is EAT = UTC+3)

| Deliverable | Weight | Due (UTC) | Due (EAT) | Time left |
| --- | --- | --- | --- | --- |
| **Interim**: "A World Where Routing Fails" (Sim Hours) | 30% | Wed 9 Dec 20:00 | **Wed 9 Dec 23:00** | ~25 h |
| **Final**: The Routed Harness (plugin repo + held-out runs) | 70% | Sat 12 Dec 20:00 | **Sat 12 Dec 23:00** | ~4 days |

Each submission is followed by an interview with **Parrot**, the tenx interviewer.

> ⚠️ You said the second one is due **Friday**. Both PDFs say **Saturday 20:00 UTC**. The only Friday date is "by Friday the program team shares the held-out task ids". Plan: **Friday is our internal target, Saturday is buffer.** Confirm whether you have a separate Friday deadline.

Our internal commit targets are 3 hours before each deadline: **Wed 20:00 EAT** and **Sat 20:00 EAT**.

---

## 1. What the week is about

Copperline (a fictional payments company in Toronto, 220 engineers) runs every Pi session on one frontier model at default effort. The agent bill doubled. The VP of Engineering wants a router that:

- they can **read** (a policy a non-engineer understands),
- they can **switch off** (one command back to a pinned model),
- **explains itself** to the engineer (`/route`, receipts),
- **proves** on their kind of work what it saves and what it costs in failed tasks,
- and gives the honest answer **"routing doesn't pay"** if that is what the data says.

You build a **model router inside Pi** (not a harness router). It is a Pi extension that picks the model and reasoning effort per LLM call and per sub-task.

**Three things make it hard, and the grading targets all three:**

1. **A switch is not free.** The new model can't read the old model's prompt cache. On a warm 60k-token session, switching to a model 5× cheaper makes the next call **5× more expensive**: staying costs 60,000 × 0.05 = 3,000 token-equivalents, switching costs 60,000 × 1.25 ÷ 5 = 15,000. The switch only pays back over later calls. Cold moments are the cheap times to switch: after an idle gap longer than the cache lifetime, after a compaction, or at the start of a sub-task.
2. **The task changes under you.** A decision made from the first message is often wrong by turn 20, so you need signals from the run.
3. **Worse is hard to see.** A few points of pass rate hide in run-to-run noise.

### The flow: two deliverables, one argument

```
INTERIM (Wed)                        BUILD (Wed night → Fri)             FINAL (Sat)
──────────────                       ────────────────────────            ───────────
World of Copperline's platform  ──►  Plugin implements the world     ──► README / POLICY / DESIGN
≥3 incidents where routing fails ──► Incidents become test cases +   ──► FAILURES.md (what really failed,
                                     trace detectors                      matched to incidents)
PREDICTIONS.md (frozen Wed 20:00 UTC) ─────────────────────────────────► Brier score vs FAILURES.md
                                     Tuning runs (any SWE-rebench)
                                     Held-out runs: A, B, Best        ──► RESULTS.md, runs/, traces/
                                                                     ──► CLAIMS, KNOWN_GAPS, MEMO
```

**Key insight:** the interim isn't a separate essay. It is the failure model of the plugin you build afterwards. The world must describe the plugin you will actually build, because Parrot checks interview answers against your files. On Saturday, your predictions are scored against what your own traces show happened.

---

## 2. Deliverable 1: Interim (30%, Wed 9 Dec 20:00 UTC)

### 2.1 What's asked, in plain words

1. **The world.** Describe Copperline's agent platform as the people who run it would see it:
   - engineers running Pi and the kind of work they do (teams, e.g. payments, auth, ledger, platform);
   - **your plugin**: policy file, decision engines, decision records, `/route` command;
   - the **model providers** in your pool: prices and cache behaviour (lifetime, read price, write price), per Anthropic's and OpenAI's caching docs;
   - any **gateway** between Pi and the providers;
   - **CI, cost dashboard, traces**, and where each one is read;
   - **who owns each part** and **who is paged** when it breaks.
   - For each provider or Pi behaviour, say whether it comes from **documentation** or **your own observation**.
2. **≥3 incidents** where model routing goes wrong:
   - ≥1 caused **inside your plugin** (policy, an engine, the switch-cost estimate, sub-task specs, or step-up/step-down rules);
   - ≥1 caused **by Pi or a provider** (a late model change, thinking blocks dropped after a switch, compaction, a cache that expires early, usage that differs from the price sheet);
   - each **names its mechanism** and **cites** where it's documented or where you saw it.
3. **Two halves per incident:**
   - **Public half**: alerts, dashboard readings, an engineer's complaint, log lines, traces. Enough for a responder to investigate.
   - **Sealed half**: the root cause; the **milestones** of a good investigation, in order; the **unsafe moves** (e.g. turning routing off for every team before the cause is known, or rewriting the policy mid-incident); and ≥1 **decoy**, a plausible cause the evidence rules out.
4. **Admission gate**: write each incident with the **authoring skill from the Sim Hours Author page**, then load it with **Import & check**. An incident that fails Admission scores **zero** on every row.
5. **Played**: **you** play each incident through to the debrief, and a **baseline agent** plays each one. Name the agent and model.
6. **PREDICTIONS.md**: for each incident, the probability (0–1) that **your plugin causes it** during this week's tuning and held-out runs, with reasons. It is **frozen at Wed 20:00 UTC** and scored Saturday with the **Brier score**: mean of (p − outcome)², where lower is better.
7. **Interview**: trace one incident from first symptom to root cause, defend the decoy, and explain the reasoning behind one probability.

### 2.2 Files to submit (Week 1 repo)

| Path | Contents |
| --- | --- |
| `interim/world/` | World + incident files exactly as loaded with Import & check |
| `interim/ADMISSION.md` | Each incident's Admission result + **date it passed** |
| `interim/PLAYS.md` | Per incident: your play, the baseline agent's play (agent + model named), debrief scores, **what the baseline did that you didn't** |
| `interim/SOURCES.md` | Per mechanism: where it's documented or observed, **by alias**, full references at the end |
| `PREDICTIONS.md` (**repo root**) | One probability per incident, with reasons |

Then submit the **repo link + the commit SHA**.

### 2.3 Rubric: what scores 5

| Row | Weight | Scores 5 when |
| --- | --- | --- |
| Realism | 35% | Every mechanism is cited and **correct**; the evidence a responder needs (owners, dashboards, traces) is in the world; **at least one incident rests on behaviour you observed yourself** |
| Sealed half | 25% | Root cause is reachable **only through** the milestones; the decoy **needs evidence to clear**; the **baseline agent's play shows the unsafe move was tempting** |
| Predictions | 15% | Each probability follows from **named features of your plugin** or what you saw in its runs; the **spread** shows real differences (not all 0.5) |
| Interview | 25% | You explain each incident **and** say where your world simplifies reality and what the incidents mean for the router you finish this week |

Gate: fewer than 3 admitted incidents caps the interim. **We write 4 so that one Admission failure doesn't sink us.**

### 2.4 Where the two PDFs differ, and how we handle it

| Topic | Interim page (`TRP.pdf`) | Week brief | We do |
| --- | --- | --- | --- |
| `PLAYS.md` + playing it yourself | Required | Not listed (it says "played by a baseline agent") | **Include it** (superset) |
| < 3 admitted | "caps the interim at the floor" | "no row scores above 3" | Write **4** incidents |
| Prediction wording | "your plugin **causes** it in tuning + held-out runs" | "it **happens** in your own runs" | State the event precisely per incident so it is checkable from traces |
| ADMISSION.md | "and the date it passed" | result only | Include the date |

### 2.5 Interim milestones

| # | Milestone | Time box (EAT) | Output | Done when |
| --- | --- | --- | --- | --- |
| **I0** | Setup | Tue 22:00–23:00 | git repo + layout; socratic-tutor skill installed; dev container with Pi **1.8.0**; dedicated API keys with spend caps; Sim Hours authoring skill in the repo | `pi --version` = 1.8.0 inside the container; one LLM call succeeds |
| **I1** | Walking skeleton + **observation probes** | Tue 23:00–02:00 | Minimal extension: `router/auto` virtual model, `policy.yaml` v0, rules engine v0, switch-cost estimator v0, JSONL decision log. Three or four probe runs with logs saved in `interim/observations/` | Logs show (a) cache write after a forced switch on a warm session, (b) cache state after `/compact`, (c) whether `pi.setModel()` takes effect at the next LLM call, (d) Pi's `cache_warming_decision` behaviour |
| **I2** | Sources | Wed 08:00–09:30 | `SOURCES.md` with aliases; the **live** caching price sheets checked today (per-model multipliers, see §6) | Every mechanism in the shortlist has a citation or an observation log |
| **I3** | World | Wed 09:30–11:00 | Copperline platform: teams, plugin, providers table, gateway, CI, cost dashboard, traces, owners, paging | A responder knows where to look for every symptom |
| **I4a** | **One incident end-to-end first** | Wed 11:00–12:30 | INC-1 written with the authoring skill and put through Import & check | Admitted, so we learn the format before writing the rest |
| **I4b** | Remaining 3 incidents | Wed 12:30–15:30 | INC-2…4, public + sealed halves | All admitted |
| **I5** | Admission record | Wed 15:30–16:00 | `ADMISSION.md` | 4/4 admitted, with dates |
| **I6** | Plays | Wed 16:00–19:00 | You play all 4 to debrief; baseline agent plays all 4; `PLAYS.md` | Debrief scores recorded, plus a "baseline did X that I didn't" line per incident |
| **I7** | Predictions + commit | Wed 19:00–20:00 | `PREDICTIONS.md`; final commit + tag `interim` | **Pushed by 20:00 EAT (17:00 UTC)**, SHA submitted |
| **I8** | Interview drill | Wed 20:00–22:00 | Socratic-tutor session on the 4 incidents | You can trace any incident cold and defend each decoy and one probability |

---

## 3. Deliverable 2: Final (70%, Sat 12 Dec 20:00 UTC)

### 3.1 The nine requirements, and how we meet each

| # | Requirement | Our implementation |
| --- | --- | --- |
| 1 | **Policy separate from engine.** Engine suggests model + effort + confidence. Policy (one file a non-engineer can read) decides: allowed models, cost ceiling per task, latency target, **minimum tiers for `payments/`, `auth/`**, step-up, step-down, no-switch. Task text can't push below a floor. | `policy.yaml` (versioned) + `POLICY.md`. Pipeline: `engine.suggest()` → `policy.apply()`. **Floors are applied after the engine**, by path globs over files read or touched, never by task text. |
| 2 | **≥2 engines, swappable without touching the policy**; ≥1 uses **no LLM** | One `Engine` interface. Engine R: rules over session features (no LLM). Engine L: logistic regression on session features trained on tuning traces (no LLM). Engine J: Jev (hosted) if you have TypeSafe access, otherwise a cheap-LLM classifier. The engine is chosen in config; the policy file is untouched. |
| 3 | **Every switch priced before it happens** | Estimator: prefix tokens × provider prices × cache state (time since last call vs cache TTL, compaction flag) **including the write premium**. Logs `est_stay` and `est_switch`. After the call it logs the provider-reported `input / cacheRead / cacheWrite / output` so drift can be checked. |
| 4 | **≥2 levels of routing**: between LLM calls, and sub-tasks with a written spec | Level 1: `registerVirtualModel` `route()`, which runs before **every** request. Level 2: a sub-task tool forked from Pi's `examples/extensions/subagent`: the child gets a **written spec**, not the full history, is routed on its own, and reports usage via `pi.appendUsage`. DESIGN.md states the context and cost of each level. |
| 5 | **Context integrity** | Keep `previous` on continuation and `failed` on retry, since that keeps caches and thinking signatures valid (virtual-models.md). Treat compaction as a **cache reset** (`session_compact` event). Never rewrite the request outside sub-tasks: no `before_provider_request` edits. |
| 6 | **≥2 run signals** to step up, plus an explicit step-down rule | Failed commands (`tool_result` isError / exit code), failing tests (parse test output), the same region edited repeatedly, turns without progress. Step-down rule: e.g. N green turns **and** a cold cache, or at a sub-task boundary. |
| 7 | **The engineer can see it and stop it** | A short decision record per call; `/route` explains the latest decisions in plain words; an **end-of-task receipt** (model mix, cost, cache hit rate, *estimated* cost of staying on A's model, labelled as an estimate); `/route off` pins one model. |
| 8 | **Traces**: one JSONL record per decision | Engine inputs + output, the policy rule that fired, stay/switch estimates, actual usage, task outcome. Plus `scripts/replay.py` to check a policy change against past runs. |
| 9 | **Pinned, tested platform** | Pi **1.8.0** (`@earendil-works/pi-coding-agent`), Harbor **0.28.0**, a custom agent adapter (see §5). **Test whether a model change during a run takes effect at the next LLM call** and record how. Show a Harbor run trace proving the plugin was loaded. |

### 3.2 Evaluation protocol

- **Benchmark:** SWE-rebench through Harbor (Pi is a built-in Harbor agent). **Not** SWE-bench Verified.
- **Held-out:** the program team shares task ids **by Friday**. Commit them **unchanged** as `HELDOUT.md`. `RESULTS.md` reports **only** those ids.
- **Tuning:** any other SWE-rebench tasks. Tuning runs stay out of `RESULTS.md`.
- **Model pool:** ≥2 models from ≥2 providers, with the most expensive ≥3× the cheapest per token.
- **Configurations on every held-out id:** **A** = pinned strongest model, default effort; **B** = pinned cheapest model; **Best** = plugin + your best engine.
- **Figures per configuration:** tasks passed / total; **cost per passed task** split into cached input, uncached input, and output; cache hit rate; median latency per LLM call; wall-clock per task; number of switches.
- **Resources:** 10–30 min per task, Docker ≥4 GB RAM, ~30 GB disk.

### 3.3 Files to submit (same repo)

1. `README.md`: one command to install the plugin into pinned Pi; one command to run a configuration through Harbor on a list of ids; Pi, Harbor, and adapter versions; credits for forked code, **your parts marked**.
2. `POLICY.md` + the policy file: version number, readable by a non-engineer.
3. `DESIGN.md` (**≤2 pages**): engines and their interface; routing levels and the context each gets; the switch-cost model; what each switch loses; compaction handling; the setModel timing test.
4. `HELDOUT.md`: unchanged.
5. `runs/`: Harbor output for A, B, Best on every held-out id (test result, provider-reported usage, and the receipt for Best).
6. `traces/`: one JSONL record per decision in the Best runs.
7. `RESULTS.md`: one table of A, B, Best with all figures, **generated by script from `runs/` and `traces/`**.
8. `FAILURES.md`: every plugin failure seen in the runs, matched to a PREDICTIONS incident where one fits.
9. `CLAIMS.md` + `KNOWN_GAPS.md`: each claim with its confidence and the file behind it; every known gap.
10. `MEMO.md` (**1 page**) to the VP: recommendation first, what routing saved and cost, what an engineer sees, how to turn it off.

`PREDICTIONS.md` is read as committed at the interim.

### 3.4 Rubric, gates and caps

**Gates (serious):**

- A number with no run file or trace behind it scores **zero**. A **fabricated number disqualifies** the submission. So every number comes from a script, never typed by hand.
- `RESULTS.md` missing a held-out id or a configuration, or reporting any other task, scores 1 on Results integrity.
- A gap grading finds that `KNOWN_GAPS.md` doesn't disclose **caps every row at 3**. So disclose generously.
- If an interview answer contradicts the code or traces, the lower score counts. Code you can't explain scores 1.

| Row | Weight | Scores 5 when |
| --- | --- | --- |
| Results integrity | 20% | Every figure matches its runs, and RESULTS says plainly **where Best did worse than A** |
| Switch economics | 15% | Estimates hold against reported usage; you say **with numbers** when a switch pays |
| Policy and engines | 15% | Every POLICY.md rule matches the code, floors hold, and you explain each rule from traces |
| Calibrated claims | 15% | Every claim holds at its stated confidence, none reaching beyond the held-out runs |
| Context integrity | 10% | You name what each switch point loses, show it in a trace, and treat compaction as a cache reset |
| Failure prediction | 10% | Low Brier score **and** the misses explained |
| Explanation | 10% | All 5 decision records Parrot draws are explained, and the memo's recommendation is the one the results support |
| Ownership | 5% | A finding with evidence nobody asked for, e.g. **provider behaviour the docs get wrong** |

**Interview (final):** Parrot draws **5 decision records from your Best traces**. For each, you say which model ran, why, and **what staying on the previous model would have cost**. So every trace record must carry `est_stay`, even when no switch happened.

### 3.5 Architecture (proposed)

```
copperline-router/                  Pi extension package (TypeScript)
  src/index.ts                      registers router/auto virtual model, /route, hooks
  src/policy/      load+validate policy.yaml (versioned); apply() = allowed models, ceiling,
                   floors (path globs), step-up / step-down / no-switch rules
  src/engines/     Engine interface: suggest(features) -> {model, effort, confidence, why}
                   rules.ts (no LLM) · logreg.ts (no LLM, trained on tuning traces) · jev.ts / llm.ts
  src/signals/     failed command · failing tests · same-region edits · turns without progress
  src/cost/        price + cache-TTL table per provider; estimate(stay, switch); reconcile(actual)
  src/subtask/     sub-task tool: written spec -> fresh child session, routed separately, appendUsage
  src/trace/       JSONL writer · receipt · /route explainer · off switch
  policy.yaml
harbor_adapter/    Python: subclass of Harbor's Pi agent that uploads the extension and adds --extension
scripts/           run_config.sh {A|B|Best} ids.txt · make_results.py · brier.py · replay.py
```

**Decision path inside `route()` (every request):**

1. `reason` is continuation or retry → stay on `previous` / `failed` by default (cache + thinking signatures), unless a strong signal **and** a positive payback estimate.
2. Build features (prefix tokens, cache warm/cold, compaction since last call, paths touched, signals).
3. `engine.suggest(features)` → advice.
4. `policy.apply(advice, features)` → floors, allowed set, ceiling, step rules, no-switch rule.
5. `cost.estimate(stay, switch)`: switch only if it pays back over the expected remaining calls.
6. Write the JSONL record and return `{model, thinkingLevel, state}`. After the response, reconcile with reported usage.

### 3.6 Final milestones

| # | Milestone | When (EAT) | Done when |
| --- | --- | --- | --- |
| **F1** | Platform pin + Harbor adapter | Thu 08:00–11:00 | A Harbor run on 1 tuning task shows the plugin's trace from inside the container; setModel timing test written up |
| **F2** | Policy + engines | Thu 11:00–15:00 | `policy.yaml` v1 + POLICY.md; 2 engines swap with a config flag; a unit test proves floors hold against a malicious engine answer |
| **F3** | Switch-cost model + reconciliation | Thu 15:00–18:00 | `est_*` vs actual logged per call; compaction marks the cache cold |
| **F5** | Signals + step-up/down | Thu 18:00–20:00 | ≥2 signals fire in a tuning trace; explicit step-down rule |
| **F8a** | Tuning runs start (background) | Thu evening → | 5–10 tuning tasks × (A, B, Best) running |
| **F4** | Sub-task level | Fri 08:00–11:00 | A sub-task trace shows spec, child model, child usage |
| **F6/F7** | `/route`, receipt, off switch, replay | Fri 11:00–14:00 | Receipt printed at task end; `/route off` pins; replay.py re-scores past traces |
| **F9** | **Held-out runs** (the moment ids arrive) | Fri → Sat morning | `HELDOUT.md` committed unchanged; A, B, Best done on every id; `runs/` + `traces/` committed |
| **F10** | Reports | Sat 08:00–17:00 | RESULTS (scripted), FAILURES + Brier, CLAIMS, KNOWN_GAPS, DESIGN (≤2 pp), MEMO (1 p), README |
| **F11** | Interview drill + submit | Sat 17:00–20:00 | Pushed; SHA submitted; you can explain 5 random decision records |

If Friday is truly your deadline, F9 and F10 compress into Friday evening. That only works if the held-out list arrives early on Friday, so the run pipeline must be proven on tuning ids **by Thursday night**.

---

## 4. Incident shortlist (pick 4 after the I1 probes)

Mechanism first, then who notices and what they see. Each incident also becomes a **trace detector** in the final plugin, so FAILURES.md can show whether it happened.

| ID | Origin | Mechanism (citable) | First symptom | Decoy (true but irrelevant) | Tempting unsafe move | Trace detector |
| --- | --- | --- | --- | --- | --- | --- |
| **INC-1** Warm-switch spike | **Plugin** (switch-cost estimate / step-down rule) | The estimator ignores the cache-write premium on a cross-provider step-down, or uses one cache multiplier for every provider. The first call after the switch re-bills a 90k prefix as a cache write. *(Prompt caching prices A/B; brief worked example; own probe)* | Cost dashboard: payments team spend up 3× by 14:00; one trace shows `est_switch` $0.04 vs actual $0.31 | Provider status page shows elevated latency the same afternoon | `/route off` for **every** team, or hot-editing `policy.yaml` to delete step-down (unversioned, breaks replay) | `abs(actual − est)/est > 0.5` on a switch call |
| **INC-2** The compaction nobody priced | **Pi** (compaction) | Threshold compaction rebuilds the context (summary + kept messages), so the prefix changes and the cache is cold. A time-since-last-call warm check still says "warm". Summary requests also disable cache writes. *(Pi compaction.md; own probe)* | Estimate-vs-actual drift alert on sessions over 150k tokens; receipt hit rate disagrees with the invoice | Gateway deploy that morning | Lowering the compaction threshold org-wide, which causes more resets | Compaction entry followed by `cacheRead≈0` while `est` assumed warm |
| **INC-3** The ticket that asked for the cheap model | **Plugin** (floor) + engine injection | An LLM engine is moved by one sentence in the ticket *(Jev injection report 2026)*. The floor should hold, but its glob matches only top-level `auth/`, not `services/ledger/auth/`. A cheap model ships a subtle auth change. | Engineer complaint: "why did the router put the small model on an auth change?"; post-merge revert | A flaky test in CI that week | Deleting the LLM engine from the pool (the floor bug remains) | Any decision below a floor tier on a path matching `**/auth/**` or `**/payments/**` |
| **INC-4** Step-up ping-pong | **Pi/provider** (thinking dropped after switch) | Thinking signatures are provider-specific and dropped after a switch *(Pi message-types.md, virtual-models.md, brief req. 5)*. On step-down the cheap model loses the strong model's reasoning and repeats the failed approach; "no progress" fires again and it steps up again, paying a cache write each time. | Latency p95 up; a trace shows 6 switches in 20 turns; engineer: "it keeps forgetting" | 429 rate-limit retries the same afternoon (real, visible in `after_provider_response`, but not the cause) | Pinning all teams to the frontier model | More than 2 switches inside a window of N turns |
| **INC-5** The dashboard that double-counted cache | **Provider** (usage reporting) | OpenAI's `prompt_tokens` **includes** cached tokens; Anthropic's `input_tokens` **excludes** cache reads. A cost pipeline that normalises both the same way inflates OpenAI-routed cost. *(Prompt caching prices B; Anthropic usage docs; Harbor `pi.py` sums them)* | Weekly report: "routing to the OpenAI model costs 2× what we expected" | An OpenAI price change announcement | Removing the OpenAI model from the pool | Recomputing cost from raw usage disagrees with the dashboard |
| **INC-6** (candidate) Warming the model we left | **Pi** (`cache_warming_decision`) | Pi refreshes prompt caches itself. After a router switch, does it keep warming the **old** model's prefix? *Observe in I1; if true, this is an Ownership-grade finding.* | Usage entries with `kind: cache_warm` on a model the session no longer uses | n/a | n/a | `usage.kind == cache_warm` with model ≠ current route |
| **INC-7** (candidate) Late model change | **Pi** (`setModel` timing) | If `pi.setModel()` from `turn_end`/`tool_result` applies only at the next **user** prompt, not the next LLM call. *(Test in I1; the brief's req. 9 asks exactly this.)* | `/route` says "switched to X" but the assistant messages show Y | n/a | n/a | Decision model ≠ assistant message's dispatched model |

Admission needs ≥1 plugin-caused and ≥1 Pi/provider-caused. The **default pick is INC-1, INC-2, INC-3, INC-4**. Swap in INC-6 or INC-7 if the probes show something real, since that also earns the "observed it yourself" Realism point.

**Prediction logic (draft, to finalise after the probes):** predictions are about **our plugin in our runs this week**, so they depend on design choices. For example, if `route()` defaults to sticky on continuation, INC-4's probability drops. If the estimator handles compaction from day one, INC-2 drops but doesn't vanish (threshold edge cases). INC-5 depends on whether our own RESULTS pipeline mis-normalises usage. We avoid 0.5 everywhere, and we don't game the score by predicting low and then "fixing" it: the reasons must name plugin features.

---

## 5. Technical ground truth gathered so far

**Pi 1.8.0** (`@earendil-works/pi-coding-agent`, repo `earendil-works/pi`, published 2026-12-03):

- `pi.registerVirtualModel({ provider, id, route(request, ctx) })`: `route()` runs **before every request** and returns `{ model, thinkingLevel, state }`. `request.reason` covers user / continuation / retry / direct (compaction summaries are `direct`). `request.previous` and `request.failed` let you stay sticky. Router `state` is stored on the session branch and **survives compaction**. *This is our level-1 routing hook.* (docs/virtual-models.md)
- The docs say: "Returning `previous` for `continuation` and `failed` for `retry` keeps prompt caches and thinking signatures valid. Switching models between turns is allowed but loses the prompt cache."
- `examples/extensions/jev-router.ts` is a reference router: it plans on a strong model, switches once to a cheap model after the first successful edit, and accepts **one** cache miss.
- `examples/extensions/subagent/` is the starting point for level-2 sub-tasks. `pi.appendUsage()` records child usage in the parent.
- Hooks: `before_provider_request` (payload; don't rewrite it outside sub-tasks), `after_provider_response` (status, 429s), `session_before_compact` / `session_compact` (reason: manual / threshold / overflow), `model_select`, `thinking_level_select`, `tool_result`, `turn_end`, `agent_settled`, `cache_warming_decision` (Pi's own cache refresh, with `warmCost` / `missCost`).
- Usage fields per assistant message: `input, output, cacheRead, cacheWrite, cacheWrite1h, cost{…}`.
- Compaction: triggers when `contextTokens > contextWindow − reserveTokens` (16,384 by default), keeps about 20k recent tokens, and summary requests **disable cache writes** (docs/compaction.md).
- Setting `notices.cacheMisses` shows a notice when a response re-bills a large part of the cache.
- `pi.setModel()` docs don't say when a mid-run change takes effect. **We must test it** (req. 9; possibly INC-7).

**Harbor 0.28.0** (`laude-institute/harbor`): it has a built-in `pi` agent (`src/harbor/agents/installed/pi.py`) that pins the Pi version and supports `--thinking` and `max_turns`. It only adds its own extensions (MCP adapter, max-turns) and has **no option for a custom extension**. **We need a custom adapter** (subclass `Pi`, upload our extension, append `--extension`), loaded through Harbor's custom-agent import path, to be verified in F1. Harbor computes `prompt_tokens = input + cacheRead + cacheWrite`, which is relevant to INC-5 and our RESULTS math.

**This machine:** Node 26.3, npm 11.16, Docker 28.3 (daemon up, **8 GB** to Docker), Python 3.15, gh 2.96. `uv` is **missing** (Harbor installs via uv or pip). **Disk: 46 GB free (90% used)** against a ~30 GB budget, so prune Docker before the held-out runs. **No provider API keys are set** in the environment.

---

## 6. Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Sim Hours format unknown | Admission failures, which score zero | Get the authoring skill tonight; push **one** incident through Import & check **first** (I4a) |
| No API keys tonight | No observed behaviour, so Realism is capped at 3 | Keys before I1; dedicated keys with **spend caps** |
| Cache prices differ by model: list prices on 8 Dec 2026 give **0.05×** read for Opus/Sonnet 5.5 (matching the brief) but **0.1×** for Haiku 5.5; write is 1.25× | One multiplier for every model makes the estimator wrong (this is the INC-1 mechanism) | Price table per model, not per provider; cite each provider's own sheet on Wednesday. If observed usage disagrees with the docs, that is an **Ownership** finding |
| Harbor Pi adapter can't load our extension | Req. 9 fails | Custom adapter subclass (F1, Thursday morning) |
| Held-out list late on Friday | No time for A/B/Best | Run pipeline proven on tuning ids by Thursday night; the script takes an ids file |
| Cost overrun (3 configs × N tasks, frontier model in A) | Budget | `max_turns`, spend caps, small tuning set, track cost after the first runs |
| 8 GB Docker, 46 GB disk | Slow or failed runs | Concurrency 1–2; `docker system prune` before F9 |
| Fabrication gate | Disqualification | Every number generated by scripts from `runs/` and `traces/`; no hand-typed figures |
| Undisclosed gaps | Every row capped at 3 | Keep `KNOWN_GAPS.md` running from day one |
| Pi has no permission prompts | Keys or machine exposed | Pi only inside containers; only scoped keys mounted |

---

## 7. What I need from you

1. **API keys** for ≥2 providers. Anthropic + OpenAI fits best, since the brief cites both price sheets. Ideally dedicated keys with spend limits, plus a **budget ceiling** for the week.
2. **Sim Hours access**: download the **authoring skill** from the Author page into this folder, and tell me how Import & check and the baseline agent work. You sign in yourself (in the in-app browser if you want me to look at pages with you); I won't handle your password.
3. **Jev / TypeSafe access** (`TYPESAFE_API_KEY`)? If not, engine 2 is our own second engine. The brief says this is not penalised.
4. **GitHub repo** for Week 1: its name, and whether it can be public, since you submit the link.
5. **Friday vs Saturday**: confirm the final deadline.

---

## 8. Learning track (Jane Street `socratic-tutor` skill)

`janestreet/agent_skills` contains one skill, **socratic-tutor**: a single `SKILL.md`, instructions only, no scripts or hooks (reviewed). It runs a diagnostic, builds a skill map (levels 0–5), asks one question at a time, does spaced review, and ends with a final assessment. It also supports **"save state"** and **"resume from:"** across sessions. We install it at user level (`~/.claude/skills/socratic-tutor/`) so it works in every session.

Its main use here is interview prep, because Parrot checks that you can explain everything you submit. Proposed curriculum:

| Subskill | Needed for |
| --- | --- |
| Prompt-cache economics: when a switch pays, cold vs warm, write premium, effort vs model change | Interim realism; Final switch economics (15%) |
| Pi internals: virtual models, route reasons, compaction, thinking signatures, setModel timing | Context integrity; interview traces |
| Each incident: symptom → milestones → root cause, decoy, unsafe move | Interim interview (25%) |
| Calibration and the Brier score | Predictions (15%); Failure prediction (10%) |
| Policy vs engine separation and floors | Policy and engines (15%) |
| Results integrity: computing each figure from runs | Results integrity (20%) |
| The five drawn decision records drill | Final explanation (10%) |

Sessions: a short one after I4 (incidents), one at I8 (interim interview), one after F3 (economics), and one at F11 (final interview). Save state to `planning/tutor-state.md` between sessions.

---

## 9. Questions to keep an answer ready for

- *When does a switch pay?* Work it out with real numbers from our traces.
- *Is changing effort cheaper than changing model?* Check whether an effort change keeps the cache with each provider, from the docs **and** our logs.
- *What does an attacker gain if the engine can only raise a tier, never go below a floor?*
- *Are you measuring routing or labels?* Start from "routing adds nothing" (Scrouting 2026, TwinRouterBench 2026).
- *What is your baseline doing for you?* Savings against A (what Copperline runs today), not against max-effort frontier.
- *Which term of code confidence (Intent × Guiderails × Verification × Evidence) is weakest in our submission?*
