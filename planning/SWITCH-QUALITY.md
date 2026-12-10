# Switch quality: keeping Best at A's level

Goal: Best passes what A passes. Routing may save money, but a switch must not cost a task.
Written 2026-12-10; feeds DESIGN.md (context integrity) and POLICY.md.

## 1. What a switch loses, measured

| Lost at a switch | Evidence | Matters for |
|---|---|---|
| **The old model's reasoning.** Pi 1.8 drops every thinking block another model wrote (`pi-ai/dist/api/transform-messages.js`: signatures only work for the model that made them, and readable thinking sent as text would read as part of the reply). | Stock run on Flint (`eval/smoke/harbor/smoke-stock-local-flint`): 78 calls wrote **27,501 chars of thinking and 154 chars of visible text**. After a switch, the next model gets the commands and their output, and almost none of the plan. | Quality |
| The old model's warm cache. The new model reads the prefix cold and writes it again. | `cost.ts` prices it before every switch; the brief's 60K example is a unit test. | Cost |
| Provider details. Pi rewrites tool-call ids and drops thought signatures. | Same file; nothing the model reads is removed. | Nothing visible |

What survives: the task, every tool call and its result, and the visible text.

**The direction of a switch decides the risk.**
- **Step up (cheap to strong):** the strong model loses the cheap model's reasoning. It re-reads the tool results and works the problem out again. Low risk.
- **Step down (strong to cheap):** the cheap model loses the strong model's plan, and it is the weaker model. High risk.

## 2. How OpenCode handles a model switch

Source: `anomalyco/opencode`, branch `dev`, read 2026-12-10 (MIT).

| | OpenCode | Pi 1.8 |
|---|---|---|
| Another model's readable reasoning | Kept as plain reasoning, without the provider's signature; the destination adapter decides how to send it (`core/src/session/runner/to-llm-message.ts`, `assistant()`) | Dropped |
| Signatures, encrypted reasoning | Only replayed to the model that produced them | Same |
| Changing effort on the same model | Recorded as an effort marker in the history; the top-level effort stays fixed, so the cache survives (`ai/src/effort-updates.ts`) | Same, for models flagged `supportsMidConvoEffort` (Haiku 5.5 is) |
| Sub-agent cache routing | Children share the parent's cache-affinity key (`core/src/session/affinity.ts`) | No built-in sub-agents |
| System prompt order | The part that changes on an agent switch goes last, so the rest stays cached (`core/src/session/context.ts`) | Pi owns the prompt |

**What we take from OpenCode.** We cannot carry reasoning across a switch the way OpenCode does: that means rewriting Pi's request. The brief forbids that outside sub-tasks (requirement 5), and a context-integrity score of 1 means "the plugin rewrites the request". So we avoid the switches that would need the reasoning:

1. **The model that plans the fix writes it.** Cheap models read the code. The strongest model makes every edit and works out every failure.
2. **Step up by effort, not by model, where the provider keeps the cache.** This is OpenCode's effort-marker idea, which Pi 1.8 already implements.
3. **Hand work to a cheap model only with a written plan:** a sub-task with a spec (level 2). The spec carries the plan explicitly; nothing depends on hidden thinking.

## 3. Effort before model: measured

Probe `eval/smoke/observations/haiku_effort` ran five Haiku calls in one session at efforts medium, medium, medium, high and medium. The cache read on each call was 1,288, 1,374, 1,388, **1,402 and 1,418** tokens. Raising effort rebuilt nothing.

Pi sends a fixed top-level effort (`low`) and puts the real level in a per-message marker. The probe cost $0.0001. A model switch at the same point would have rewritten the whole prefix and dropped Haiku's thinking.

## 4. The rules (policy v0.2.0)

| Phase | Who | Rule |
|---|---|---|
| Exploring: before the first edit or test run | Cheapest model (engine advice) | Floors for `payments/` and `auth/` still apply |
| Too long exploring | Strongest model | `UP-EXPLORED-ENOUGH` after 8 reading turns |
| Working: from the first edit or test run until tests pass after an edit | Strongest model, whatever the engine says | `FLOOR-WORK-PHASE` |
| Trouble while on the strongest model | Same model, effort `high` | `UP-EFFORT`; `DOWN-EFFORT` once no step-up rule fires |
| Trouble while on a cheap model | One tier up | `UP-FAILING-TESTS`, `UP-FAILED-COMMANDS`, `UP-NO-PROGRESS`, `UP-SAME-REGION` |
| Verified: tests pass after the last edit | May step down, only at a cold moment | `DOWN-GREEN-AND-COLD` |

Every switch record carries `loses`. It lists the thinking blocks and characters dropped and who wrote them, the cached tokens lost, and the tool calls and visible text kept. A compaction record carries `cache_reset`. `/route` reads both out in plain words.

**Remaining risk.** The cheap model may make the first edit itself, since that edit is what ends exploring. The strongest model sees the edit in the history and owns everything after it. Tuning counts how often this happens. If it is often, we can veto edits below the work floor in `tool_call`; this is not built.

## 5. Opus 5.5's role

**Not in the pool.** Configuration A must be "Pi pinned to the strongest model in the pool". With Opus 5.5 in the pool ($4 per million input tokens, $20 output, $0.20 cache read), A would cost about $2 a task, and $10 would not cover A on the held-out set (FINAL-PLAN §2.1).

**A switch audit on the tuning runs.** This measures parity directly:

1. Take each call that a Best tuning run sent to a cheap model.
2. Replay the same context on the strongest model (Sonnet 5.5 since policy v0.3.0) to get the counterfactual next action.
3. If the two actions agree, nothing was lost.
4. If they disagree, Opus 5.5 judges which action is better (Batch API, half price).

The result is a switch-regret rate per phase and per rule. It sets the 8 in `UP-EXPLORED-ENOUGH`, decides whether exploring stays on a cheap model, and gives labelled examples for a trained engine.

Built as `eval/audit/switch_audit.ts` (run it with `eval/audit/run.sh`). The replay uses Pi's own code to rebuild each call's context: `SessionManager.branch`, `buildSessionContext`, `convertToLlm`. It then calls Haiku through pi-ai, so compaction and the dropped thinking are exactly as Pi would send them at a real switch. The judge sees the two steps as A and B in a fixed random order per call.

The judge runs without server-side fallbacks on purpose. A refusal is recorded as unjudged, rather than answered by another model whose verdicts would be mixed in with Opus's.

Budget: on Sonnet, replaying the cheap calls of one Best run (about 20 to 30 adjacent exploring calls) is about $0.60 at most: each replay reads the previous one's context from the cache, and output is most of the cost. Opus judging is capped at $0.50 a run. The smoke test below replayed on Haiku 5.5, the strongest model before v0.3.0.

## 6. How parity is reported

- **Tuning:** Best against A on the same tasks (passed, cost), plus the switch audit.
- **Held-out:** RESULTS.md puts A and Best side by side. Where Best did worse than A, it says so and names the switch record behind it.
