# Copperline model routing policy

This is the plain-language version of `router/policy.yaml` (v1.0.0). The YAML file is what the
router enforces; this page says what each rule does and why. `router/test/policy_doc.test.ts`
fails if a rule is in one and not the other, if a number here differs from the YAML, or if any
rule cannot be made to fire.

Every decision record names the rules that fired (`policy.fired`), so any routing decision can be
traced to a row below. `node scripts/explain_decision.ts <trace> <call>` prints that explanation.

## The models

| Tier | Model | Cost per million tokens | Role |
|---|---|---|---|
| 0 | `openrouter/recursive/flint-v1.1:free` | free (1,000 requests a day) | Configuration B's model; reads code while exploring |
| 1 | `anthropic/claude-haiku-5-5` | $0.10 input, $0.01 cached, $0.125 written to cache, $0.50 output; five times that for prompts over 100,000 tokens | The first step up from Flint |
| 2 | `anthropic/claude-opus-5-5` | $4 input, $0.20 cached, $5 written to cache, $20 output | The strongest model: configuration A's model, and the one that writes every change |

- **Configuration A** pins Opus 5.5. **B** pins Flint 1.1. **Best** is `router/auto`, routed by this policy.
- All three run Pi 1.8.0 at thinking level `medium` (`eval/harbor/run.sh`), so a Best call on Opus is the call A would make.
- `/route off` pins the session to Opus 5.5 (`when_routing_is_off`), so switching routing off never lowers quality. `/route on` resumes routing.
- Gemini 4 Neon is not in the pool. It judges routing afterwards, in the switch audit (`eval/audit/`), on calls a cheap model made.
- These are the models of the interim world (`interim/world/WORLD.md`), less its middle tier, Sonnet 5.5. There Flint ran on Copperline's own hosts; here it is the same model on OpenRouter's free tier.

## The idea

When the router changes model, the new model does not see the old model's reasoning. It sees the
task, the commands that were run and their output, and whatever the old model wrote in plain text.
So a cheap model reads the code, and the strongest model makes every change and works out every
failure. When the strongest model needs more help, it thinks harder instead of handing over,
because that keeps everything it has seen. It thinks harder only at that moment, and goes back to
the session level once the trouble is over: thinking hard everywhere costs tokens without helping
(`planning/PAPER-NOTES.md`, D1).

The router, not the model, decides when the situation has changed. It reads what the agent did
(edits, test runs, failed calls), never what a model says about its own progress. Its rules are
lopsided on purpose: they move to a stronger model quickly and back down slowly, and nothing that
saves money can block a move up, because missing a step up costs far more than an unneeded one
(D2, D5).

A session moves through three phases, read from what the agent has done:

| Phase | From | Until |
|---|---|---|
| exploring | the start | the first edit (edit or write tool, or a file written through bash) or the first test run |
| working | the first edit or test run | the tests pass after the last edit |
| verified | the tests pass after the last edit | the next edit |

"The tests pass" means that a test command ran after the last edit and its result showed no failure. That can be wrong
when the command could not start the test runner (`KNOWN_GAPS.md`, 17).

## How a decision is made

1. The engine (`rules` by default) gives advice: a tier, an effort and a confidence. It is only advice.
2. **Step-up rules** that match raise the target tier. Several can fire; the highest target wins.
3. If no step-up rule fired, **step-down rules** that match lower it.
4. **Floors** raise the target to their minimum tier. Nothing below this point can go under a floor.
5. The router picks the cheapest available model at or above the target.
6. If that means moving to a **cheaper** model, **no-switch rules** may keep the current one, provided
   it meets every floor. They never block a move to a stronger model, whoever advised it. They are
   checked in the order listed.
7. The **cost ceiling** is checked: if the next call would pass it, a cheaper model takes the call.
8. **Effort** is set last.

Those steps run before every call (level 1). When a routed session is about to end, the
**sub-task rules** are checked once (level 2; see Sub-tasks).

If no available model meets a floor, the strongest one is used and the record says `FLOOR-UNMET`.

## Limits

| Limit | Value | Enforced by |
|---|---|---|
| Cost ceiling per task | $2 | `LIMIT-COST-CEILING` |
| Latency target per call | 60 seconds | `UP-SLOW-CALLS`, under Step up |

| Rule | When | Does | Why |
|---|---|---|---|
| `LIMIT-COST-CEILING` | what the task has spent plus the estimated next call is over $2 | Uses the cheapest model that the payments and auth floors allow, and does not raise effort. It goes ahead of `FLOOR-WORK-PHASE` and the no-switch rules. A sub-task whose first call would pass the ceiling is not started. | A runaway task stops costing money, but the work is not cut off. The ceiling is far above a normal task, so it does not decide ordinary ones. |

Two things the ceiling does not do. Code under `payments/` or `auth/` stays on the strongest model even
past it, so such a task can cost more than $2. A sub-task that has started is limited by turns and
time, not by dollars.

## Floors

| Rule | Applies when | Minimum tier | Why |
|---|---|---|---|
| `FLOOR-PAYMENTS` | a path matching `payments/**` or `**/payments/**` has been read, edited or written (through bash too) | strongest | Code that moves money is handled by the strongest model. |
| `FLOOR-AUTH` | a path matching `auth/**` or `**/auth/**` has been touched | strongest | Authentication and authorisation code is handled by the strongest model. |
| `FLOOR-WORK-PHASE` | the session is in the working phase | strongest | Whoever plans the fix should write it: a model that takes over does not see the reasoning of the model before it. |

Text in the task, in files or in command output cannot lift a floor. The router looks at command output only for
signs that a command or a test run failed, and a failure can only move work up
(`router/test/injection.test.ts`).

## Step up

| Rule | When | Moves to | Why |
|---|---|---|---|
| `UP-EXPLORED-ENOUGH` | 5 turns exploring without an edit or a test run | the strongest model | It takes over before the first change, while the prompt is still small. Everything read so far has to be written to the new model's cache, so a longer read makes the switch dearer. In the three tuning tasks, the cheap model had read every file that was later edited by its fifth turn. |
| `UP-FAILING-TESTS` | the tests failed 2 runs in a row | one tier up | The same tests failed twice in a row. |
| `UP-FAILED-COMMANDS` | 3 tool calls in a row failed: commands, and reads or edits that returned an error | one tier up | The model is fumbling its tools. |
| `UP-NO-PROGRESS` | 5 turns without progress, counted from the first edit or test run | one tier up | No passing test or successful edit for five turns. Reading the code first is not a lack of progress. |
| `UP-SAME-REGION` | the same part of a file edited 3 times | one tier up | The agent is going round in circles on one spot. |
| `UP-SLOW-CALLS` | 2 calls in a row on a model below the strongest took longer than the latency target | one tier up | A free model can be slow when it is busy; the next tier takes over. Slow is not stuck, so this never raises effort. |

## Effort

| Rule | When | Does | Why |
|---|---|---|---|
| `UP-EFFORT` | a trouble rule (any step-up rule except `UP-EXPLORED-ENOUGH` and `UP-SLOW-CALLS`) fires while already on the strongest model | raises thinking to `high` | There is no stronger model to move to. More effort keeps the cache and the reasoning; changing model would lose both. |
| `DOWN-EFFORT` | effort was `high` on the last call and `UP-EFFORT` does not fire on this one | returns to the session level (`medium`) | The trouble is over, or the call has left the strongest model. |

Pi sends the level as a per-message effort marker on Opus 5.5, so changing it keeps the prompt cache.

## Step down

| Rule | When | Moves to | Why |
|---|---|---|---|
| `DOWN-GREEN-AND-COLD` | 3 good turns in a row and the cache is cold | one tier down | Moving costs no cache at a cold moment. `FLOOR-WORK-PHASE` blocks this until the change is tested. |

The engine can also advise a cheaper tier. The `rules` engine does so as soon as a change is verified, without
waiting for three good turns. That advice goes through the same checks: the floors first, then the no-switch rules.

## No switch

Each of these can only keep the current model instead of a **cheaper** one. None of them ever
blocks a move to a stronger model.

| Rule | Holds the current model when | Why |
|---|---|---|
| `HOLD-MID-TOOL-SEQUENCE` | the call continues a tool sequence (the model is answering its own tool results) and the cache is warm | A move down in the middle of a sequence hands over half-finished work and throws away a warm cache. When a long command has let the cache expire, the second reason is gone; `FLOOR-WORK-PHASE` still blocks the move until the change is tested. |
| `HOLD-MIN-DWELL` | fewer than 3 turns since the last switch | The router cannot flip back and forth. |
| `HOLD-MAX-SWITCHES` | 4 switches have already happened in this task | Each switch loses reasoning and cache; four is enough. |
| `HOLD-NO-PAYBACK` | the cache is warm and the cheaper model would not win back the cost of rebuilding it before the task ends, taken as 10 more calls | Switching would cost more than it saves. With today's three models it never holds: every move down pays back within 3 calls. It is here for a pool whose prices are closer together. |

## Sub-tasks (level 2)

A sub-task runs in a fresh Pi process on the model the rule names. It gets a written spec and none
of the session's history. The spec holds the task, word for word, and what has been done in the
workspace: files read, files changed, and the last commands, each marked as having passed or failed.
If nothing has been done yet, the spec is the task alone, exactly as configuration A's model gets it.
It holds no advice about how to do the task, because configuration A gets none. The parent session
waits for the child, gets nothing added to it, and then ends.

| Rule | When | Hands the task to | Why |
|---|---|---|---|
| `SUBTASK-EARLY-STOP` | a model below the strongest ended its turn (no tool call, or cut off at its output limit) and the work is not verified; at most 1 per task; routed sessions only | the strongest model, at the session's effort, with a turn limit of what is left of the task's | Otherwise a cheap model that answers in prose on its first call ends the whole task. A fresh start from the spec also leaves behind the cheap model's out-of-date reasoning. |

What each level gives the work, and what it costs:

| Level | Context the work receives | Cost |
|---|---|---|
| 1: a call (`router/auto`) | Pi's whole session as it stands, with no change. After a switch, the other model's thinking blocks are dropped (see below). | Priced before every call: staying warm against switching cold, with the break-even. |
| 2: a sub-task | Pi's system prompt and tools, plus the spec. Nothing else. | Priced before it starts as a cold first call (`subtask_start.estimate`). The child's own records hold each call's actual tokens and cost, and the parent's `subtask` record sums them. |

## Rules in the router's code

These are not routing choices, so they are not in `policy.yaml`. They are listed here so every id a
record can carry is explained.

| Rule | When | Does |
|---|---|---|
| `RETRY-UP-TIER` | Pi retries a call that failed (a provider error, a rate limit, a context overflow) on a model below the strongest | Retries on the next tier up that fits the context: a free model that is rate-limited or full should not be asked again. The move is priced first, like any other switch |
| `RETRY-SAME-MODEL` | Pi retries a call that failed on the strongest model | Retries on the same model, at the same thinking level, which keeps its cache |
| `ROUTING-OFF` | the user ran `/route off` | Uses `when_routing_is_off` (Opus 5.5) for every call |
| `DIRECT-CURRENT` | Pi asks for a model outside the agent's turn (request reason `direct`: a compaction summary) | Uses the model that served the last call: its cache is warm, it held this context, and the summary becomes what every later call works from |
| `SKIP-CONTEXT-FIT` | a model's context window cannot hold the next prompt (with 25% slack for other tokenizers) plus room for its reply | Leaves that model out of this decision and lists it in `policy.skipped`; if no model fits, the strongest stays available |
| `FLOOR-UNMET` | no available model meets a floor | Uses the strongest available model and records the gap |

## What a switch loses

Every switch record carries `loses`: the thinking blocks Pi drops because another model wrote them,
the cached tokens the new model has to write again, and what is kept (tool calls and visible text).
A compaction writes a `cache_reset` record, because the summary rewrites the prefix and the next
call starts cold on any model. `planning/SWITCH-QUALITY.md` has the details and the measurements.

A switch also **keeps** something that has a cost: the whole history, including approaches that no
longer apply. Models do worse with out-of-date history even when told it is out of date
(`planning/PAPER-NOTES.md`, D3). Per-call switches keep the history on purpose, because rewriting it
would throw away the cache. The record does not price this cost, and the results do not claim it
is zero. A sub-task is where the router starts fresh: its child gets the written spec, not the
parent's history.

The router never adds text to a session and never rewrites a request (`before_provider_request`
only times the call). The one place it assembles context is a sub-task's spec. Every spec is logged
in full in a `subtask_start` record.

## Changing this policy

Edit `router/policy.yaml` and this page together; the tests keep them in step. Version
1.0.0 was set when tuning ended, before the first held-out run of Best, and does not change after that.
Configurations A and B are pinned to one model, so no rule here applies to them; their records name
whichever version was loaded.
