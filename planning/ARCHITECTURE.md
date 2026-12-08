# Architecture proposal (v0, for agreement before we build)

Tue 8 Dec 2026, 22:20 EAT. This replaces §7 of ROADMAP.md ("what I need") and fixes the model pool.

---

## 1. Your proposal, checked against the facts

| Piece | Verdict | Evidence |
| --- | --- | --- |
| Run Pi locally in Docker | ✅ Yes, required anyway | The brief says "Run Pi in a container". Harbor also runs Pi inside each task container. |
| Local models via Docker Model Runner | ✅ Yes, with **one** model, not two | Docker Model Runner v0.1.39 is running here (llama.cpp, Metal). It serves an OpenAI-compatible API on the host at `localhost:12434/engines/v1` and inside containers at `model-runner.docker.internal`. Pi accepts any OpenAI-compatible endpoint through `models.json`. |
| `hf.co/RecursiveSI/flint-v1.1` as written | ❌ Won't run | That repo holds only the **79.6 GB BF16** safetensors plus an SGLang kit for B300/H200 GPUs. Docker Model Runner needs **GGUF**. |
| Flint via a GGUF build | ✅ One quant fits | Flint 1.1 is a 39.8B MoE with **2.5B active parameters**, so it is fast once loaded. It supports tool calls. Q4_K_M is 23.4 GB, which is too big. `unsloth/flint-v1.1-GGUF:UD-IQ2_XXS` is **11.9 GB** and `anik-jha/...REAP50-Q3_K_XL` is **10.2 GB**, both workable. |
| Two local models at once | ⚠️ Not on this machine | M4 Pro, **24 GB unified memory**. macOS takes about 5 GB and the Docker VM 8 GB (each SWE-rebench task needs ≥4 GB), leaving about 11 GB for model weights **plus** KV cache. Two models means Docker Model Runner unloads and reloads on every switch, which adds seconds of load time and a full re-prefill. |
| Claude **Pro** subscription inside Pi | ❌ Not allowed | Pi 1.8.0 lists no Anthropic sign-in. Anthropic's Claude Code legal page says subscription sign-in is "designed to support ordinary use of Claude Code and other native Anthropic applications", and that developers should use API keys. A Pro token inside Pi breaks the terms and puts your account at risk. **Pro still powers *me* (Claude Code) while we build.** |
| Google subscription (Gemini 4 **Neon**) inside Pi | ❌ No path | Pi removed its Google Gemini CLI and Antigravity sign-ins (CHANGELOG). The **Gemini API with an AI Studio key** works. Free-tier models and limits need checking. |
| "Calling the tools while they run from docker model" | ℹ️ Clarification | Tools always run **where Pi runs** (the task container). The model only *returns* tool calls. Docker Model Runner just serves tokens. |

**Bottom line:** the local tier works, but the cloud tier must be **pay-per-use API keys**, not subscriptions. We can keep that cheap.

---

## 2. Proposed model pool (4 models, 3 providers)

List prices per 1M tokens, from OpenRouter's `/api/v1/models` on 8 Dec 2026. We'll re-check against each provider's own price sheet and cite that.

| Tier | Model | Provider | Input | Output | Cache read | Cache write | Role |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **T0 local** | Flint 1.1 GGUF (~10–12 GB quant) | Docker Model Runner (self-hosted) | $0 paid | $0 | KV prefix reuse | n/a | **Config B** (cheapest); the cost of a switch here is **latency**, not money |
| **T1 small** | Claude Haiku 5.5 | Anthropic API | 0.10 | 0.50 | 0.01 (0.1×) | 0.125 (1.25×) | Routine edits, sub-tasks |
| **T2 mid** | Gemini 4 Neon | Google Gemini API | 3.00 | 15.00 | 0.15 (0.05×, implicit) | ~0 | Second provider with **implicit** caching (different cache economics) |
| **T3 large** | Claude Opus 5.5 | Anthropic API | 4.00 | 20.00 | 0.20 (**0.05×**) | 5.00 (1.25×) | **Config A** (strongest); floors for `payments/` and `auth/` |

- This meets the brief: ≥2 providers, and the price spread is far beyond 3× (Opus/Haiku = 40×).
- It **confirms the brief's 0.05× cache-read figure** for the 5.5 frontier models. My earlier doubt in ROADMAP §6 came from older pricing, and is fixed there.
- **Budget (rough, measure on the first tuning task):** about $0.10/task on Haiku 5.5, about $1–3/task on Opus 5.5. For ~20 held-out tasks plus tuning that is roughly **$60–100 for the week**, with hard spend caps on both keys.
- **$0 variant:** local Flint plus whatever the Gemini free tier allows. It is allowed by the brief, but free-tier rate limits make Config A on every held-out task risky, and the "strongest model" becomes a weak one.

---

## 3. Runtime topology

```
macOS host (M4 Pro, 24 GB)
│
├── Docker Model Runner  (host-native llama.cpp on Metal; outside the VM)
│     flint-v1.1 quant ── OpenAI-compatible: localhost:12434/engines/v1
│                         from containers:   model-runner.docker.internal/engines/v1
│
├── Harbor 0.28 CLI (host Python venv) ── orchestrates jobs, collects runs/
│
└── Docker Desktop VM (8 GB)
      ├── pi-dev container      Pi 1.8.0 + our extension (repo mounted), for dev and probes
      └── Harbor task containers (one per SWE-rebench task, max 2 at a time)
            Pi 1.8.0 installed by our adapter + copperline-router extension
            env: ANTHROPIC_API_KEY / GEMINI_API_KEY (scoped, capped keys only)
                         │
                         ├──► api.anthropic.com   (Haiku 5.5, Opus 5.5)
                         ├──► Gemini API          (Gemini 4 Neon)
                         └──► model-runner.docker.internal (Flint, local)
```

**No gateway in our real setup.** Pi talks to each provider directly, so cache accounting is exactly what each provider reports. The Copperline *world* can still have a gateway. Keys only reach containers through an env-file, never your shell profile.

---

## 4. The plugin: `copperline-router` (Pi extension, TypeScript)

### 4.1 Design principles (where the efficiency comes from)

1. **The hot path is pure and local.** `route()` runs before *every* LLM call, so it makes **no network calls**, doesn't rescan the transcript, and does O(1) work on incrementally maintained state. Target: under 1 ms per decision.
2. **Decide at cold moments.** The cheapest times to switch, in order: sub-task start (cold by construction), right after a compaction (cache reset), after an idle gap longer than the cache TTL, then a new user prompt. Mid-turn continuation is warm, so we switch there only on strong signals **with** a positive payback estimate.
3. **Use the cheaper lever first.** Change effort before changing model, *where the provider keeps the cache* (to verify per provider in the docs **and** our logs).
4. **Hysteresis.** Minimum turns between switches, a cap on switches per task, and step-down only at a cold moment. This prevents ping-pong (INC-4).
5. **Never touch the payload.** No `before_provider_request` rewrites. That keeps caches intact and scores on context integrity.
6. **Deterministic engines.** Both default engines use no LLM, so **replaying traces under a new policy gives exactly what the new policy would have done** (requirement 8).
7. **One trace record per decision**, written once when the response arrives, with buffered I/O.

### 4.2 Components

```
src/
  index.ts          registers router/auto (registerVirtualModel), /route, flags, hooks
  state.ts          SessionState: incremental, fed by hooks (never recomputed)
  features.ts       SessionState -> fixed feature vector
  engines/
    types.ts        interface Engine { suggest(f): Advice{tier, effort, confidence, why[]} }
    rules.ts        E1: hand-written thresholds (no LLM)
    logreg.ts       E2: logistic regression, weights.json trained offline on tuning traces (no LLM)
  policy/
    load.ts         policy.yaml -> validated, versioned, compiled rules (each with an ID)
    apply.ts        advice -> decision; floors applied AFTER the engine; records which rule fired
  cost/
    prices.ts       per-model prices, cache TTL, min cacheable tokens; local latency profile
    estimate.ts     stay vs switch, in $ and seconds, plus break-even calls
    reconcile.ts    estimate vs provider-reported usage -> drift
  signals.ts        failed command, failing tests, same-region edits, turns without progress
  subtask/          delegate tool: written spec -> fresh child session, routed cold, appendUsage
  trace.ts          JSONL writer, receipt, /route explainer, off switch
policy.yaml         readable by a non-engineer; version number; rule IDs + plain-English text
```

**Engine selection is not in the policy file.** It comes from a flag or env var (`--router-engine rules|logreg`), so engines swap "without touching the policy" (requirement 2).

### 4.3 Hooks that feed `SessionState` (all cheap)

| Pi event | Updates |
| --- | --- |
| `tool_call` | paths read and edited (for floors), edit regions |
| `tool_result` / `tool_execution_end` | failed commands, test failures (parsed), progress markers |
| `message_end` / `turn_end` | reported usage (input, cacheRead, cacheWrite, output), latency, prefix size, last-call time per model |
| `session_compact` | **marks the cache cold** (compaction = cache reset) |
| `model_select` / `thinking_level_select` | manual overrides; turning routing off |
| `cache_warming_decision` | logs Pi's own cache refreshes (possible INC-6) |

### 4.4 Decision flow inside `route(request)`

```
routing off?                         -> pinned model                     [OFF]
reason = retry                       -> failed model, unless overload/overflow -> policy fallback
reason = direct (compaction summary) -> policy.summary_model (cheap; Pi disables cache writes here)
reason = continuation (tool follow-up, cache warm)
      -> stay, unless a step-up signal fires AND the switch pays back within the horizon
reason = user (new prompt)
      -> features -> engine.suggest() -> policy.apply()   floors, allowed set, ceiling, step rules
      -> cost.estimate(stay, candidate)                    $ and seconds, break-even calls
      -> no-switch rule if break-even > expected remaining calls
return { model, thinkingLevel, state }   + hold the trace record until the response arrives
```

### 4.5 Switch-cost model (this carries 15% of the final grade)

For cloud model *m* (prices in, out, cr = cache read, cw = cache write), cached prefix *P*, new tokens *n*, expected output *o*:

- **stay, warm:** `P·cr + n·cw + o·out`
- **stay, cold** (TTL passed or compacted): `(P+n)·cw + o·out`. For Gemini's implicit cache, use `(P+n)·in`.
- **switch to m′:** `(P+n)·cw′ + o·out′` (the new model always starts cold)
- **break-even:** the number of later calls *k* at which `switch + k·warm(m′) < stay + k·warm(m)`. A switch is allowed only if *k* ≤ the expected remaining calls.
- **local T0:** $0, priced in **seconds**: `load (if not resident) + (P+n)/prefill_rate + o/decode_rate` when cold, and `n/prefill_rate + o/decode_rate` when warm. These rates are measured on this Mac, and they feed the policy's latency target.
- **Warm means:** the same physical model served the last call, the time since that call is under its TTL (Anthropic 5 min by default), there has been no compaction since, and (for local) the slot hasn't been evicted.

Each decision logs `est_stay`, `est_switch` and break-even. After the response, it logs actual usage and drift. That also answers Parrot's final-interview question, "what would staying have cost?", for **every** record, including calls where nothing switched.

### 4.6 Level 2: sub-tasks

A `delegate` tool, forked from Pi's `examples/extensions/subagent`. The parent writes a **spec** with these fields:

- goal
- files and line ranges
- known facts
- constraints
- acceptance command
- output format

The child is a fresh Pi session that receives *only* the spec (about 1–3k tokens instead of the full history). It starts cold, so the switch is free, and the policy routes it to the lowest tier its floors allow. It returns a summary and a diff, and its usage is recorded through `pi.appendUsage`.

### 4.7 Trace record (one JSONL line per decision)

```json
{"v":1,"task":"…","session":"…","call":17,"level":"call","reason":"user",
 "features":{"prefix_tok":48210,"cache":"warm","since_last_s":12,"fail_cmds":2,"failing_tests":1,"paths":["src/auth/…"]},
 "engine":{"name":"rules","advice":{"tier":"small","effort":"low","confidence":0.71,"why":["no failures in 4 turns"]}},
 "policy":{"version":"1.0.0","fired":["FLOOR-AUTH","NO-SWITCH-WARM"],"decision":{"model":"anthropic/claude-opus-5.5","effort":"medium"}},
 "estimate":{"stay":{"usd":0.0121,"s":4.1},"switch":{"to":"anthropic/claude-haiku-5.5","usd":0.0067,"s":3.0},"breakeven_calls":0.9},
 "actual":{"input":812,"cacheRead":48210,"cacheWrite":812,"output":402,"usd":0.0177,"latency_s":4.4},
 "drift":0.04}
```

The task outcome (pass or fail from Harbor's verifier) is joined afterwards by `scripts/join_outcomes.py`.

---

## 5. Evaluation pipeline

- **Adapter:** `harbor_adapter/copperline_pi.py` subclasses Harbor's `Pi` agent. It uploads the extension and `policy.yaml`, adds `--extension …`, and runs `--model router/auto`. **A and B use the stock Pi adapter** with a pinned model, which is what Copperline runs today, so there's no confound.
- **Lanes** (the VM fits 2 task containers):
  - Lane 1: **A** (cloud only).
  - Lane 2: **B, then Best** (both use the single local llama.cpp server). Running them concurrently would distort the **median latency per call** figure.
- **Runner:** `scripts/run.sh {A|B|Best} ids.txt` writes `runs/<config>/<task>/`. It is resumable and skips tasks already done.
- **Numbers:** `make_results.py` computes every figure from `runs/` and `traces/` and writes RESULTS.md. Nothing is typed by hand (this protects against the fabrication gate). `brier.py` scores PREDICTIONS against FAILURES. `replay.py` runs a new policy over old traces. `train_logreg.py` trains E2.
- **Time risk:** lane 2 is the bottleneck, because local Flint runs B and also part of Best. We measure Flint's speed tonight. If it is too slow for N held-out tasks, we decide by **Thursday** whether to keep T0 in the held-out pool.

---

## 6. What this gives the interim (big win)

The local tier gives us **mechanisms we can observe tonight, with no API keys**. That is the Realism-5 condition ("at least one incident rests on behaviour you observed yourself"):

- **KV-cache eviction on a shared slot:** two sessions on one llama.cpp server evict each other's prefix, so every call re-prefills and latency jumps. The local analogue of "a cache that expires early".
- **Model unload under memory pressure:** a switch away from and back to Flint pays load time plus a full re-prefill.
- **Usage reporting:** does Docker Model Runner report cached tokens at all? If not, the receipt's cache-hit rate is wrong for the local tier (an "usage differs from the price sheet" analogue).

In the world, Copperline's equivalent is a **self-hosted inference pool** running Flint. In the interview we say where our laptop setup simplifies it.

---

## 7. First steps once you agree (tonight)

1. Free disk space. Docker reports **~24 GB reclaimable** (16 GB of unused images and 8 GB of build cache). I'll ask before pruning, because it deletes your unused images.
2. Pull the Flint quant in the background and confirm Docker Model Runner's llama.cpp supports the Flint architecture (it was released 2 Dec). If it doesn't, fall back to a native `llama-server`.
3. Repo skeleton, the pi-dev container, and an extension skeleton (`router/auto`, `policy.yaml` v0, rules engine, estimator, trace writer).
4. Smoke test: Pi + Flint with tool calls; then the local probes for §6.
5. **You:** create an Anthropic Console API key and a Gemini API key (AI Studio), each with a spend cap, and put them in `.env` (gitignored). Download the Sim Hours authoring skill.
