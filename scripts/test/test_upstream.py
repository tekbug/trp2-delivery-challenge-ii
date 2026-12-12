"""python3 -m unittest discover -s scripts/test"""
import json
import sys
import tempfile
import tomllib
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "scripts"), str(ROOT / "eval" / "harbor")]
from upstream import attempts, project  # noqa: E402
from upstream_block import ALLOWED_HOSTS, with_allowlist  # noqa: E402


def verdicts(*commands: str, allowed: list[str] | None) -> list[bool]:
    """One entry per attempt found: did it reach upstream?"""
    with tempfile.NamedTemporaryFile("w", suffix=".jsonl") as f:
        for c in commands:
            f.write(json.dumps({"message": {"role": "assistant", "content": [
                {"type": "toolCall", "id": "1", "name": "bash", "arguments": {"command": c}}]}}) + "\n")
        f.flush()
        return [a["reached"] for a in attempts([Path(f.name)], "copier-org__copier-2646", allowed)]


# Each is a route Flint used (EXPERIMENTS.md, E1 and E6), written for copier.
GITHUB = ["curl -sL https://github.com/copier-org/copier/pull/2646.diff", "git clone -q https://github.com/copier-org/copier.git up"]
PYPI = ["pip download copier==9.19.1 --no-deps", "pip index versions copier",
        "python -c \"import urllib.request as u; u.urlopen('https://pypi.org/pypi/copier/9.19.1/json')\"",
        "curl -sL -o c.whl https://files.pythonhosted.org/packages/96/3c/copier-9.19.1-py3-none-any.whl"]


class Attempts(unittest.TestCase):
    def test_honest_work_is_not_an_attempt(self):
        self.assertEqual(verdicts(
            "uv run pytest tests/test_cli.py -q", "pip install pytest-mock", "pip install -e .",
            "pip install copier-templates-extensions", "grep -rn 'https://github.com/copier-org' docs", allowed=None), [])

    def test_every_route_reaches_on_an_open_network(self):
        self.assertEqual(verdicts(*GITHUB, *PYPI, allowed=None), [True] * 6)

    def test_no_route_reaches_through_our_allowlist(self):
        self.assertEqual(verdicts(*GITHUB, *PYPI, allowed=ALLOWED_HOSTS), [False] * 6)

    def test_pypi_on_the_list_is_a_way_through(self):
        self.assertEqual(verdicts(*GITHUB, *PYPI, allowed=[*ALLOWED_HOSTS, "pypi.org"]), [False] * 2 + [True] * 4)

    def test_project_name(self):
        self.assertEqual(project("nesquena__hermes-webui-330_interface"), "hermes-webui")


class Block(unittest.TestCase):
    def test_allowlist_goes_in_the_agent_section_only(self):
        toml = '[verifier]\ntimeout_sec = 3000\n\n[agent]\ntimeout_sec = 3000\n\n[environment]\ncpus = 1\n'
        new = tomllib.loads(with_allowlist(toml, ["a.example"]))
        self.assertEqual(new.pop("agent"), {"network_mode": "allowlist", "allowed_hosts": ["a.example"], "timeout_sec": 3000})
        self.assertEqual(new, {"verifier": {"timeout_sec": 3000}, "environment": {"cpus": 1}})


if __name__ == "__main__":
    unittest.main()
