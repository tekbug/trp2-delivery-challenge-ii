# Memo: should Copperline turn on the model router?

**To:** VP of Engineering, Copperline
**Date:** 12 December 2026

**Recommendation: not for everyone yet. Pilot it with one team for two weeks, on repositories with no payments or
authentication code, after fixing the three things below. Everyone else stays on Opus 5.5.**

The router solved the same tasks as Opus for 29% less money. But that is two passes on five tasks: enough to justify a
pilot, not enough to change what every engineer uses.

## What we tested

Five real GitHub issues, each judged by the project's own tests. Two were not fair tests: one can't be passed on our
machine by anyone, and one never names a setting that its tests check.

| | Opus on every call | Flint on every call | The router |
|---|---|---|---|
| Tasks passed | 2 of 5 | 2 of 5 (the same two) | 2 of 5 (the same two) |
| Total cost | $1.44 | free | $1.03 |
| Cost per passed task | $0.72 | free | $0.51 |
| Typical time per task (median) | 1.4 min | 50 min (our limit) | 2.0 min |

## What routing saved, and what it cost

- **Saved: $0.41 over five tasks,** about 8 cents each. Opus wrote half as much.
- **Cost: time.** The router was slower on three tasks. On two it waited for the free Flint service; your own Flint
  machines may be faster. On the third it was a long test run.
- **Cost: one dearer task.** On fusesoc it cost 10% more than Opus alone.

**Why not Flint alone, if it is free?** It passed the same two tasks, so we can't say the router solves more. But it took
about 49 minutes a task and ran out of time on four of five. On the three tasks nobody passed, it never wrote
a line of code; the router wrote a fix each time. Where nobody is waiting for the result, Flint deserves its own trial.

## Fix before the pilot

1. **The router can believe a change is tested when no test ran.** That was so in 6 of the 9 times it thought so here. It
   did no harm, because other rules kept Opus in charge, but it could let a cheaper model finish untested work.
2. **Keep secrets away from outside providers.** Whatever the agent prints goes to the company serving the model. In one
   test Flint printed two API keys. In the pilot, run Flint on your own machines.
3. **Long test runs cost extra.** Pi keeps Opus's memory of a session alive, but not for routed sessions. One 20-minute
   test run cost us 8.5 cents.

## How to judge the pilot

Run at least 50 tasks, half of them on Opus alone. Extend it if the router's pass rate is no more than 5 points lower and
it still saves at least 15%. These thresholds are our proposal, not a finding.

## What an engineer will see, and how to turn it off

Pi works as usual. Flint reads the code for the first few steps, then Opus takes over and writes the change. `/route`
explains the latest choices in plain words. `/route receipt` shows what each model cost, with an **estimate** of the same
work on Opus.

**To turn it off, type `/route off`.** The session goes to Opus 5.5 at once. `/route on` resumes. To leave the router out
altogether, start Pi with `pi --model anthropic/claude-opus-5-5`.

Evidence: `RESULTS.md`, `FAILURES.md`, `CLAIMS.md`, `KNOWN_GAPS.md`.
