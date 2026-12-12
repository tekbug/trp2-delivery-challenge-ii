# Design: the Copperline router

A Pi 1.8.0 extension (`router/src/`). It registers a virtual model, `router/auto`. Before every LLM call Pi asks it
which real model to use. The rules it follows are in `POLICY.md`; this page is how it works.

## Engines and their interface

An engine gets the session's **features** and returns **advice**: `{ tier, effort, confidence, why }`
(`engines/types.ts`). It never names a model and never sees the policy. `applyPolicy()` (`policy.ts`) runs after it
and decides. Floors are applied to the engine's answer, so no answer can go below one.

| Engine | How it decides | LLM? |
|---|---|---|
| `rules` (default, used for Best) | Hand-written rules over phase, failures and progress | No |
| `jev` | Asks TypeSafe's hosted Jev which tier fits, showing it numbers and fixed words only. Falls back to `rules` if Jev is missing, slow or fails | Yes |

Swap them with `ROUTER_ENGINE=jev`. No policy line changes. Features are counts and states taken from tool events
(edits, test runs, failures, cache age, dollars spent). The router reads the commands the agent runs, and looks in
their output for one thing: signs of a failure. Those can only move work up, so text in a repository can make a
task dearer, but cannot put it on a weaker model or below a floor (`test/injection.test.ts`).

## Levels of routing, and what context each receives

| Level | When | Context the model receives |
|---|---|---|
| 1. A call | Before every LLM call | Pi's session exactly as it stands. The router adds and rewrites nothing. |
| 2. A sub-task | A model below the strongest ends its turn before the work is verified | A fresh Pi process with Pi's own system prompt and a written spec: the task word for word, files read, files changed, recent commands and whether each failed. None of the parent's history. |

## The switch-cost model

Every candidate call is priced before it happens (`cost.ts`). `P` is the cached prefix, `n` the new tokens, `o` the
expected output. Prices come from `prices.json`.

- **Warm** (same model as the last call, inside its cache lifetime, no compaction since): `P × cache read + n × cache write + o × output`
- **Cold** (any switch, or an expired cache): `(P + n) × cache write + o × output`
- Haiku 5.5's prices are multiplied by five when the prompt passes 100,000 tokens.

`P` is the last prompt the provider reported. `n` is counted: the last reply plus the tool results since. For a switch,
the old model's thinking is taken out, because Pi drops it, and the rest is recounted: Opus counts about 1.8 tokens for
Flint's 1. `o` is a guess: the length of the last reply. Each record keeps the stay estimate, the chosen estimate, the
provider's reported usage and the drift between them.

**Estimates against the bill,** on the held-out runs (`RESULTS.md` lists every switch): the prompt size was off by 3% on
a switch (median of 5) and 0.3% on other calls (59). In dollars the five priced switches were billed between 28% less and
21% more than estimated, for two reasons. The reply length is a guess. And Anthropic often still held about 2,300 tokens
of Pi's system prompt from another run, which a cold estimate does not expect. With neither, it is close: after a
20-minute test run let copier's cache expire, the next call was estimated at $0.0858 and billed $0.0853.

**When a switch pays,** from that code, with 800 new and 400 output tokens a call:

| Prompt | Opus, warm | Opus, cold | Haiku, cold | Saved per call on Haiku | Calls on Haiku that pay for coming back to Opus |
|---|---|---|---|---|---|
| 10,000 | $0.014 | $0.062 | $0.002 | $0.014 | 4 |
| 20,000 | $0.016 | $0.112 | $0.003 | $0.016 | 7 |
| 60,000 | $0.024 | $0.312 | $0.008 | $0.023 | 13 |

- **Opus to Haiku pays at once.** Haiku writing the whole prompt again is cheaper than Opus reading it from cache.
- **The trip back is what costs.** Opus must rewrite the prefix at 25 times its cache-read price. So the router goes
  up once, early, while the prompt is small, and comes down only when the work is tested and the cache has
  already expired.
- **Flint to Opus never pays in dollars,** because Flint is free. It is made for quality, and priced so the cost is
  on record.

## What a switch loses

| Lost | Why | In the record |
|---|---|---|
| The old model's reasoning | Pi drops thinking blocks another model wrote | `loses.thinking_dropped` |
| The old model's warm cache | Caches belong to one model | `loses.cached_tokens_lost` |

Tool calls, their results and visible text survive (`loses.kept`). Reasoning is the loss that matters: in one Flint
run, 78 calls wrote 27,501 characters of thinking and 154 of visible text (`eval/smoke/harbor/`). That is why the
model that plans a change also writes it (`FLOOR-WORK-PHASE`), and why the strongest model gets more effort
when it is stuck, not a replacement. On Haiku, changing effort kept the cache (`eval/smoke/observations/haiku_effort`).

## Compaction

A compaction replaces the history with a summary, so the prefix changes and the cache is gone. The router treats it
as a cache reset: the next call is priced cold on every model, and a `compaction` record names the tokens lost. The
summary is itself an LLM call, and Pi reports it to neither of the hooks that see normal calls. The router counts it
from the compaction entry. It is written by the model that held the context (`DIRECT-CURRENT`).

## Does a model change take effect at the next LLM call?

**Yes.** Tested two ways on Pi 1.8.0:

- **`pi.setModel()` in the middle of a run,** called from a tool-result hook: the next LLM call in the same run went
  to the new model, and the first model's turn reached it as text and a tool call, with no thinking. In a control
  run without a switch, the same turn was sent with 1,643 characters of thinking (`interim/observations/`, OBS-5).
- **`router/auto`:** the model is chosen inside the call itself. Every decision record holds both the model chosen and
  the model the provider says answered.

## What the router cannot do

It reacts to what has happened, so it cannot tell in advance that a task is hard. It cannot give a new model the
old one's reasoning. It cannot stop a sub-task on dollars, only on turns and time. `KNOWN_GAPS.md` has the rest.
