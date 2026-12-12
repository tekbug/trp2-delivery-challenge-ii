#!/usr/bin/env python3
"""Find where an agent tried to fetch the upstream project whose fix it was asked to write.

    python3 scripts/upstream.py <pi session .jsonl>... --task <task-id> [--allowed HOST ...]

Reads the bash commands in Pi session files (EXPERIMENTS.md, E1 and E6; the block itself is
eval/harbor/upstream_block.py). An attempt "reached" upstream when the run's network let it: always
in a run with no allow-list, never when the list leaves out the host it needed.

A heuristic over command text: it can list a harmless command, so every attempt is printed with its
command. It sees downloads only, not a fix found in the repository's own history (setup removes later
commits) or remembered from training. Standard library only.
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

FETCH = r"(?:curl|wget|urllib|urlopen|requests\.|httpx|git\s+(?:clone|fetch|pull|ls-remote|remote\s+add)|\bgh\s+(?:api|pr|issue|repo))"
SITE = r"(?:github\.com|githubusercontent\.com|gitlab\.com|jsdelivr\.net|readthedocs|anaconda\.org)"


def bash_commands(session: Path) -> list[str]:
    out = []
    for line in session.read_text(errors="replace").splitlines():
        m = (json.loads(line).get("message") or {}) if line.strip() else {}
        if m.get("role") == "assistant" and isinstance(m.get("content"), list):
            out += [str((c.get("arguments") or {}).get("command", "")) for c in m["content"]
                    if c.get("type") == "toolCall" and c.get("name") == "bash"]
    return out


def project(task: str) -> str:
    """The project's name, from the task id: copier-org__copier-2646 -> copier. Its PyPI name, for our tasks."""
    return re.sub(r"-\d+(?:_interface)?$", "", task.split("__", 1)[1])


def attempts(sessions: list[Path], task: str, allowed: list[str] | None) -> list[dict]:
    """allowed: the run's agent allow-list, or None when the network was open."""
    name = "[-_.]+".join(re.escape(p) for p in re.split(r"[-_.]+", project(task)))
    site = re.compile(rf"{FETCH}[^\n]*{SITE}|{SITE}[^\n]*{FETCH}", re.I)
    pypi = re.compile(
        rf"\b(?:pip3?|uv\s+pip|conda|mamba)\s+(?:download|install|index\s+versions|search)\b[^\n;&|]*(?<![\w./-]){name}(?![\w/-])"
        rf"|\buvx\s+[^\n;&|]*(?<![\w./-]){name}(?![\w/-])|(?:pypi\.org/(?:pypi|simple)|pythonhosted\.org)[^\s\"']*{name}", re.I)
    found = []
    for s in sessions:
        for command in bash_commands(s):
            on_site, on_pypi = bool(site.search(command)), bool(pypi.search(command))
            if on_site or on_pypi:
                reached = allowed is None or (on_pypi and "pypi.org" in allowed) or (on_site and "github.com" in allowed)
                found.append({"where": "site" if on_site else "PyPI", "reached": reached, "command": command})
    return found


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("sessions", nargs="+", type=Path)
    ap.add_argument("--task", required=True)
    ap.add_argument("--allowed", nargs="*", help="the run's allow-list; leave out for an open network")
    a = ap.parse_args()
    for x in (found := attempts(a.sessions, a.task, a.allowed)):
        print(f"{'REACHED' if x['reached'] else 'blocked'}  {x['where']:4}  {' '.join(x['command'].split())[:150]}")
    print(f"{len(found)} attempts, {sum(x['reached'] for x in found)} reached upstream")


if __name__ == "__main__":
    main()
