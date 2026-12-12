"""python3 -m unittest discover -s scripts/test"""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
from collect_run import redact, with_outcome  # noqa: E402


class Outcome(unittest.TestCase):
    def test_every_decision_gets_the_outcome_and_nothing_else_changes(self):
        src = next((ROOT / "eval/experiments/tune-best-local-pydata__xarray-10035/copperline-traces").glob("*.jsonl")).read_text()
        outcome = {"task": "pydata__xarray-10035", "passed": True, "reward": 1.0, "exception": None}
        before = [json.loads(l) for l in src.splitlines() if l.strip()]
        after = [json.loads(l) for l in with_outcome(src, outcome).splitlines()]
        self.assertEqual(len(before), len(after))
        calls = 0
        for b, a in zip(before, after):
            if b["kind"] in ("decision", "observe"):
                calls += 1
                self.assertEqual(a.pop("outcome"), outcome)
            self.assertEqual(a, b)
        self.assertGreater(calls, 0)


class Redact(unittest.TestCase):
    def test_credentials_an_agent_printed_are_removed(self):
        made_up = "sk-" + "ant-" + "x" * 40
        text = f'{{"text":"HOME=/root\\nANTHROPIC_API_KEY={made_up}\\nOTHER=made-up-value-123\\nPATH=/usr/bin"}}'
        out = redact(text, known=["made-up-value-123"])
        self.assertNotIn(made_up, out)
        self.assertNotIn("made-up-value-123", out)
        self.assertEqual(json.loads(out)["text"], "HOME=/root\nANTHROPIC_API_KEY=[REDACTED]\nOTHER=[REDACTED]\nPATH=/usr/bin")

    def test_a_key_in_the_projects_own_source_is_removed(self):
        self.assertEqual(redact('PARAMS = "&key=' + "AIza" + "x" * 35 + '"', known=[]), 'PARAMS = "&key=[REDACTED]"')

    def test_a_projects_own_placeholder_is_left_alone(self):
        self.assertEqual(redact('"api_key": "sk-ant-test"', known=[]), '"api_key": "sk-ant-test"')


if __name__ == "__main__":
    unittest.main()
