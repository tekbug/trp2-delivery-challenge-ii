# The final: plan from the interim to submission

Written Wed 9 Dec 2026, 23:50 EAT, after the interim (graded 60, the highest grade).
The final is due **Sat 12 Dec, 20:00 UTC (23:00 EAT)** and is 70% of the week. It is graded from the repository and an interview with Parrot, who draws five decision records from our Best traces.

This file supersedes §3.6 of `ROADMAP.md`, which was written before the interim. The requirements and rubric in `ROADMAP.md` §3.1–3.4 still hold.

## 1. Where we stand

| Requirement | Status | What is missing |
|---|---|---|
| 1. Policy separate from engine | `policy.yaml` v0.1.0, `applyPolicy()` after `engine.suggest()` | The real model pool (v0.1.0 lists only local Flint); `POLICY.md` |
| 2. Two engines, swappable; one with no LLM | Rules engine (no LLM) behind the `Engine` interface | A second engine |
| 3. Every switch priced first | `cost.ts`: stay and switch estimates, warm/cold cache, break-even | Per-provider cache rules (Anthropic explicit; OpenRouter free models, probably no cache); Haiku's price step above 100K prompt tokens |
| 4. Two levels of routing | Level 1, per call (virtual model `router/auto`) | Level 2: sub-tasks with a written spec |
| 5. Context integrity | Compaction treated as a cache reset (`session_compact`); OBS-5 and OBS-6 observed | Showing it in a trace from a real run |
| 6. Run signals | Failed commands, failing tests, same-region edits, turns without progress; step-down rule | Seeing them fire in a tuning trace |
| 7. See it and stop it | `/route`, `/route off`, receipt at shutdown | Wording check; the receipt's "cost of staying on Opus" figure |
| 8. Traces | One JSONL record per decision | `outcome` filled in from the Harbor result |
| 9. Pinned platform | Pi 1.8.0 pinned in `docker/pi-dev`; the setModel timing test is done (OBS-5) | **Harbor is not installed**, and there is no adapter yet; a Harbor run trace showing the plugin loaded |

Nothing of the evaluation exists yet: no Harbor, no runs, no results scripts. **The Harbor pipeline is the critical path.** Everything we report comes out of it, and the held-out list arrives on Friday.

## 2. Model pool and API keys

### 2.1 What the free tiers actually give us

Checked on 9 Dec against each provider's own pages.

| Provider | Free models we could use | Binding limit | Catch | Pi support |
|---|---|---|---|---|
| **OpenRouter** | 12 `:free` models with tool use, including **`recursive/flint-v1.1:free`** (Flint 1.1, the same model as our local 2-bit copy, hosted, 262K context), Nemotron 3 Ultra 550B, Gemma 4 31B | **50 requests a day** with less than 10 credits bought; **1,000 a day** once 10 credits are bought; 20 a minute either way. Per UTC day | 50 a day doesn't cover one SWE-rebench task in one configuration. Flint has no paid variant to fall back on | Built in: `OPENROUTER_API_KEY`. Pi lists the key's models with their prices |
| **OpenCode Zen** | Free chat models exist, but "free-tier chat models require OpenCode": not usable from Pi. **`jev-1.13-free`** (TypeSafe's Jev decision model) is listed for Pi's `opencode` provider, "for a limited time" | Not stated | Account needed; billing details likely. Some free models keep data or train on it | Built in: `OPENCODE_API_KEY` |
| **Google Gemini** | Free tier per project. Flash/Pro limits are shown only in AI Studio. **Gemini Decision 1: 200 RPM, 10,000 a day** | Per project; resets at midnight Pacific | Unpaid use trains on prompts, and humans may review them | Built in: `GEMINI_API_KEY` |
| **Groq** | gpt-oss-120b and similar | **200K tokens a day** | One agent task can read more than 1M input tokens, so this is useless for SWE-rebench | Built in: `GROQ_API_KEY` |

Conclusion: **OpenRouter is the free tier that matters, and only once 10 credits (about $10) are bought.** The credit isn't spent by free-model calls. It only lifts the daily cap, and it also unlocks OpenRouter's paid models if we need a fallback.

### 2.2 Proposed pool (policy v1.0.0)

| Tier | Model | Provider | $ per 1M tokens: input / cache read / cache write (5 min) / output | Role |
|---|---|---|---|---|
| 3 | Claude Opus 5.5 | Anthropic, direct | 4.00 / 0.20 / 5.00 / 20.00 | **Config A**; floors for `payments/` and `auth/` |
| 1 | Claude Haiku 5.5 | Anthropic, direct | 0.10 / 0.01 / 0.125 / 0.50 (**×5 when the prompt is over 100K tokens**) | Best's workhorse: cheap and reliable, with cache usage reported |
| 0 | Flint 1.1 | OpenRouter, free | 0 / – / – / 0 | **Config B** (the cheapest in the pool); cheap moments and sub-tasks in Best |

- This meets the brief: three models from two providers. The most expensive (Opus) costs 40× the cheapest paid model per token, and infinitely more than the free one.
- Prices come from OpenRouter's `/api/v1/models` on 9 Dec. Before they go into `prices.json`, check them against Anthropic's price sheet and cite it.
- Sonnet 5.5 is left out: at half of Opus's price it adds a switch option without changing the economics, and every extra option is one more thing to explain in the interview.
- Local Flint (Docker Model Runner) stays out of the evaluated pool. A 2-bit 40B model on this laptop would take hours per task, and it competes for the memory the task containers need. It stays useful for probes (OBS-7 and OBS-8), and **"hosted Flint vs our local 2-bit Flint on the same prompts" is a candidate for the Ownership row.**

### 2.3 Using the Anthropic key efficiently

The Anthropic key pays for every Opus and Haiku call. Rules:

1. **Hard spend limit** on the key's workspace in the Anthropic console, set by you before the first run. Use a separate key for the evaluation, so dev spend and eval spend show separately.
2. **Develop against no API at all** (unit tests with mocked usage) or against free Flint. Real Anthropic calls go only to:
   - one short cache check on Haiku;
   - the tuning runs (at most 5 tasks);
   - the held-out runs of A and Best.
3. **Check prompt caching on the first call pair.** By the second call of a run, `cache_read_input_tokens` must be above 0. If it isn't, stop and fix it before spending more.
4. **Never run a (task, configuration) pair twice.** The runner skips pairs that already have a result, and failed infrastructure runs are retried by hand, not in a loop.
5. **The policy's per-task ceiling ($2) caps Best.** A is pinned and has no ceiling, so its cost is what the budget must cover.
6. **Measure after the first tuning task, then re-plan.** Every number below is an assumption until then.

**Rough budget,** assuming per task about 50 calls, a 40K-token average prefix, 90% of it read from cache, and 1K output tokens per call:

| Item | Per task | For N held-out tasks |
|---|---|---|
| A, Opus pinned | about $2.40 (cache reads $0.36, cache writes $1.00, output $1.00) | about $2.40 × N |
| Best, mostly Haiku/Flint, Opus on floors and step-ups | about $0.30–1.00 | about $0.65 × N |
| B, free Flint | $0 | $0 (about 60 requests a task against the 1,000-a-day cap) |
| Tuning: 5 tasks × A and Best, plus the cache check | — | about $20 |

For N = 15, that is about $36 (A) + $10 (Best) + $20 (tuning) ≈ **$65**, plus a margin for retries.

**Free-quota budget:** B needs about 60 × N requests, and Best's Flint calls perhaps 30 × N. For N = 15 that is about 1,350 requests, so 2 days at 1,000 a day (Friday and Saturday). It is not possible at 50 a day.

### 2.4 Keys and security (unchanged rules, new keys)

- Keys live only in the gitignored `.env`: `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, and `OPENCODE_API_KEY` if we use free Jev.
- `scripts/pi-dev.sh` whitelists keys by name. Add `OPENROUTER_API_KEY` and `OPENCODE_API_KEY` there, and pass the same names (and only them) into Harbor's task containers.
- Give the OpenRouter key a credit limit in OpenRouter's settings. Free models then can't spend money even if a model id is wrong.
- Never mount the host's `~/.pi/agent`. Pi only runs in containers.

## 3. Engines

| Engine | What it is | LLM? | Status |
|---|---|---|---|
| `rules` | Session features → tier, effort, confidence | No | Done; the default Best |
| `jev` | TypeSafe's Jev decision model through `ctx.modelRegistry.classify()`: state = session features, question = pick a tier | Hosted decision model | To build, starting from Pi's `jev-router.ts` example (credited in the README). Free through OpenCode (`jev-1.13-free`) if that works from Pi; otherwise Gemini Decision 1 or a paid Jev |
| `logreg` (stretch) | Logistic regression on tuning-trace features (TwinRouterBench's result) | No | Only if we have traces from at least 5 tuning tasks by Friday noon; otherwise it goes in `KNOWN_GAPS.md` |

Both engines answer through the same `Engine.suggest()`, and the policy is applied after either one. One unit test swaps the engines with no policy change. Another proves that a hostile engine answer ("tier 0 for `payments/`") is raised back to the floor. That second test also answers the brief's injection question: an attacker who moves Jev can make us spend more, never less than the floor.

**Which is Best** is decided on tuning tasks, not on held-out ones. Default: `rules`.

## 4. Schedule (EAT)

| When | Milestone | Done when |
|---|---|---|
| **Thu 08:00–10:00** | **K: keys and pool.** Your keys go into `.env`; whitelist updated; `policy.yaml` v1.0.0 and `prices.json` with the pool above; Haiku cache check (2 calls) | `cache_read_input_tokens` > 0 on the second Haiku call; free Flint answers through Pi |
| **Thu 10:00–15:00** | **H: Harbor pipeline (critical path).** Install `uv` and Harbor (pin the version); find the Pi agent adapter; load our plugin in its container; one tuning task on B (free) end to end | `runs/<task>/B/` has the test result and the reported usage; a trace line from inside Harbor shows the plugin loaded |
| Thu 15:00–19:00 | **E: second engine, and cost per provider.** `jev` engine; swap and floor tests; per-provider cache rules and Haiku's price step in `cost.ts` | Unit tests pass; the engine is chosen by config only |
| Thu 19:00 → night | **T: tuning runs** (background): 3–5 tasks × A, B, Best | Measured cost per task, which replaces §2.3's assumptions |
| **Fri 08:00–12:00** | **S: sub-tasks.** Fork Pi's sub-agent example: a written spec, a child session routed on its own, its usage counted | One trace shows the spec, the child's model and the child's usage |
| Fri 12:00–15:00 | **R: report scripts.** `make_results.py` (every figure from `runs/` and `traces/`), `brier.py`, and the receipt's "cost of staying on Opus" | The scripts reproduce the tuning numbers |
| **Fri, as soon as the list arrives** | **HO: held-out runs.** Commit `HELDOUT.md` unchanged; run task-major (A, B and Best for each id in turn, 2 tasks in parallel) | Every id has all three configurations in `runs/`, and Best's traces are in `traces/` |
| Sat 08:00–18:00 | **W: write-up.** RESULTS (scripted), FAILURES (+ Brier against PREDICTIONS), CLAIMS, KNOWN_GAPS, DESIGN (≤ 2 pages), POLICY.md, README, MEMO (1 page) | Every number traces to a file |
| Sat 18:00–21:00 | **D: interview drill.** Draw 5 random Best decision records and explain each: model, why, and what staying would have cost | All 5 can be explained from the trace alone |
| **Sat 21:00–22:30** | **Submit:** push, and submit the commit SHA | Before 23:00 EAT |

Time check: a task takes 10–30 minutes. Three configurations × N tasks at 2 in parallel takes about 30 min × N, which is about 7.5 hours for N = 15. **If the list arrives after Friday noon, held-out runs go through the night and W is squeezed.** That is why H must work on Thursday.

## 5. What will fail, and what will not

**Likely to hold:**
- **Floors and the policy/engine split.** They are in code already, and a hostile-engine test pins them.
- **Context integrity.** We never rewrite requests outside sub-tasks, compaction resets the cache, and OBS-5 and OBS-6 are documented with evidence.
- **The setModel timing answer.** OBS-5 shows it takes effect at the next call, and records how we tested it.

**At risk, and what we do about it:**

| Risk | Effect on the grade | Mitigation |
|---|---|---|
| Harbor + Pi adapter takes longer than a day | No runs means no results: most rows fail | Start Thursday morning; prove it on a free B run first; nothing else blocks it |
| Free quota runs out, or the free Flint provider returns 429s | B or Best tasks fail for infrastructure reasons | 10 OpenRouter credits for 1,000 a day; at most one B task at a time; record each 429; disclose in `KNOWN_GAPS.md` |
| The held-out list comes late on Friday | An id or configuration is missing: Results integrity scores 1 | Task-major order, so finished ids are complete; the runner is resumable; RESULTS says exactly what ran |
| Estimates drift from reported usage | Switch economics capped at 3 | Per-provider cache rules; Haiku's price step above 100K; reconcile every call in the trace |
| Free Jev disappears ("limited time") | Second engine missing | Gemini Decision 1 (free) or a paid Jev; the interface doesn't change |
| Best does worse than A on success | Not a failure in itself | RESULTS says so plainly: the rubric's 5 asks for exactly that |
| Over-claiming | Calibrated claims capped | Every claim in `CLAIMS.md` names a file and a confidence; nothing beyond the held-out runs |

## 6. Decisions only you can make

1. **Buy about $10 of OpenRouter credit**: recommended. It lifts the free-model cap from 50 to 1,000 requests a day. Without it, B can't run on free Flint, and B would have to move to Haiku 5.5, with Flint dropped from the pool.
2. **The Anthropic budget**: the number we set as the spend limit. The plan above needs about $65 for 15 held-out tasks; we re-plan after the first tuning task.
3. **An OpenCode account**: optional, only for free Jev. If not, the `jev` engine uses Gemini Decision 1 on the free Gemini key.

## Sources

- OpenRouter, API limits: <https://openrouter.ai/docs/api/reference/limits> (read 9 Dec 2026)
- OpenRouter, prompt caching (usage reports `prompt_tokens_details.cached_tokens`): <https://openrouter.ai/docs/guides/best-practices/prompt-caching>
- OpenRouter model list and prices: <https://openrouter.ai/api/v1/models> (9 Dec 2026)
- OpenCode Zen: <https://opencode.ai/docs/zen>
- Gemini API rate limits: <https://aistudio.google.com/docs/rate-limits>; terms for unpaid use: <https://aistudio.google.com/docs/terms>
- Groq rate limits: <https://console.groq.com/docs/rate-limits>
- Pi 1.8.0, `docs/providers.md` and `docs/models.md` (decision models), read from the pinned image
