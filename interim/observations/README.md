# Observations (own runs)

Behaviour we saw ourselves, with the raw records next to this file. These are the "observed in our own runs" sources for `interim/SOURCES.md`.

Setup for all local observations: MacBook Pro M4 Pro, 24 GB. Docker Desktop with Docker Model Runner v0.1.39 (llama.cpp `latest-metal`, build `ac4cdde`). Requests are sent from a container to `http://model-runner.docker.internal/engines/v1`. Probe model `hf.co/unsloth/qwen3-0.6b-gguf:q4_k_m`, chosen while the Flint download is still running; the mechanisms are server-side, so they don't depend on the model.

---

## OBS-1: Docker Model Runner serves a 4,096-token context by default

**Date:** 2026-12-08 · **Records:** `p1a_default_context_4096.jsonl` · **Probe:** `probes/p1_kv_cache.mjs`

An 8,385-token request was rejected with HTTP 400:

```
{"code":400,"type":"exceed_context_size_error","n_prompt_tokens":8385,"n_ctx":4096,
 "message":"request (8385 tokens) exceeds the available context size (4096 tokens), try increasing it"}
```

This held even though the model supports far more. It only went away after `docker model configure --context-size=32768 <model>`.

**Why it matters.** Pi assumes `contextWindow: 128000` for a custom model unless `models.json` says otherwise (Pi docs: models-configuration.md). So Pi's own compaction threshold (`contextTokens > contextWindow − 16384`) would never fire before the server rejects the request. The context window Pi believes in and the one the server enforces are configured in two different places, and nothing checks that they agree. A coding session passes 4k tokens within its first call or two (system prompt plus tool definitions).

**Incident material:** a "provider limit differs from what the harness believes" mechanism. The first symptom is 400s and failed tasks, not cost.

## OBS-2: The local prompt cache works and is reported the OpenAI way

**Date:** 2026-12-08 · **Records:** `p1b_kv_cache_ctx32k.jsonl`

| Call | Prompt tokens | Cached | Prefilled | Prefill ms | Wall s |
|---|---|---|---|---|---|
| A1, cold (first time) | 8,385 | 0 | 8,385 | 4,058 | 4.58 |
| A2, same prefix | 8,385 | 8,370 | 15 | 39 | 0.53 |
| A3, same prefix | 8,385 | 8,370 | 15 | 47 | 0.54 |

- A warm call is **about 8.6× faster** in wall time on this model. Prefill runs at about 2,060 tok/s cold. Decode is about 300 tok/s.
- The usage block reports `prompt_tokens` **including** the cached part, with the cached part in `prompt_tokens_details.cached_tokens`. That is the OpenAI convention. llama.cpp's own `timings.cache_n` / `timings.prompt_n` agree with it.
- Locally a cache hit is worth **latency, not money**. So the router prices local switches in seconds (`router/cost.ts`).

## OBS-3: Two interleaved sessions did **not** evict each other's prefix

**Date:** 2026-12-08 · **Records:** `p1b_kv_cache_ctx32k.jsonl` (calls B1 to A7)

After a different 8.4k-token session (B) ran on the same server, session A came back fully cached (8,370 cached, 15 prefilled). Strict alternation A/B/A/B for four rounds kept **both** sessions warm, at 0.6–0.9 s per call.

**What this rules out:** our guess that two sessions sharing one llama.cpp server thrash each other's KV cache. At this size (2 × 8.4k tokens) they don't. That makes it a good **decoy**: a responder may blame "another job on the shared inference server", and these records clear it. **Still open:** whether eviction starts with more sessions or longer prefixes (the server's prompt-cache memory is finite). That needs a probe with more and larger sessions.

## OBS-4: Our own floor rule missed nested paths (plugin bug, found by unit test)

**Date:** 2026-12-08 · **Evidence:** `router/test/core.test.ts`, test "floor holds against a confident engine (nested payments path)"; fix in `router/src/policy.ts` `globToRegExp`

In router v0.1.0 the policy's path globs were converted to regular expressions by successive string replacements. The `*` → `[^/]*` step ran **after** `**` had already been turned into `.*`, so it rewrote its own output. As a result, `**/payments/**` compiled to a pattern that matched only one directory level.

With a confident engine suggesting tier 0, a change to `services/ledger/payments/refund.py` was routed to the **cheap** model even though `FLOOR-PAYMENTS` requires tier 3. No error was raised and the decision record didn't show the floor firing, so the only sign was the **absence** of `FLOOR-PAYMENTS` in `policy.fired`.

Fixed with placeholder tokens, and a regression test now covers nested, top-level and near-miss paths (`paymentsx/`, `payments.py`).

**Why it matters for the interim.** It is the plugin-side mechanism for an incident where a floor silently doesn't apply. It is also evidence for PREDICTIONS: the floor code has already failed once, in the simplest possible way, before any real run. That raises our estimate that a related floor gap shows up in the week's runs (e.g. paths the plugin never sees because the agent edits them through `bash`, not `edit`/`write`).

## OBS-5: `pi.setModel()` mid-run applies at the next LLM call, and the new model doesn't get the old one's reasoning

**Date:** 2026-12-08 · **Records:** `p5_setmodel_midrun/` (switch), `p6_compaction/` (control, no switch) · **Probe:** `probes/run_pi_probes.sh`, `probes/probe-ext.ts`

**Setup.** The probe extension calls `pi.setModel(localb/…)` inside the first `tool_result` handler. `local/…` and `localb/…` are the **same weights** (qwen3-0.6b) under two provider names, so any change in what is sent comes from Pi, not from the model. `before_provider_request` logs the shape of every request.

**Result.**

- `model_select` fires at once (`source: "set"`). The **very next LLM call**, in the same run with no new user prompt, is served by `localb/…`. So the router can switch in the middle of a task; it doesn't have to wait for the next prompt. This answers brief requirement 9.
- The history Pi sends changes at the switch. The first model's turn (138 output tokens, mostly thinking) is sent to the second model as 2 characters of text plus one tool call, with **no reasoning**. In the control (p6, no switch), the same position in the history is sent with its 1,643 characters of reasoning. Pi drops the other model's thinking even when "the other model" is the same weights under a new name.
- What gets cached: after the switch, the cached prefix stops at the end of the first call's prompt (847 tokens: 819 + 28 from call 1). Everything the first model generated is prefilled again, without the reasoning. In the control, the continuation call cached 1,271 tokens, which runs past the previous prompt into the previous output.

| Call 2 of the run | How the earlier assistant turn is sent | Cached | Uncached |
|---|---|---|---|
| p5, switched local → localb | text only + 1 tool call, no reasoning | 847 | 183 |
| p6 control, no switch | text + 1,643 chars of reasoning + 3 tool calls | 1,271 | 2,263 |

**Why it matters.**

- *Quality, not only cost.* A switch in the middle of a tool sequence hands the new model tool calls **without the reasoning that produced them**. This is the mechanism behind `HOLD-MID-TOOL-SEQUENCE`, and now we have a record of it rather than a quote from the brief.
- *Plugin bug found by this probe.* The router's receipt said **"0 switches"** while two models served the run, because it only counted switches it had decided itself. Switches are now counted in `message_end` from the model that actually served the call, and the record carries `switch: {from, to, by: "router" | "external"}`. The re-run's receipt says "1 switches" (`by: "external"`). This is incident material: a receipt that undercounts switches made by something else (the user's `/model`, another extension).

## OBS-6: Pi's compaction is an LLM call no extension hook sees, and it cools the cache down to the system prompt

**Date:** 2026-12-08 · **Records:** `p6_compaction/`

**Setup.** `.pi-home/settings.json` with `compaction.reserveTokens: 30000` (so the threshold is about 2.8k tokens on a 32,768 window) and `keepRecentTokens: 300`. Three prompts in one print-mode run. (Calling `ctx.compact()` from `turn_end` instead races print mode's next prompt: Pi cancels the compaction and exits 1.)

**Result.**

- Compaction fired after the first prompt (`reason: "threshold"`, `tokensBefore: 3,788`). It ran between `turn_end` at 20:37:41.822 and `session_compact` at 20:37:44.590: **2.8 s of model time**.
- That summary call produced **no `before_provider_request` and no `message_end`**. Neither the router nor the probe extension saw it, so the receipt leaves it out: its tokens, its latency, and on a paid model its cost. We haven't yet checked whether the session file's compaction entry records the call's usage.
- The next request was: system prompt, a 627-character summary sent as a user message, the kept recent assistant turn (with its reasoning; there was no switch), then the new prompt. Only **819 tokens were cached**, which is the system prompt. The summary breaks the prefix right after it. The call after that was warm again (992 cached, which is all of the previous prompt).

**Why it matters.**

- It confirms the router's rule "compacted since the last call → treat the cache as cold".
- *Receipt gap.* Compaction calls must be added to the receipt separately and labelled as estimates (input ≈ `tokensBefore`, output ≈ summary length) unless Pi exposes their usage somewhere. Otherwise a compaction-heavy session looks cheaper than it was. This is also incident material.

## Smaller observations from the same runs

- **The system prompt is shared across sessions.** The first call of every new Pi session already found 819–846 tokens cached: Pi's system prompt and tool definitions, left by an earlier session on the same server. A "cold" local session isn't fully cold. This is consistent with OBS-3.
- **At a new user prompt, the previous answer is prefilled again on this model.** With no switch and no compaction, call 4 of p6 cached exactly call 3's prompt (992) but none of call 3's output, although Pi sent that output with its reasoning (854 chars). The likely cause is the Qwen3 chat template, which removes reasoning from assistant turns before the latest user message. That is a model template effect, not Pi. Re-check on Flint, whose template may differ.

---

## Still to observe (local phase)

- OBS-6b: is the compaction call's usage recorded anywhere we can read (session file `compaction` entry, `session_compact` event fields)?
- OBS-7: Flint's real latency profile (cold and warm prefill, decode, load time) and tool-call reliability in Pi.
- OBS-8: switching between two local models: does Docker Model Runner unload one? What do load time and re-prefill cost?
- OBS-9: eviction with more and longer concurrent sessions (extends OBS-3).
