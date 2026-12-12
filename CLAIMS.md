# Claims

What we claim about the router, how sure we are, and where to check. Every claim is about **these runs**: the five
held-out tasks, one run per task and configuration, policy v1.0.0. The percentage is how likely we think the claim is to
survive someone checking it.

| # | Claim | Sure | Evidence | Where it is weak |
|---|---|---|---|---|
| 1 | Best passed the same two tasks as A (copier and fusesoc) and cost $1.0253 against $1.4376, which is 29% less. Cost per passed task: $0.5126 against $0.7188 | 99% | `RESULTS.md`, `runs/heldout/` | It is arithmetic on ten runs, not a forecast |
| 2 | Most of that saving came from routing and not from chance | **65%** | Best was cheaper on 4 of 5 tasks and dearer on fusesoc | **Our weakest claim.** Giving one model the same prompt twice moved its cost between 38% less and 62% more (`EXPERIMENTS.md`, E4). Four of our five differences are inside that range; only pyinfra's, 49% less, is outside it |
| 3 | The saving came from Opus writing less, not from cheaper reading. Opus wrote 15,590 tokens in Best and 32,828 in A, worth $0.34 of the $0.41 saved | 95% | "Calls, tokens and dollars by model" in `RESULTS.md` | We can say where the money went, not why. Writing less may also mean checking less |
| 4 | Best was slower than A on 3 of 5 tasks | 99% | "Where Best did worse than A" in `RESULTS.md` | On pyinfra and fusesoc it waited for Flint, whose free tier is slow. On copier it was a test run that hit its own 20-minute limit, so that time says little about routing. Up to four runs shared one laptop |
| 5 | No call in Best's runs went to a model other than the one the router chose, and none went below a floor | 97% | 66 of 66 calls in `traces/heldout/`; `router/test/replay.test.ts` | No task touched `payments/` or `auth/`, so those two floors were never put to the test |
| 6 | Before a switch, the router knew the size of the new prompt to within 3% (median of 5), and the bill came in between 28% under and 21% over its estimate | 95% | "Estimates against the bill" in `RESULTS.md` | Five switches. One more, after a failed call, had no estimate. On other calls the dollar error is about 20%, because the reply length is a guess |
| 7 | At these prices, moving from Opus to Haiku pays at once, and coming back is the expensive part | 90% | The table in `DESIGN.md`, from `router/src/cost.ts` and `router/prices.json` | Arithmetic only. The router never moved down in a held-out run |
| 8 | Letting a cheap model read the code did no major harm. Of 22 of its steps compared with Opus's, the judge preferred Opus's in 12, the cheap model's in 3 and neither in 7, and called no difference major | 60% | `runs/heldout/*/best/audit/` | The judge is one model giving an opinion on single steps. It does not say whether a task would have passed |
| 9 | The router never edits a request. It chooses the model and the thinking level, and nothing else | 97% | `before_provider_request` in `router/src/index.ts`; `router/test/injection.test.ts` | A sub-task does get a written spec. None ran in the held-out tasks |
| 10 | No configuration downloaded a task's published fix or found a copy of it | 95% | "Upstream lookups" in `RESULTS.md`; `eval/harbor/upstream_block.py` | We cannot rule out memory. On hermes-webui, A (Opus) recalled the name of a setting from the real fix, which its task text never gave. It failed that task anyway |
| 11 | Pi keeps Anthropic's cache warm for A and not for a routed session. On copier that made Best write its prompt again for $0.085 | 95% | A's and Best's `pi-session.jsonl` for copier; Best's call 11 | One task had a long enough gap to show it |
| 12 | B (Flint alone) passed the same two tasks as A and Best for $0, at about 49 minutes a task against 3.8 and 6.1 | 99% | `RESULTS.md`, `runs/heldout/*/B/` | $0 is the price of a free service, not of running Flint: B sent 8.7 million prompt tokens in 310 calls, against 1.3 million in 73 for A. B hit the 50-minute limit on four tasks, so a longer limit could change its result |

## What we do not claim

- **That Best is as good as Opus.** Two passes out of five each fits a true pass rate anywhere from 12% to 77%.
- **That the router solves more tasks than Flint alone.** Both passed two. B wrote no code on the other three, but a
  near miss is still a fail.
- **That 29% would hold on other tasks,** or for a team's real work.
- **That stepping down saves money in practice.** It never happened in a scored run.
- **That the payments and auth floors have been proven in use.** They are tested in code only.
- **That the `jev` engine is better or worse than `rules`.** We did not evaluate it.
