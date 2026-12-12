"""python3 -m unittest discover -s scripts/test"""
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import brier  # noqa: E402
from runlib import load_run  # noqa: E402

EXP = ROOT / "eval" / "experiments"


class Detectors(unittest.TestCase):
    def test_subtask_calls_are_not_double_counts(self):
        runs = [load_run(EXP / "tune-best-local-pydata__xarray-10035", "x")]
        self.assertTrue(any(c["subtask"] for c in runs[0].calls()))
        self.assertEqual(brier.d4_cached_zero(runs)[0], 0)
        self.assertEqual(brier.d6_double_count(runs)[0], 0)

    def test_a_call_recorded_twice_is_found(self):
        run = load_run(EXP / "tune-best-local-pydata__xarray-10035", "x")
        run.records.append(next(r for r in run.records if r.get("actual")))
        self.assertEqual(brier.d6_double_count([run])[0], 1)

    def test_lost_cached_tokens_are_found(self):
        run = load_run(EXP / "A-sonnet" / "heldout" / "copier-org__copier-2646", "x")
        self.assertEqual(brier.d4_cached_zero([run])[0], 0)
        next(r for r in run.records if (r.get("actual") or {}).get("cacheRead"))["actual"]["cacheRead"] = 0
        self.assertEqual(brier.d4_cached_zero([run])[0], 1)

    def test_local_overflow_is_found(self):
        self.assertEqual(brier.d5_local_overflow([load_run(EXP / "block3-B-local-joke2k__faker-2309", "x")])[0], 1)


if __name__ == "__main__":
    unittest.main()
