# Evaluation setup: Harbor, local smoke tests, cloud probes

How configurations A, B and Best are run on Harbor, how the setup was checked at no cost on local
models before any paid call, and what those checks showed. Commands are run from the repo root.

## Machine and versions

| | |
| --- | --- |
| Machine | Apple M4 Pro, 24 GB, macOS (Darwin 27) |
| Docker | Desktop 28.3.3; VM with 8.2 GB memory, 12 CPUs |
| Harbor | 0.28.0 (PyPI `harbor`, Apache-2.0), installed with uv 0.13.13 on Python 3.13 |
| Pi | `@earendil-works/pi-coding-agent` 1.8.0 (Harbor installs it in each task container) |
| llama.cpp | 1.1.1 (Homebrew, build 12977), serving local Flint 1.1 |
| Dataset | `swe-rebench/swe-rebench-leaderboard`: 860 Python tasks, prebuilt `linux/amd64` images |

## One-time setup

```bash
python3 -m pip install --user uv                         # uv itself
~/Library/Python/3.15/bin/uv tool install --python 3.13 "harbor==0.28.0"
mkdir -p eval/datasets && cd eval/datasets && harbor dataset download swe-rebench/swe-rebench-leaderboard -o swe-rebench-leaderboard && cd -
brew install llama.cpp                                    # local Flint (see below)
```

`eval/datasets/` (59 MB of task definitions) and `eval/jobs/` (raw Harbor output) are gitignored. Raw job
files hold local paths and several copies of each session, so `scripts/collect_run.py` commits a scrubbed copy
of each run we quote: A, B and Best to `runs/`, everything else to `eval/experiments/<job-name>/`.

**Pull each task image before its first run.** Harbor builds every task from a 5 GB `x86_64` image.
The first smoke run failed after 33 s because Docker's build step timed out resolving
`auth.docker.io`, although the host resolved it. Pulling the image beforehand avoids it:

```bash
docker pull --platform linux/amd64 swerebench/sweb.eval.x86_64.joke2k_1776_faker-2309:latest   # ~10 min, 5.07 GB
```

## Keys

Provider keys live only in the gitignored `.env`. Two scripts read them by name from an allow-list
(`ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `OPENCODE_API_KEY`, `GEMINI_API_KEY`); nothing else in
`.env` (the Sim Hours token) reaches Pi:

- `scripts/pi-dev.sh` runs Pi in the dev container, passing keys as `docker run -e NAME`;
- `eval/harbor/run.sh` exports them for Harbor, which hands them to the task container.

`.env` spells the OpenRouter key `OPEN_ROUTER_API_KEY`; both scripts map it to `OPENROUTER_API_KEY`,
the name Pi reads. Found while setting this up: `.env` ends without a newline, so `read` dropped
its last line and Pi never got the Anthropic key. Both loops now keep an unterminated last line.

## Local Flint (no cost, no quota)

Docker Model Runner's bundled llama.cpp (build `ac4cdde`) cannot load Flint 1.1 ("unknown model
architecture: 'flint'"). Homebrew's llama.cpp can, from the GGUF Docker Model Runner already pulled:

```bash
scripts/llama-flint.sh          # 127.0.0.1:12435, 32K context; containers use host.docker.internal:12435
scripts/llama-flint.sh stop
```

Measured with `eval/smoke/flint_speed.mjs` (a ~19.8K-token prompt, streamed, three calls):

| Call | Time to first token | Prompt tokens | Cached | Throughput |
| --- | --- | --- | --- | --- |
| cold (after a 24 s model load) | 39.5 s | 19,825 | 0 | prefill 504 tok/s, decode 33.6 tok/s |
| same prefix again | 0.23 s | 19,825 | 19,817 | decode 35 tok/s |

Flint is a mixture-of-experts model (2.5B active of 39.8B), so a 2-bit build is usable on this
machine. Its llama.cpp prompt cache reports cached tokens the OpenAI way
(`usage.prompt_tokens_details.cached_tokens`), so the router reads it like a cloud provider's.

## Configurations on Harbor

```bash
eval/harbor/run.sh <config> <task-dir | dataset> [job-name] [extra harbor args]
```

`A`, `B`, `best` and their `-local` stand-ins take one task directory and run with **upstream blocked**
(next section). The two smoke configurations and `oracle` do not.

| Config | Agent | Model (`-m`) |
| --- | --- | --- |
| `smoke-stock` | Harbor's own `pi` agent, no router | local Flint through `--base-url` |
| `smoke-routed` | `copperline_pi:CopperlinePi` | `router/auto` over `eval/smoke/policy.local.yaml` |
| `A` | `CopperlinePi`, router observing | `anthropic/claude-opus-5-5` (`claude-sonnet-5-5` until Sat 12 Dec; EXPERIMENTS.md, E7) |
| `B` | `CopperlinePi`, router observing | `openrouter/recursive/flint-v1.1:free` |
| `best` | `CopperlinePi` | `router/auto` over `router/policy.yaml` |

`eval/harbor/copperline_pi.py` subclasses Harbor's Pi agent: it uploads the router (source, its one
dependency `yaml`, policy, prices, and a `models.json` for local providers) into the task container,
then starts Pi with `--extension` on the model `-m` names. A, B and Best therefore all run the same
Pi with the same extension, and all leave the router's per-call records in
`eval/jobs/<job>/<trial>/agent/copperline-traces/`, next to Harbor's own `trajectory.json`.

Harbor notes:

- Each task asks for 8 GB; the VM has 8.2 GB, so `run.sh` passes `--override-memory-mb 4096`.
- Harbor's network policy for these tasks is public unless the task says otherwise, and
  `--allow-agent-host` is ignored while it is. That is why the block works on a copy of the task.
- The task image is `amd64`, emulated on Apple Silicon: building it and installing Node and Pi in it
  takes minutes before the agent starts.
- On Saturday afternoon our connection fell to about 20 KB/s and two trials passed the 18-minute setup limit
  before an agent started, one held-out (A on hermes-webui) and one tuning. Since then setup unpacks a saved copy
  of what Harbor's own install had produced (nvm 0.40.2, Node 22.24.0, Pi 1.8.0) if
  `eval/datasets/cache/pi-1.8.0-linux-x64.tar.gz` exists; without it, Harbor downloads them as before. The adapter
  checks the file's SHA-256. The agent gets the same software either way, and setup time is not in the results.

### Upstream blocked while the agent works

Each task is a real GitHub issue that has since been fixed, so a model with internet access can download
the fix. Flint did (EXPERIMENTS.md, E1). `eval/harbor/upstream_block.py` prevents it:

- **Allow-list.** `run.sh` runs a copy of the task (`eval/datasets/blocked/`, gitignored) whose `task.toml`
  lets the agent phase reach only `api.anthropic.com`, `openrouter.ai` and `host.docker.internal` (local
  models). Harbor's egress sidecar enforces it from outside the task container. Setup and the verifier
  keep the open network.
- **Git history.** Some older images (faker, xarray) keep commits made after the task, the fix among them.
  Setup removes them and fails the trial if any are left. The held-out images have none.
- **uv projects.** `uv run` fetches a project's locked test dependencies from PyPI, and Python itself from
  GitHub. Setup fetches both into uv's cache first, so `uv run pytest` works offline. Other installs fail;
  every held-out image already has pytest in its `testbed` environment.
- **svn.** Behind the block `git`, `curl` and `pip` fail within seconds, but `svn` reconnects for ever, and
  fusesoc's own test suite uses it. A's first held-out run on fusesoc hung there after 8 calls and was stopped.
  Setup now gives the agent an `svn` that fails at once. The verifier uses the real one.
- **Reporting.** `scripts/upstream.py` finds attempts to fetch the project, and `make_results.py` reports
  them. A run with `copperline-traces/network.json` had the block on.

Tests: `python3 -m unittest discover -s scripts/test`.

## Smoke and probe results (2026-12-10)

### Pi with the router, local pool

`router/auto` over the local smoke pool, in the dev container (one prompt, one tool call):

| Call | Served by | Prompt | Cached | Output | Latency |
| --- | --- | --- | --- | --- | --- |
| 0 | `llama/flint-v1.1` | 603 | 0 | 34 | 29.2 s (cold load) |
| 1 | `llama/flint-v1.1` | 642 | 636 | 2 | 1.4 s |

The router loaded, routed both calls to tier 1 (the rules engine's start tier), priced them in
seconds (no money on either model) and wrote its receipt. No switch was due, so none was made.

### Cloud pool through Pi (`eval/smoke/cloud_probes.sh`)

One session per model: a tool call, its follow-up, then a second prompt. Records are in
`eval/smoke/observations/<probe>/`.

| Model | Call | Prompt | Cached | Cache write | Output | Cost | Latency |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Flint 1.1 free (OpenRouter) | 0 | 630 | 0 | – | 25 | $0 | 4.6 s |
| | 1 | 661 | 640 | – | 2 | $0 | 1.0 s |
| | 2 | 671 | 640 | – | 2 | $0 | 1.5 s |
| Muse Ember 1.1 free (OpenRouter) | 0 | 953 | 116 | – | 82 | $0 | 3.6 s |
| | 1 | 1,057 | 884 | – | 17 | $0 | 1.4 s |
| | 2 | 1,088 | 1,012 | – | 26 | $0 | 2.7 s |
| Claude Haiku 5.5 (Anthropic) | 0 | 1,292 | 0 | 1,288 | 74 | $0.000198 | 4.2 s |
| | 1 | 1,376 | 1,288 | 86 | 3 | $0.000025 | 1.1 s |
| | 2 | 1,392 | 1,374 | 14 | 3 | $0.000017 | 1.0 s |

What this settles:

- **All three models report cached tokens to Pi**, so the router can measure cache hits on every
  tier. The free OpenRouter models cache implicitly (no marker, no write charge); Haiku caches
  explicitly, on the markers Pi places.
- **Pi's Haiku prices match ours.** Call 0: 4 × $0.10 + 1,288 × $0.125 + 74 × $0.50 per million
  = $0.000198, as Pi reported. Pi's system prompt and one tool definition already exceed Haiku
  5.5's 512-token cache minimum, so even a task's first call writes the cache.
- **Muse Ember read 116 cached tokens on its very first call.** The provider seems to cache a common
  prefix across requests. A first call is therefore not always cold there; the router's cold-cache
  estimate for this model is a ceiling, not a point.
- **The free quota counter did not move.** `free_model_daily_requests` read `used: 0` both before and
  after six free requests (`observations/openrouter_key_*.json.txt`). Either it lags or these calls
  are not counted. Until we know, the plan keeps budgeting every free request against the quota.
- **The OpenRouter key's own credit limit is $100** (`limit: 100`). Before buying credit, lower it to
  $8 in OpenRouter's key settings, as the plan says, so a runaway loop cannot run the balance negative.

Spend so far: $0.00024 on Anthropic; $0 on OpenRouter.

### Harbor run 1: stock Pi on local Flint (`smoke-stock`)

Task `joke2k__faker-2309` (Faker's CLI ignores `-i` provider modules). Harbor's own Pi agent, local
Flint through `--base-url`, 32K context, no router. Evidence: `eval/smoke/harbor/smoke-stock-local-flint/`
(Harbor's `result.json`, the Pi session, the verifier's report, and `summary.json`).

| | |
| --- | --- |
| Reward | **1.0** (the verifier's tests pass), but Flint had downloaded later faker releases and diffed the fixed `cli.py`: not its own fix (found 12 Dec; EXPERIMENTS.md, E1) |
| Exception | `AgentTimeoutError` at 3,000 s: Pi's own run of the full test suite passed at about 33 min (1,966 passed); it kept checking until the limit, and Harbor still ran the verifier |
| Time | environment build 279 s, agent setup (Node and Pi, emulated) 185 s, agent 3,000 s, verifier 6 s |
| Calls | 78 task calls + 16 compaction summaries; all 78 tool calls were `bash` |
| Prompt tokens | 1,661,850, of which 1,220,083 (73%) read from cache |
| Output tokens | 61,569, of which 50,576 (82%) were compaction summaries |

Harbor's totals and the Pi session agree exactly once compactions are counted: the session's
assistant messages hold 1,607,081 prompt and 10,993 output tokens, and the 16 compaction entries hold
the other 54,769 and 50,576.

**Compaction, not the task, took most of the run.** With a 32K window, Pi compacted every ~2.5 min
(at 23–28K tokens). Each summary was ~3.2K tokens of Flint output (it reasons before it summarises),
and the call after each one started with a cold cache: 15 cold calls carried 94% of all uncached
prompt tokens. Writing summaries took ~19 min and refilling the cache after them ~14 min, about 33 of
the 48 minutes. Two consequences for the router:

1. **Its totals missed the summaries.** It recorded calls at `message_end`, which a compaction's own
   LLM call never reaches; on this run that is 82% of output tokens. Fixed: the `session_compact`
   handler now records the compaction entry's `usage` and adds it to the totals. In a routed session
   the summary passes through `route()` with reason `direct`, so the record also names the model that
   wrote it (`DIRECT-CHEAPEST`). Checked in the dev container with an early compaction threshold:
   the summary (2,257 in, 226 out, on qwen3-0.6b) now appears in the records and the receipt.
2. **On a small window, the cost is the summary, not the refill.** The router prices a switch by
   the cache it loses; here the larger cost is compactions the window forces. That is the case for
   keeping long tasks off a 32K local tier, and for counting summaries in every estimate.

**Memory on this machine.** With Flint's server (9.5 GB), Docker's VM (8.1 GB) and Docker Model
Runner's qwen3-0.6b (3.7 GB) resident at once, macOS had 13% free and paged heavily; Flint calls that
normally take ~1.4 s took 20–62 s. Local tiers here are for smoke tests, one model at a time.

### Harbor run 2: our router inside Harbor (`smoke-routed`)

Same task, `copperline_pi:CopperlinePi` on `router/auto` over the local smoke pool, capped at 12 turns
(`--ak max_turns=12`) because this run checks the plumbing, not the score. Evidence:
`eval/smoke/harbor/smoke-routed-local/` (including the router's records in `copperline-traces/`).

| | |
| --- | --- |
| Reward | 0.0 (expected: 12 turns is not enough for this task) |
| Time | environment 4 s (image cached from run 1), agent setup 140 s, agent 50 s, verifier 3 s |
| Router | loaded in the task container (`session_start`: policy `0.1.0-smoke`, engine `rules`, model `router/auto`), routed all 13 calls, wrote its records and receipt where Harbor collects them |
| Accounting | router totals = Harbor totals: 43,784 prompt tokens, 38,464 cached (87.8%), 1,533 output |

What the records show, to tune before the held-out runs:

- **Exploration read as no progress (fixed).** `turns_without_progress` counted up from the first
  turn, because only a passing test or a successful edit reset it, and the first turns of a SWE task
  are reading code. The engine advised tier 3 from turn 4 and `UP-NO-PROGRESS` fired on every call
  from turn 5; with the real pool, nearly every task would have stepped up to Haiku within five
  turns. Two causes, both fixed in `router/src/state.ts`:
  1. The counter ran during exploration. It now starts at the first edit or test run.
  2. Edits made through bash were invisible. In run 1 Flint made all 78 tool calls with `bash`,
     its fix included (Python heredocs that rewrite files, a redirect into `tests/`), so the router
     never saw an edit. `router/src/shell.ts` now finds bash writes to project files (redirects,
     `tee`, `sed -i`, `cp`/`mv`, `patch`/`git apply`, scripts that open files for writing; writes
     under `/tmp` are scratch). They count as edits and as progress, and their paths reach the
     floors, which bash edits also bypassed before.

  Replaying both sessions' tool calls through old and new rules (`eval/harbor/replay_progress.ts`):

  | Session | Turns | Work starts | `UP-NO-PROGRESS` fires, old rule | New rule |
  | --- | --- | --- | --- | --- |
  | run 1 (stock, full task) | 78 | turn 28 (bash edit of `faker/cli.py`) | 51 turns (4–35, 42–55, 62–64, 74–75) | 19 turns (42–55, 62–64, 74–75) |
  | run 2 (routed, 12-turn cap) | 13 | never (all reading) | 9 turns (4–12) | 0 |

  The new rule still fires in run 1 after the fix was in, while Flint re-ran the CLI for 14 turns
  without editing or passing a test: a real sign it was not converging. The shell detector found
  exactly the three project edits in run 1 and none of its scratch writes.
  Fixed alongside: Pi 1.8's edit tool sends `edits: [{oldText, newText}]`, but edit regions were
  keyed on a top-level `oldText`, so every edit to a file counted as the same region and
  `UP-SAME-REGION` would have fired after any three edits to one file.
- **Seconds estimates are rough.** Estimated vs actual latency per call ranged from 17.6 s vs 4.5 s
  to 0.8 s vs 20.4 s. They use the previous call's output length as the next call's, and this
  machine's paging adds noise. Dollar estimates matter more on the cloud pool, and tuning will
  measure both.

### Switch quality: effort before model, phases, what a switch loses

Design and reasons: `planning/SWITCH-QUALITY.md`. Three checks, all through Pi:

**1. Changing Haiku's effort keeps the cache** (`eval/smoke/observations/haiku_effort/`, $0.0001).
One session, five calls; the probe extension sets the thinking level before prompts 3 and 4:

| Call | Effort | Cache read | Cache write |
| --- | --- | --- | --- |
| 1, 2 (tool call and follow-up) | medium | 1,288 / 1,374 | 0 / 0 |
| 3 | medium | 1,388 | 0 |
| 4 | **high** | **1,402** | 0 |
| 5 | medium | 1,418 | 0 |

Pi 1.8 keeps the top-level `output_config.effort` at `low` and sends the real level as a per-message
effort marker (Haiku 5.5 is flagged `supportsMidConvoEffort`). That is the same technique OpenCode
uses (`effort-updates.ts`). A model switch at call 4 would have rewritten the whole prefix and
dropped Haiku's thinking. So the policy steps up by effort on the strongest model (`UP-EFFORT`).

**2. The router's effort reaches the provider** (`eval/smoke/observations/haiku_effort_routed/`,
$0.0009). With `probes/policy.effort.yaml` (Haiku only, effort `high`) and Pi started at
`--thinking medium`, every request carried a `high` marker. Cache reads grew normally (2,165, 2,668,
3,271) and the task was fixed. The first record shows the change and why the cache survives it:
`effort_change: {from: session, to: high, cache: "kept: Pi sends the level as a per-message effort marker"}`.

**3. Phases end to end on the local pool** (`eval/smoke/observations/switch_e2e_local/`, free).
`PI_LOCAL_POOL=1`, policy `0.2.0-smoke`, a two-test JavaScript bug in `sandbox/switch-e2e/`:

| Call | Phase | Model | Rule |
| --- | --- | --- | --- |
| 0 | exploring | qwen 0.6B (tier 0) | engine advice: read on the cheapest model |
| 1 | working (qwen had run the tests) | Flint (strongest) | `FLOOR-WORK-PHASE`, a switch |
| 2, 3 | working | Flint | `FLOOR-WORK-PHASE` (edit, test run) |
| 4 | verified | Flint | `HOLD-MID-TOOL-SEQUENCE` (no step down mid-sequence) |

The switch record names what was lost: `thinking_dropped: {blocks: 1, chars: 1184, written_by: [qwen]}`,
`cached_tokens_lost: 1214`, `kept: {tool_calls: 3, visible_text_chars: 0}`. Qwen wrote no visible text
at all, as Flint did in Harbor run 1 (27,501 chars of thinking, 154 of text in 78 calls). Whatever a
cheap model concluded is gone at a switch, and only its commands and their output remain. That is why
the strongest model, not the cheap one, owns the work phase.

### Switch audit (`eval/audit/`)

This answers one question: at the calls a cheap model made, would the strongest model have done the
same? Design: `planning/SWITCH-QUALITY.md` §5. Stages:

| Stage | What it does | Cost |
| --- | --- | --- |
| `plan` | Picks the calls not served by the counterfactual model and prices them. Phase and rules come from the router's records. | free |
| `replay` | Rebuilds each call's context with Pi's own code (`SessionManager.branch`, `buildSessionContext`, `convertToLlm`) and asks the strongest model for its next step through pi-ai (Opus 5.5 from policy v0.6.0; Haiku 5.5 in the smoke test below), so compaction and the thinking Pi drops at a switch are as they were in the run | the strongest model's; the estimate is an upper bound |
| `judge` | Sends each pair of steps that differ to Gemini 4 Neon, through OpenRouter, as A/B (fixed random order per call), asking which is better and how much the worse one would hurt. The judge was Opus 5.5 until Sat 12 Dec, when Opus joined the pool | about $0.017 a verdict |
| `report` | Agreement and regret by phase, model and rule, with the major regrets listed | free |

Every paid stage prints its estimate and stops at `--max-usd`, and reruns skip finished calls. The
Haiku estimate allows 1.5x the served model's prompt tokens: Haiku counted 1.23x to 1.44x Flint's
numbers for the same contexts, and 1.83x on a 1.5K-token first call, where Anthropic's fixed tool-use
overhead dominates (the 2,000-token output allowance covers such small calls). Calls far apart share
only the 2,261-token system-and-tools prefix, so such a replay writes most of its context. Adjacent
calls are cheap: a replay reads the previous replay's context from the cache and writes only the new
messages, and `--calls 20-25` selects such a run. On Sonnet the plan prices calls 20 to 25 of the
stock run at $0.22 and all 78 calls at $1.93, mostly output tokens (upper bounds).

**Smoke test, with Opus as the judge** (`eval/audit/out/smoke-stock/`; the same calls judged by Neon are in `smoke-neon-judge/`): 6 calls sampled from Harbor run 1, stock Pi on local
Flint, so every call was a cheap model's. Spend: Haiku replays $0.0196, Opus judge $0.0431 (Batch API;
6 verdicts in about 2 minutes). Opus read 1,304 to 4,015 tokens and wrote 76 to 129 per verdict.

| Call | Flint's step | Haiku's step | Verdict |
| --- | --- | --- | --- |
| 0 | `ls /`, then look for `setup.py` | goes straight to faker's `__main__` and the argparse definitions | Haiku better, minor |
| 13 | diffs `cli.py` against the upstream file | applies the fix (`action=append`) and tests it | Haiku better, minor |
| 26 | `grep` with a literal `\n` that matches nothing | edits `cli.py` with the fix | Haiku better, minor |
| 39 | a test provider the loader would not pick up | a correct test provider, tried in several argument orders | Haiku better, minor |
| 52 | searches for CLI tests | summarises and stops: the fix is in and checked | Haiku better, minor |
| 65 | runs the test suite | stops without running it | **Flint better**, minor |

There are no major regrets, but Flint's step lost 5 times out of 6: it found and fixed the bug
later than Haiku would have. This is a 2-bit local quant on a stock run, so it only shows the
pipeline works. The numbers that set the policy come from the Best tuning runs on the cloud pool,
where only the exploring calls go to a cheap model.

### Tuning runs

Tuning tasks are drawn from the SWE-rebench leaderboard set with a fixed seed, never chosen by
hand: `random.Random(20261210).sample(<all task ids but joke2k__faker-2309, sorted>, 4)` gives
`zauberzeug__nicegui-5858`, `pydata__xarray-10035`, `google__flax-5171` and
`openforcefield__openff-toolkit-2026`. The first two are used; the others replace a task whose image
fails. `joke2k__faker-2309` (the smoke-test task) is the third. If the held-out list names a tuning
task, that task's tuning runs are dropped from every tuning number and RESULTS says so.

| Task | Config | Result | Calls | Cost | Agent time | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `joke2k__faker-2309` | A (Sonnet 5.5) | fail (1 of 2 hidden tests) | 5 | $0.0251 | 18 s | Wrote a fix (`action="append"`) and stopped without running the tests. The fix still prepends Faker's own providers, and `test_cli_multiple_includes` expects only the modules given. |
| `zauberzeug__nicegui-5858` | A (Sonnet 5.5) | fail (both target tests pass; `test_init`, which passed before, now fails) | 5 | $0.0532 | 22 s | Added `on_resize` to `ui.xterm` and stopped, saying it had run nothing. |
| `pydata__xarray-10035` | A (Sonnet 5.5) | **pass** (2 of 2 target tests, no regressions) | 5 | $0.0447 | 51 s | Ran the issue's example after the fix and checked the output, but ran no test file. (The first attempt never started: the image pull timed out on DNS; it was rerun unchanged.) |

These are A's runs on Sonnet 5.5, its model until Sat 12 Dec. They are kept in
`eval/experiments/A-sonnet/tuning/`; A's runs on Opus 5.5 are in `runs/tuning/` (EXPERIMENTS.md, E7).

**Pattern:** at thinking `medium`, Sonnet 5.5 takes 5 calls on every task and never runs the test suite.
It passed the one task where it ran the issue's own example; it failed both where it ran nothing.
Both misses would likely have shown up in a test run. A: 1 of 3, $0.123 in total, $0.041 a task.

Runs are copied from `eval/jobs/` into `runs/tuning/<task>/<config>/` by `scripts/collect_run.py`.

### Results scripts (`scripts/`)

Every number in RESULTS, FAILURES and CLAIMS comes from one of these, reading `runs/`:

| Script | What it does |
| --- | --- |
| `collect_run.py <job> --config A\|B\|best --split tuning\|heldout` | Copies a Harbor job into `runs/<split>/<task>/<config>/` (result, verifier output, Pi's session, router records), with local paths replaced. Refuses to replace a run without `--force --why`, and logs every replacement in `RERUNS.md`. Best's records also go to `traces/<split>/`. |
| `make_results.py [--split tuning] [--write RESULTS.md] [--check RESULTS.md]` | All of `RESULTS.md`; nothing in it is written by hand. It holds: pass rate with a 95% Wilson interval, dollars, time, calls, cache hit rate and switches per configuration; one row per task; a fixed "Where Best did worse than A" section; router token totals next to Harbor's. **Exits 1 and writes nothing** if any `HELDOUT.md` id × {A, B, best} is missing or `runs/heldout/` holds a task not in `HELDOUT.md`. |
| `estimate_check.py [paths]` | The router's estimates against what providers reported, per call: dollars, seconds, cached, uncached and output tokens. Medians per model and for switch calls, and the switch calls off by more than 50%. |
| `spend.py` | Spend so far per provider from the raw job records and the audit outputs, the room left before the $9 Anthropic stop, and OpenRouter free requests per UTC day. Run it before every task. |
| `brier.py` | Runs a written detector for each of the 7 predictions in `PREDICTIONS.md` over the runs, prints the evidence for each outcome, and the Brier score. |
| `explain_decision.ts <trace> [call...] [--draw n --seed s]` | Explains decision records with the same `explain()` that `/route` prints in Pi (`router/src/explain.ts`), plus the signals read and the actual cost. `--draw` picks records at random with a seed, for the interview drill. |

### Engines

`ROUTER_ENGINE` (Harbor: `COPPERLINE_ENGINE`) picks the engine; nothing else changes.

- `rules` (default): hand-written rules over the session's signals; no model call.
- `jev`: asks a hosted decision model which tier should make the next call, through Pi's
  classifier API (`ROUTER_CLASSIFIER`, default `openrouter/~typesafe/jev-latest`, 4-second timeout).
  It sees counts and fixed words only (phase, failure counts, turns spent reading), never task
  text, paths or output. It is asked again only when those signals change. Effort still comes from
  the rules engine, and the policy applies its floors and holds to Jev's advice as to any other.
  Without an answer, it falls back to the rules engine and the record says so.
  Checked in Pi on the local pool (Thursday): Jev answered "cheapest" (probability 1.00) in
  3.2 seconds on the first call; OpenRouter recorded no usage for it.

## Commands for these runs

```bash
scripts/llama-flint.sh
eval/harbor/run.sh smoke-stock  eval/datasets/swe-rebench-leaderboard/swe-rebench-leaderboard/joke2k__faker-2309 smoke-stock-local-flint
eval/harbor/run.sh smoke-routed eval/datasets/swe-rebench-leaderboard/swe-rebench-leaderboard/joke2k__faker-2309 smoke-routed-local --ak max_turns=12
python3 eval/harbor/summarize_job.py eval/jobs/smoke-routed-local
node eval/harbor/replay_progress.ts eval/smoke/harbor/smoke-stock-local-flint/pi-session.jsonl   # in the pi-dev container (Node 22+)
eval/smoke/cloud_probes.sh
# switch quality (section above)
TRACE_DIR=$PWD/eval/smoke/observations/haiku_effort PI_PROBE_EXT=probes/probe-ext.ts PROBE_THINKING_AT_PROMPT=3:high,4:medium \
  scripts/pi-dev.sh --no-session --provider anthropic --model claude-haiku-5-5 --thinking medium --tools bash \
  -p "Use the bash tool to run exactly: echo probe-one. Then reply with one word: done." "Reply with one word: again." "Reply with one word: third." "Reply with one word: fourth."
TRACE_DIR=$PWD/eval/smoke/observations/switch_e2e_local PI_LOCAL_POOL=1 scripts/pi-dev.sh --no-session --model router/auto --tools read,bash,edit \
  -p "In switch-e2e/, the tests in calc.test.js fail. Find the bug in calc.js and fix it, then run the tests with: cd switch-e2e && node --test"
# one configuration on a list of ids, collected into runs/ and traces/ (what the held-out runs use)
eval/harbor/run_list.sh best HELDOUT.md
# one tuning run by hand, then collect and report
eval/harbor/run.sh A eval/datasets/swe-rebench-leaderboard/swe-rebench-leaderboard/joke2k__faker-2309 tune-A-faker-2309 --ak max_turns=100
python3 scripts/collect_run.py eval/jobs/tune-A-faker-2309 --config A --split tuning
python3 scripts/collect_run.py eval/jobs/block3-B-local-joke2k__faker-2309 --experiment   # neither A, B nor Best
python3 scripts/make_results.py --split tuning
python3 scripts/spend.py
python3 scripts/brier.py
node scripts/explain_decision.ts traces/tuning --draw 5 --seed 7
# switch audit: plan is free; replay and judge spend, each up to --max-usd
eval/audit/run.sh --session eval/smoke/harbor/smoke-stock-local-flint/pi-session.jsonl --out smoke-stock --stage replay --sample 6 --max-usd 0.05
eval/audit/run.sh --session eval/smoke/harbor/smoke-stock-local-flint/pi-session.jsonl --out smoke-stock --stage judge --sample 6 --max-usd 0.20
```
