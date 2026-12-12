#!/usr/bin/env python3
"""Keep the agent from downloading the fix it is being asked to write.

SWE-rebench tasks are real GitHub issues that upstream has since fixed, and the task containers have
open internet access. Pinned Flint used it to fetch the fix itself (EXPERIMENTS.md, E1 and E6).

    python3 eval/harbor/upstream_block.py <task-dir>        # used by run.sh; prints the copy's path

Writes a copy of the task to eval/datasets/blocked/<task>/ (gitignored) whose task.toml puts the agent
phase on an allow-list: the model APIs and nothing else. Harbor's egress sidecar enforces it from
outside the task container; setup and the verifier keep the open network. The dataset is not changed.
What setup does while the network is still open is in copperline_pi.py (`install`).

PyPI is not on the list. It was at first, with pip told to refuse the project's later releases; Flint
then took the file's address from PyPI's JSON and fetched it with curl. Standard library only.
"""

from __future__ import annotations

import json
import re
import shutil
import sys
import tomllib
from pathlib import Path

ALLOWED_HOSTS = ["api.anthropic.com", "openrouter.ai", "host.docker.internal"]  # the last: local models
BLOCKED = Path(__file__).resolve().parents[2] / "eval" / "datasets" / "blocked"


def with_allowlist(toml: str, hosts: list[str]) -> str:
    """The same task.toml with the agent phase on an allow-list."""
    if (tomllib.loads(toml).get("agent") or {}).keys() & {"network_mode", "allowed_hosts"}:
        raise SystemExit("this task already sets an agent network policy; not overriding it")
    lines = f'network_mode = "allowlist"\nallowed_hosts = {json.dumps(hosts)}\n'
    new, n = re.subn(r"(?m)^\[agent\][ \t]*\n", lambda m: m.group(0) + lines, toml)
    if n == 0:
        new = toml.rstrip() + "\n\n[agent]\n" + lines
    if tomllib.loads(new)["agent"].get("allowed_hosts") != hosts:
        raise SystemExit("could not add the allow-list to task.toml")
    return new


def prepare(task: Path, root: Path = BLOCKED) -> Path:
    task = task.resolve()
    if not (task / "task.toml").exists():
        raise SystemExit(f"{task} is not a task directory; a blocked run takes one task, not a dataset")
    out = root / task.name
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(task, out)
    (out / "task.toml").write_text(with_allowlist((task / "task.toml").read_text(), ALLOWED_HOSTS))
    return out


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    print(prepare(Path(sys.argv[1])))
