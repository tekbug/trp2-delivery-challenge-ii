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
   gives the pass rate without it.
4. **`HELDOUT.md` was reformatted.** The introduction and links were changed after the list was first committed. The
   five ids and their order were not. The list as we received it is in commit `5e30792`.
5. **Runs overlapped.** Up to three trials ran at once on one laptop, on emulated `amd64` images. This makes
   wall-clock times longer and noisier than they would be alone. It also lets one run read a prompt cache that
   another paid for, which RESULTS.md measures ("Cache left by other runs").
6. **We changed the environment.** While the agent works, its container reaches only the model APIs, because Flint
   had downloaded the real fixes from GitHub and PyPI (EXPERIMENTS.md, E6). A published SWE-rebench score allows the
   open internet, so ours are not comparable with one.
7. **The block cannot stop a model remembering a fix** from its training. These are public repositories with public
   fixes. Our check looks for downloads and cannot see this.
8. **Each trial got 4 GB of memory,** where the tasks ask for 8 GB, because the machine has 8 GB for all containers.

## The router

9. **The policy was tuned on three tasks.** The numbers in it (3 good turns, 2 failed test runs, 3 failed commands)
   are reasoned choices that those runs did not contradict. Only the 5 exploring turns were set from a measurement,
   and it comes from the same three tasks.
10. **Thinking level `high` was never tried as a baseline.** A and Best both run at Pi's default, `medium`.
11. **The cost ceiling does not stop a sub-task that has started.** A sub-task is limited by turns and time, not by
    dollars. Code under `payments/` or `auth/` also stays on Opus past the ceiling, by design.
12. **The payments and auth floors were not exercised by a real task** unless RESULTS.md says otherwise. They are
    covered by unit tests. The floor reads paths from Pi's tools and from shell commands; a path written in a way the
    shell parser does not recognise would be missed.
13. **The break-even figure leaves out the trip back.** The router prices moving down now. It does not price having
    to return to Opus later, which is the dearer half (DESIGN.md). What prevents a costly round trip is the rules
    (no step down before the change is tested), not the estimate.
14. **`HOLD-NO-PAYBACK` cannot fire in this pool.** At these prices every move down pays back within 3 calls, and the
    rule acts above 10. It is tested in code, and no run has exercised it.
15. **Estimates guess the length of the reply** from the one before it. A call that writes far more than the last
    costs more than its estimate. The factor that turns Flint's token count into Opus's (1.8) comes from six switches
    in tuning, and Haiku's is assumed to be the same.
16. **The router cannot tell that a cheap model is wrong,** only that it is failing or slow. A model that confidently
    explores the wrong files looks the same as one making progress until the fifth turn.
17. **"Verified" means a test command passed after the last edit.** It does not mean the right tests were run. An agent
    that runs one narrow test can reach it too early.
18. **The `jev` engine was not evaluated.** It is built, tested against a stand-in, and swappable, but every number in
    RESULTS.md comes from the `rules` engine.
19. **Harbor does not count sub-tasks.** A sub-task is a Pi process of its own, so its tokens are in our records and
    not in Harbor's. RESULTS.md shows both.

## The models

20. **Flint here is OpenRouter's free tier.** In the interim's world it runs on Copperline's own machines. The free tier
    is slow and has a limit of 1,000 requests a day, so our times say little about Flint on your own hardware.
21. **The interim's pool also had Sonnet 5.5,** between Haiku and Opus. The final leaves it out to keep the pool at
    three.
22. **The switch audit's judge is one model.** Gemini 4 Neon compares steps in an audit of calls made by cheaper
    models. Against our earlier judge, Opus 5.5, it picked the same step on 4 of 6 calls. Its verdicts are an opinion,
    not a measurement.
