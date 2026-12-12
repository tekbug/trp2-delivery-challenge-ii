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

    def test_cache_another_run_left(self):
        base = ROOT / "eval" / "experiments" / "A-sonnet" / "heldout"
        fusesoc = load_run(base / "olofk__fusesoc-776_interface", "heldout").borrowed_cache()
        self.assertEqual(fusesoc["tokens"], 1310)
        self.assertAlmostEqual(fusesoc["usd"], 1310 * (2.5 - 0.1) / 1e6)
        self.assertEqual(load_run(base / "copier-org__copier-2646", "heldout").borrowed_cache()["tokens"], 0)

    def test_pis_cache_warming_is_in_the_dollars_and_nowhere_else(self):
        run = load_run(ROOT / "runs" / "tuning" / "joke2k__faker-2309" / "A", "tuning")
        before = run.totals()
        self.assertEqual(before["warming"], {"requests": 0, "usd": 0})
        run.session.append({"type": "usage", "kind": "cache_warm", "provider": "anthropic", "model": "claude-opus-5-5",
                            "usage": {"input": 2, "output": 1, "cacheRead": 26162, "cacheWrite": 0, "cost": {"total": 0.0052604}}})
        after = run.totals()
        self.assertAlmostEqual(after["usd"] - before["usd"], 0.0052604)
        self.assertAlmostEqual(sum(cost_split(run.warming()[0]).values()), 0.0052604)
        self.assertEqual([after[k] for k in ("calls", "prompt", "cacheRead", "output")], [before[k] for k in ("calls", "prompt", "cacheRead", "output")])


if __name__ == "__main__":
    unittest.main()
