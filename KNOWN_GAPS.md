# Known gaps

What we know is missing, untested or weaker than it looks. Each entry says what it affects.

## How the evaluation was run

1. **The strongest model changed after we had seen held-out results.** Configuration A first ran on the five
   held-out tasks with Claude Sonnet 5.5 and passed 2 of 5. On Saturday the pool went back to the interim's models,
   which makes Opus 5.5 the strongest, and A was run again. The reason was the interim's world, not those results,
   but only our word says so. No held-out run of B or Best existed at that point. The Sonnet runs are kept in
   `eval/experiments/A-sonnet/` (EXPERIMENTS.md, E7).
2. **One run per task and configuration, on five tasks.** When we ran the same model on the same prompt twice, its
   cost moved between 38% less and 62% more (EXPERIMENTS.md, E4). A difference smaller than that on one task means
   nothing, and five tasks cannot separate two pass rates unless they are far apart.
3. **One held-out task cannot pass here.** `sigma67__ytmusicapi-909_interface` fails even with the project's own fix,
   because its tests call the live YouTube Music service (`eval/oracle/`). It stays in every table. RESULTS.md also
   gives the pass rate without it. A second task, `nesquena__hermes-webui-330_interface`, cannot be passed from its text
   alone: its "Interface" section is empty in the dataset, and that section names the setting the tests check. The project's
   own fix passes, because it knows the name.
4. **`HELDOUT.md` was reformatted for part of Saturday,** while the runs were going on. It is now the list exactly as we
   received it (commit `5e30792`). Only its introduction and link style had changed, never the five ids or their order.
5. **Runs overlapped.** Up to four trials ran at once on one laptop, on emulated `amd64` images. This makes
   wall-clock times longer and noisier than they would be alone. It also lets one run read a prompt cache that
   another paid for, which RESULTS.md measures ("Cache left by other runs").
6. **We changed the environment.** While the agent works, its container reaches only the model APIs, because Flint
   had downloaded the real fixes from GitHub and PyPI (EXPERIMENTS.md, E6). A published SWE-rebench score allows the
   open internet, so ours are not comparable with one.
7. **The block cannot stop a model remembering a fix** from its training. These are public repositories with public
   fixes. Our check looks for downloads and cannot see this. It did happen: on hermes-webui, A searched for
   `SKIP_ONBOARDING` before anything had mentioned it, and wrote that it seemed "to recall an upstream variable". A failed
   that task anyway.
8. **Each trial got 4 GB of memory,** where the tasks ask for 8 GB, because the machine has 8 GB for all containers.
   A's process on copier was killed (exit code 137) during its own full test run, after its fix was written. We did not
   establish why. The fix passed, but A's cost and time there are a little lower than a finished run's would be.

## The router

9. **The policy was tuned on three tasks.** The numbers in it (3 good turns, 2 failed test runs, 3 failed commands)
   are reasoned choices that those runs did not contradict. Only the 5 exploring turns were set from a measurement,
   and it comes from the same three tasks.
10. **Thinking level `high` was never tried as a baseline.** A and Best both run at Pi's default, `medium`.
11. **The cost ceiling does not stop a sub-task that has started.** A sub-task is limited by turns and time, not by
    dollars. Code under `payments/` or `auth/` also stays on Opus past the ceiling, by design.
12. **Half the policy has never been needed in a scored run.** Best's eight runs (five held-out, three tuning) used
    these rules: `UP-EXPLORED-ENOUGH`, `UP-FAILING-TESTS`, `UP-NO-PROGRESS`, `UP-EFFORT`, `DOWN-EFFORT`,
    `FLOOR-WORK-PHASE`, `HOLD-MID-TOOL-SEQUENCE` and `RETRY-UP-TIER`. Every other rule, the payments and auth floors
    included, is covered by unit tests only. **The router never moved work down to a cheaper model,** and Haiku served
    3 calls out of 94. The step-down rules are tested code, not a result. The path floors read Pi's tools and shell
    commands; a path written in a way the shell parser does not recognise would be missed.
13. **The break-even figure leaves out the trip back.** The router prices moving down now. It does not price having
    to return to Opus later, which is the dearer half (DESIGN.md). What prevents a costly round trip is the rules
    (no step down before the change is tested), not the estimate.
14. **`HOLD-NO-PAYBACK` cannot fire in this pool.** At these prices every move down pays back within 3 calls, and the
    rule acts above 10. It is tested in code, and no run has exercised it.
15. **Estimates guess the length of the reply** from the one before it. A call that writes far more than the last
    costs more than its estimate. In the held-out runs the median dollar error over all paid calls was 21%. The factor
    that turns Flint's token count into Opus's (1.8) comes from six switches in tuning and held on five more. Haiku's
    is assumed to be the same.
16. **The router cannot tell that a cheap model is wrong,** only that it is failing or slow. A model that confidently
    explores the wrong files looks the same as one making progress until the fifth turn.
17. **"Verified" is often wrong.** The router calls a change tested when a test command after the last edit shows no
    failure. A command that could not start the test runner shows none either, and 9 of the 13 "passes" in Best's
    runs were of that kind (`scripts/verified_check.ts`; FAILURES.md, F1). When that happens
    `FLOOR-WORK-PHASE` lets go, and only a warm cache keeps the work on Opus. Found after the policy was frozen, so it
    is not fixed. Even a real pass does not mean the right tests were run.
18. **The `jev` engine was not evaluated.** It is built, tested against a stand-in, and swappable, but every number in
    RESULTS.md comes from the `rules` engine.
19. **The router's code changed after the held-out runs, its routing did not.** Two additions to the decision record:
    a retry after a failed call (`RETRY-UP-TIER`) now carries a price estimate, and `FLOOR-UNMET` is now recorded
    when the strongest model is not available (it never was before, whatever POLICY.md said). Every held-out decision
    replays to the same model, effort and rules (`router/test/replay.test.ts`), and the policy is still v1.0.0. The
    runs themselves used commit 454c523, so the one retry among them (ytmusicapi, call 2, $0.0007) has no estimate.
20. **Pi keeps the cache warm for A and not for Best.** In long test runs Pi re-reads the prompt so Anthropic's cache does
    not expire, but only for a session whose model declares a cache lifetime, and `router/auto` declares none. A routed
    session can therefore pay to write its prompt again where A would not, as Best did on copier ($0.085). The live `/route receipt` also cannot see
    Pi's warming requests in a pinned session. RESULTS.md counts them (FAILURES.md, F9 and F10).
21. **Tests that failed before the change look like new trouble.** Two runs with the same old failures raise Opus to high
    effort (`UP-EFFORT`), although nothing is wrong with the change (FAILURES.md, F7).
22. **Harbor does not count sub-tasks.** A sub-task is a Pi process of its own, so its tokens are in our records and
    not in Harbor's. RESULTS.md shows both.
23. **A secret the agent prints goes to whichever provider serves the next call.** Pi needs the provider keys in its
    environment, and any command the agent runs can read them. One run printed them (FAILURES.md). Routing makes this
    worse than a single model would, because the text can reach more than one company. The router does not filter it.

## The models

24. **Flint here is OpenRouter's free tier.** In the interim's world it runs on Copperline's own machines. The free tier
    is slow and has a limit of 1,000 requests a day, so our times say little about Flint on your own hardware. B hit the
    50-minute limit on four tasks of five, and we did not try a longer one. Its $0 is the free tier's price: we did not
    measure what Flint costs to run.
25. **The interim's pool also had Sonnet 5.5,** between Haiku and Opus. The final leaves it out to keep the pool at
    three.
26. **The switch audit's judge is one model.** Gemini 4 Neon compares steps in an audit of calls made by cheaper
    models. Against our earlier judge, Opus 5.5, it picked the same step on 4 of 6 calls. Its verdicts are an opinion,
    not a measurement.
