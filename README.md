# The Routed Harness: a model router for Pi

A Pi extension that picks a model for every LLM call. A free model reads the code, the strongest model writes and
debugs the change, and every switch is priced before it happens and recorded after.

| Configuration | Model |
|---|---|
| A | Claude Opus 5.5 on every call (the strongest in the pool) |
| B | Flint 1.1 on every call (the cheapest, free on OpenRouter) |
| **Best** | `router/auto`: this plugin with the `rules` engine, over Flint 1.1, Claude Haiku 5.5 and Claude Opus 5.5 |

## Versions

| | |
|---|---|
| Pi | `@earendil-works/pi-coding-agent` **1.8.0** |
| Harbor | **0.28.0** |
| Agent adapter | `copperline_pi:CopperlinePi` (`eval/harbor/copperline_pi.py`), a subclass of Harbor's own Pi agent |
| Dataset | `swe-rebench/swe-rebench-leaderboard` |

## Install the plugin

From the repository root. Run Pi in a container: it has no permission prompts.

```bash
npm install -g @earendil-works/pi-coding-agent@1.8.0 && npm ci --prefix router && pi install ./router
```

Then start it with `pi --model router/auto`. It needs two keys in the environment: `ANTHROPIC_API_KEY` and
`OPENROUTER_API_KEY`. Without one of them, that provider's models are left out of the pool.

| Inside Pi | |
|---|---|
| `/route` | Explains the last five decisions |
| `/route receipt` | What each model did and cost, and an estimate of the same tokens on Opus |
| `/route off` | Stops routing and pins Opus 5.5. `/route on` resumes |

## Run a configuration on a list of tasks

```bash
eval/harbor/run_list.sh best HELDOUT.md
```

The first argument is `A`, `B` or `best`. The second is a file with task ids in it, or the ids themselves. It reads the
two keys from `.env`, runs each task through Harbor, and copies the results to `runs/` and `traces/`. Setup (Harbor,
the dataset, the task images) is in `eval/README.md`.

`RESULTS.md` is written entirely by a script, from `runs/`. Write it, then run the tests, which fail if the file differs from
what the script writes:

```bash
python3 scripts/make_results.py --write RESULTS.md
```

```bash
node --test router/test/*.test.ts && python3 -m unittest discover -s scripts/test
```

## Where things are

| | |
|---|---|
| `POLICY.md`, `router/policy.yaml` | The routing rules in plain words, and the file the router enforces |
| `DESIGN.md` | Engines, routing levels, the cost model, what a switch loses |
| `RESULTS.md`, `runs/`, `traces/` | A, B and Best on the held-out tasks (a generated file), the run files, and one record per Best decision |
| `PREDICTIONS.md`, `FAILURES.md` | What we predicted would fail, and what did |
| `CLAIMS.md`, `KNOWN_GAPS.md` | What we claim and how sure we are, and what we know is missing |
| `MEMO.md` | One page for Copperline's VP of Engineering |
| `EXPERIMENTS.md`, `eval/` | Every other run, the switch audit, and how the evaluation works |
| `router/src/`, `router/test/` | The plugin and its tests |
| `planning/`, `interim/` | Working notes, and the interim's simulated world. Both describe earlier model pools |

To have a saved decision explained in plain words: `node scripts/explain_decision.ts <trace file> <call number>`.

## Credit

| Ours | Built on | Licence | What is ours |
|---|---|---|---|
| `router/src/engines/jev.ts` | Pi 1.8.0's example `jev-router.ts` | MIT | The question, the numbers-only state, when it is asked again, the fallback, and putting it behind a policy. The example rates the first prompt; this rates the session |
| `eval/harbor/copperline_pi.py` | Harbor 0.28.0's Pi agent | Apache-2.0 | Uploading the router, the key allow-list, loading the extension, and preparing the upstream block. The install and the shape of the command line are Harbor's |

Everything else in `router/` and `scripts/` is ours. The router's one dependency is `yaml` 2.9.1. Two ideas came from
reading other work: raising effort in place of changing model (OpenCode, OpenRouter's Auto router), and
handing work over with a fresh written spec (`planning/PAPER-NOTES.md`).
