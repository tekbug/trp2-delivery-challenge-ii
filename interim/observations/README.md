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

---

## Still to observe (local phase)

- OBS-5: does `pi.setModel()` called mid-run take effect at the **next LLM call** or only at the next prompt? (brief requirement 9) `probes/probe-ext.ts`, `PROBE_SETMODEL_AFTER_TOOL`.
- OBS-6: what a compaction does to the next call: prefix rebuilt, cached tokens, prefill time. `PROBE_COMPACT_AT_TURN`.
- OBS-7: Flint's real latency profile (cold and warm prefill, decode, load time) and tool-call reliability in Pi.
- OBS-8: switching between two local models: does Docker Model Runner unload one? What do load time and re-prefill cost?
- OBS-9: eviction with more and longer concurrent sessions (extends OBS-3).
