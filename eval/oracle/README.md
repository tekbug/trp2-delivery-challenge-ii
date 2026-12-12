# Oracle runs: can each held-out task pass here at all?

Harbor's `oracle` agent applies each task's reference fix and runs the verifier, with no model
(`eval/harbor/run.sh oracle <task> <job>`). A task the oracle fails here cannot be passed by any
configuration on this machine, so its result says nothing about routing.

| Task | Oracle | Oracle: target tests passed | A (Opus 5.5) | A: target tests passed |
|---|---|---|---|---|
| copier-org__copier-2646 | pass | 1/1 | pass | 1/1 |
| nesquena__hermes-webui-330_interface | pass | 4/4 | fail | 4/4, but broke 2 of the 4 tests that passed before |
| olofk__fusesoc-776_interface | pass | 1/1 | pass | 1/1 |
| pyinfra-dev__pyinfra-1679_interface | pass | 3/3 | fail | 1/3 |
| sigma67__ytmusicapi-909_interface | **fail** | 22/25 | fail | 22/25 |

`sigma67__ytmusicapi-909_interface` fails with the reference fix. Its three failing target tests call
the live YouTube Music service, and the responses lack the page content the tests read
(`KeyError: 'contents'`). The same three tests, and no others, fail for A and for Best. On this machine the
task is unpassable for A, B and Best alike.

`nesquena__hermes-webui-330_interface` passes with the reference fix, but only because that fix knows the name of a setting
(`HERMES_WEBUI_SKIP_ONBOARDING`) which the task's `instruction.md` never gives: its "Interface" section is empty.

The tuning task `zauberzeug__nicegui-5858` fails with its reference fix too: `test_init` times out in the browser
(`tuning/`). Its result says nothing about routing either.

Each `heldout/<task>/` folder holds the oracle's verifier `report.json`, its `reward.txt`, and the
Harbor job it came from (`SOURCE.txt`). The reports of A's first runs (Sonnet 5.5) are in `eval/experiments/A-sonnet/heldout/<task>/verifier/`.
