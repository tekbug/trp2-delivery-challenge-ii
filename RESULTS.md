# Results

`scripts/make_results.py` wrote this file from `runs/heldout/`, for the tasks in `HELDOUT.md`. Do not edit it by hand. To write it again:

```bash
python3 scripts/make_results.py --write RESULTS.md
```

## Configurations (heldout)

| | A | B | Best |
|---|---|---|---|
| Model asked for | anthropic/claude-opus-5-5 | openrouter/recursive/flint-v1.1:free | router/auto |
| Models that served calls | anthropic/claude-opus-5-5 | openrouter/recursive/flint-v1.1:free | anthropic/claude-haiku-5-5, anthropic/claude-opus-5-5, openrouter/recursive/flint-v1.1:free |
| Pi version | 1.8.0 | 1.8.0 | 1.8.0 |
| Thinking level | medium | medium | medium |
| Turn limit | 100 | 100 | 100 |
| Policy version | none: one model on every call | none: one model on every call | 1.0.0 |
| Runs | 5, one per task | 5, one per task | 5, one per task |
| Started (UTC) | 2026-12-12 | 2026-12-12 | 2026-12-12 |

## Summary (heldout, 5 tasks)

| | A | B | Best |
|---|---|---|---|
| Tasks passed | 2 of 5 | 2 of 5 | 2 of 5 |
| Pass rate, 95% interval | 12% to 77% | 12% to 77% | 12% to 77% |
| Total cost | $1.4376 | $0.0000 | $1.0253 |
| **Cost per passed task** (total ÷ passed) | **$0.7188** | **$0.0000** | **$0.5126** |
| of it, cached input | $0.1274 | $0.0000 | $0.0749 |
| of it, uncached input | $0.2631 | $0.0000 | $0.2817 |
| of it, output | $0.3283 | $0.0000 | $0.1561 |
| Cache hit rate | 92.1% | 88.5% | 82.9% |
| Median latency per LLM call | 4.0 s | 21.3 s | 3.6 s |
| Wall-clock time per task, mean | 3.8 min | 48.9 min | 6.1 min |
| Wall-clock time per task, median (range) | 1.4 min (1.1 min to 12.9 min) | 50.0 min (44.2 min to 50.0 min) | 2.0 min (1.1 min to 23.8 min) |
| Model switches, total (per task) | 0 (0.0) | 0 (0.0) | 6 (1.2) |
| LLM calls, total (per task) | 73 (14.6) | 310 (62.0) | 66 (13.2) |

The total is everything the configuration spent, failed tasks included. Uncached input includes cache writes. Wall-clock time is the agent's, without setup and the verifier.

Not passable here (Harbor's oracle, which applies the reference fix, fails them: `eval/oracle/`): sigma67__ytmusicapi-909_interface. Over the other 4 tasks: A 2/4; B 2/4; Best 2/4.

Best cost 71% of A's dollars and passed 2 tasks to A's 2.

## Per task (heldout)

| Task | A | B | Best | Best: calls on claude-opus-5-5 | Best: switches |
|---|---|---|---|---|---|
| nesquena__hermes-webui-330_interface | fail, $0.4940, 22 calls | fail (out of time), $0.0000, 51 calls | fail, $0.3128, 16 calls | 11/16 | 1 |
| pyinfra-dev__pyinfra-1679_interface | fail, $0.2070, 10 calls | fail (out of time), $0.0000, 40 calls | fail, $0.1050, 7 calls | 2/7 | 1 |
| copier-org__copier-2646 | pass, $0.3703, 22 calls | pass, $0.0000, 101 calls | pass, $0.2898, 17 calls | 12/17 | 1 |
| olofk__fusesoc-776_interface | pass, $0.1249, 10 calls | pass, $0.0000, 59 calls | pass, $0.1369, 13 calls | 8/13 | 1 |
| sigma67__ytmusicapi-909_interface | fail (not passable here), $0.2414, 9 calls | fail (not passable here), $0.0000, 59 calls | fail (not passable here), $0.1808, 13 calls | 8/13 | 2 |

Hidden tests passed: the tests the fix must make pass; the tests that passed before and must still pass. A task passes only when every one does.

| Task | Reference fix | A | B | Best |
|---|---|---|---|---|
| nesquena__hermes-webui-330_interface | 4 of 4; 4 of 4 | 4 of 4; 2 of 4 | 0 of 4; 4 of 4 | 4 of 4; 3 of 4 |
| pyinfra-dev__pyinfra-1679_interface | 3 of 3; 10 of 10 | 1 of 3; 10 of 10 | 0 of 3; 10 of 10 | 2 of 3; 10 of 10 |
| copier-org__copier-2646 | 1 of 1; 6 of 6 | 1 of 1; 6 of 6 | 1 of 1; 6 of 6 | 1 of 1; 6 of 6 |
| olofk__fusesoc-776_interface | 1 of 1; 14 of 14 | 1 of 1; 14 of 14 | 1 of 1; 14 of 14 | 1 of 1; 14 of 14 |
| sigma67__ytmusicapi-909_interface | 22 of 25; 0 of 0 | 22 of 25; 0 of 0 | 0 of 25; 0 of 0 | 22 of 25; 0 of 0 |

## Hidden tests that failed (heldout)

"Target" tests are the ones the fix must make pass. "Regression" tests passed before the change and must still pass.

| Task | Configuration | Target tests that failed | Regression tests that failed | Of these, fail with the reference fix too |
|---|---|---|---|---|
| nesquena__hermes-webui-330_interface | A | none | `test_skip_env_set_but_not_chat_ready_does_not_skip`, `test_skip_env_unset_leaves_default_false` | 0 of 2 |
| nesquena__hermes-webui-330_interface | B | `test_api_key_set_in_os_environ_after_apply`, `test_skip_env_1_and_chat_ready_marks_completed`, `test_skip_env_true_and_chat_ready_marks_completed`, `test_skip_env_yes_and_chat_ready_marks_completed` | none | 0 of 4 |
| nesquena__hermes-webui-330_interface | Best | none | `test_skip_env_unset_leaves_default_false` | 0 of 1 |
| pyinfra-dev__pyinfra-1679_interface | A | `test_load_ssh_config_proxyjump`, `test_proxyjump_propagates_connecttimeout` | none | 0 of 2 |
| pyinfra-dev__pyinfra-1679_interface | B | `test_connecttimeout_sets_timeout_kwarg`, `test_load_ssh_config_proxyjump`, `test_proxyjump_propagates_connecttimeout` | none | 0 of 3 |
| pyinfra-dev__pyinfra-1679_interface | Best | `test_proxyjump_propagates_connecttimeout` | none | 0 of 1 |
| sigma67__ytmusicapi-909_interface | A | `test_get_playlist_audiobook` (2 cases), `test_get_playlist_author` | none | 3 of 3 |
| sigma67__ytmusicapi-909_interface | B | all 25 | none | 3 of 25 |
| sigma67__ytmusicapi-909_interface | Best | `test_get_playlist_audiobook` (2 cases), `test_get_playlist_author` | none | 3 of 3 |

## Where Best did worse than A (heldout)

- pyinfra-dev__pyinfra-1679_interface: Best took longer than A (1.6 min vs 1.4 min).
- copier-org__copier-2646: Best took longer than A (23.8 min vs 12.9 min).
- olofk__fusesoc-776_interface: Best cost more than A ($0.1369 vs $0.1249).
- olofk__fusesoc-776_interface: Best took longer than A (2.2 min vs 1.1 min).

## Calls, tokens and dollars by model (heldout)

| Configuration | Model | Calls | Cached input tokens | Uncached input tokens | Output tokens | Cost |
|---|---|---|---|---|---|---|
| A | anthropic/claude-opus-5-5 | 73 | 1,221,680 | 105,262 | 32,828 | $1.4376 |
| B | openrouter/recursive/flint-v1.1:free | 310 | 7,656,576 | 994,019 | 137,971 | $0.0000 |
| Best | anthropic/claude-opus-5-5 | 41 | 748,744 | 112,427 | 15,590 | $1.0236 |
| Best | openrouter/recursive/flint-v1.1:free | 22 | 51,584 | 44,763 | 2,693 | $0.0000 |
| Best | anthropic/claude-haiku-5-5 | 3 | 10,088 | 10,136 | 646 | $0.0017 |

## Estimates against the bill (heldout, Best)

Before every call the router writes down what staying and switching would cost. "Billed" is the usage the provider reported, at its prices.

| Task, call | Switch | Prompt: expected / reported tokens | Already cached | Reply: expected / written | Stay, estimated | Switch, estimated | Billed | Off by |
|---|---|---|---|---|---|---|---|---|
| nesquena__hermes-webui-330_interface, 5 | flint-v1.1 to opus-5-5 | 33,628 / 32,045 | 1,310 | 250 / 183 | $0.0000 | $0.1731 | $0.1576 | -9% |
| pyinfra-dev__pyinfra-1679_interface, 5 | flint-v1.1 to opus-5-5 | 12,363 / 12,385 | 2,297 | 297 / 1,549 | $0.0000 | $0.0678 | $0.0819 | +21% |
| copier-org__copier-2646, 5 | flint-v1.1 to opus-5-5 | 10,214 / 9,894 | 2,297 | 349 / 180 | $0.0000 | $0.0580 | $0.0420 | -28% |
| olofk__fusesoc-776_interface, 5 | flint-v1.1 to opus-5-5 | 15,383 / 14,654 | 2,297 | 129 / 518 | $0.0000 | $0.0795 | $0.0726 | -9% |
| sigma67__ytmusicapi-909_interface, 2 | flint-v1.1 to haiku-5-5 | not priced: `RETRY-UP-TIER` after a failed call | 0 | 203 written | none | none | $0.0007 | n/a |
| sigma67__ytmusicapi-909_interface, 5 | haiku-5-5 to opus-5-5 | 10,641 / 10,683 | 2,297 | 240 / 101 | $0.0003 | $0.0580 | $0.0444 | -23% |

Median error in the size of the prompt: 3.1% (n=5) on switches, 0.3% (n=59) on other calls. Median error in dollars over every paid call: 20.8% (n=43); 34 of 43 were within 50%. Paid calls without a switch, added up: estimated $0.6147, billed $0.6261. A call that failed is left out.

## Best's calls, split by where they can lose to A (heldout)

| Task | Best | Cheaper-model calls | Audited: strongest better (major / minor) of judged | Switches up | Strongest-model calls right after a switch up | Sub-tasks (level 2): child calls, cost |
|---|---|---|---|---|---|---|
| nesquena__hermes-webui-330_interface | fail | 5 of 16 | 0 / 2 of 5 | 1 | 1 | 0 |
| pyinfra-dev__pyinfra-1679_interface | fail | 5 of 7 | 0 / 2 of 4 | 1 | 1 | 0 |
| copier-org__copier-2646 | pass | 5 of 17 | 0 / 3 of 4 | 1 | 1 | 0 |
| olofk__fusesoc-776_interface | pass | 5 of 13 | 0 / 3 of 5 | 1 | 1 | 0 |
| sigma67__ytmusicapi-909_interface | fail | 5 of 13 | 0 / 2 of 4 | 2 | 1 | 0 |

A sub-task's child starts fresh from a written spec, so it is the router's other handover: its calls are counted in every total above, and listed in the last column.

## Thinking at the moment of trouble (heldout)

Output tokens per call on anthropic/claude-opus-5-5: Best when `UP-EFFORT` fired 378 (n=6); Best otherwise 381 (n=35); configuration A 450 (n=73). The rules raise effort only when a step-up rule fires on the strongest model (planning/PAPER-NOTES.md, D1).

## Upstream lookups (heldout)

Upstream blocked: while the agent worked, its container could reach only the model APIs (`eval/harbor/upstream_block.py`). Attempts are commands that tried to fetch the project from GitHub or PyPI; found by `scripts/upstream.py`, which sees downloads, not what a model remembers from training.

| Configuration | Runs | Upstream blocked | Runs with an attempt | Attempts | Runs that reached upstream |
|---|---|---|---|---|---|
| A | 5 | 5 of 5 | 2 | 2 | none |
| B | 5 | 5 of 5 | 5 | 6 | none |
| Best | 5 | 5 of 5 | 0 | 0 | none |

## Cache left by other runs (heldout)

Anthropic's prompt cache belongs to the account, not the run. A run that starts within five minutes of another reads Pi's system prompt, and sometimes the task, from the cache the other run paid for. The costs above are what was billed; the last column is what they would be without this.

| Configuration | Runs that read such a cache | Tokens | It saved | Total $ without it |
|---|---|---|---|---|
| A | 3 of 5 | 6,891 | $0.0331 | $1.4706 |
| B | 0 of 5 | 0 | $0.0000 | $0.0000 |
| Best | 5 of 5 | 10,498 | $0.0504 | $1.0757 |

## Cache warming by Pi (heldout)

During a long test run Pi 1.8.0 re-reads the prompt every few minutes to keep Anthropic's cache alive, when that should save at least $0.05. It does so only when the session's own model declares a cache lifetime, so a routed session (`router/auto`) gets none. These requests reach none of the router's hooks. Their cost, from Pi's session file, is in every dollar figure above.

| Configuration | Runs with warming | Requests | Cost |
|---|---|---|---|
| A | 1 of 5 | 2 | $0.0105 |
| B | 0 of 5 | 0 | $0.0000 |
| Best | 0 of 5 | 0 | $0.0000 |

## Trials that ended in an exception (the verifier's reward decides pass or fail)

- nesquena__hermes-webui-330_interface x B: AgentTimeoutError: Agent execution timed out after 3000.0 seconds
- pyinfra-dev__pyinfra-1679_interface x B: AgentTimeoutError: Agent execution timed out after 3000.0 seconds
- copier-org__copier-2646 x A: NonZeroAgentExitCodeError: Command failed (exit 137): pi_instruction_f8876fe7ca8448618065169d37947f56="$PI_INSTRUCTION_F8876FE7CA8448618065169D3794 (the verifier still ran, and passed)
- olofk__fusesoc-776_interface x B: AgentTimeoutError: Agent execution timed out after 3000.0 seconds (the verifier still ran, and passed)
- sigma67__ytmusicapi-909_interface x B: AgentTimeoutError: Agent execution timed out after 3000.0 seconds

## Token totals: router records vs Harbor

| Task | Config | Router prompt tokens (cached) | Harbor input tokens (cached) | Router output | Harbor output | Of the router's: sub-task prompt / output |
|---|---|---|---|---|---|---|
| nesquena__hermes-webui-330_interface | A | 577801 (540441) | 577801 (540441) | 9958 | 9958 | 0 / 0 |
| nesquena__hermes-webui-330_interface | B | 1560619 (1230464) | 1560619 (1230464) | 22545 | 22545 | 0 / 0 |
| nesquena__hermes-webui-330_interface | Best | 431143 (373324) | 431143 (373324) | 3455 | 3455 | 0 / 0 |
| pyinfra-dev__pyinfra-1679_interface | A | 118429 (104830) | 118429 (104830) | 5905 | 5905 | 0 / 0 |
| pyinfra-dev__pyinfra-1679_interface | B | 1054058 (946432) | 1054058 (946432) | 33910 | 33910 | 0 / 0 |
| pyinfra-dev__pyinfra-1679_interface | Best | 46722 (28760) | 46722 (28760) | 3066 | 3066 | 0 / 0 |
| copier-org__copier-2646 | A | 401842 (377931) | 401842 (377931) | 8232 | 8232 | 0 / 0 |
| copier-org__copier-2646 | B | 2649382 (2494592) | 2649382 (2494592) | 27658 | 27658 | 0 / 0 |
| copier-org__copier-2646 | Best | 201051 (163153) | 201051 (163153) | 5372 | 5372 | 0 / 0 |
| olofk__fusesoc-776_interface | A | 77879 (67224) | 77879 (67224) | 2908 | 2908 | 0 / 0 |
| olofk__fusesoc-776_interface | B | 1606915 (1549056) | 1606915 (1549056) | 25477 | 25477 | 0 / 0 |
| olofk__fusesoc-776_interface | Best | 153191 (127810) | 153191 (127810) | 2505 | 2505 | 0 / 0 |
| sigma67__ytmusicapi-909_interface | A | 150991 (131254) | 150991 (131254) | 5825 | 5825 | 0 / 0 |
| sigma67__ytmusicapi-909_interface | B | 1779621 (1436032) | 1779621 (1436032) | 28381 | 28381 | 0 / 0 |
| sigma67__ytmusicapi-909_interface | Best | 145635 (117369) | 145635 (117369) | 4531 | 4531 | 0 / 0 |

Harbor counts the tokens in the parent Pi session only. A sub-task runs in a Pi process of its own, so its tokens are in the router's records (last column) and not in Harbor's.
