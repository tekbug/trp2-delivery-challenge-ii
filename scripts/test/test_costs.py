"""python3 -m unittest discover -s scripts/test"""
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
from runlib import cost_split, load_run  # noqa: E402


class CostSplit(unittest.TestCase):
    def test_haiku_price_step(self):
        small = cost_split({"model": "anthropic/claude-haiku-5-5", "cacheRead": 90_000, "cacheWrite": 10_000, "output": 1_000})
        large = cost_split({"model": "anthropic/claude-haiku-5-5", "cacheRead": 90_000, "cacheWrite": 10_001, "output": 1_000})
        self.assertAlmostEqual(small["cached"], 0.0009)
        self.assertAlmostEqual(small["uncached"], 0.00125)
        self.assertAlmostEqual(small["output"], 0.0005)
        self.assertAlmostEqual(large["output"], 0.0025)

    def test_split_adds_up_to_what_pi_recorded(self):
        for d in sorted((ROOT / "eval" / "experiments" / "A-sonnet" / "heldout").iterdir()):
            for c in load_run(d, "heldout").calls():
                self.assertAlmostEqual(sum(cost_split(c).values()), c["usd"], places=6)


if __name__ == "__main__":
    unittest.main()
