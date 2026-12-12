"""python3 -m unittest discover -s scripts/test"""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
from collect_run import with_outcome  # noqa: E402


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


if __name__ == "__main__":
    unittest.main()
