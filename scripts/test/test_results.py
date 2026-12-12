"""python3 -m unittest discover -s scripts/test"""
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
from make_results import CONFIGS, document, tables  # noqa: E402
from runlib import heldout_ids, load_runs  # noqa: E402


class Summary(unittest.TestCase):
    def test_cost_per_passed_task_is_the_total_over_the_passes(self):
        """A reader recomputes this from the table alone, so the printed figures must agree with each other."""
        for split in ("tuning", "heldout"):
            runs = load_runs(split)
            if not runs:
                continue
            text = tables(split, runs, None, None)
            rows = {cells[0]: cells[1:] for line in text.splitlines() if line.startswith("| ") for cells in [[c.strip(" *") for c in line.strip("|").split("|")]]}
            for i, c in enumerate(CONFIGS):
                passed = int(rows["Tasks passed"][i].split()[0])
                if not passed:
                    continue
                num = lambda row: float(re.sub(r"[^0-9.]", "", rows[row][i]))
                per = num("Cost per passed task** (total ÷ passed)")
                self.assertAlmostEqual(per, num("Total cost") / passed, places=3, msg=f"{split} {c}")
                self.assertAlmostEqual(per, sum(num(f"of it, {p}") for p in ("cached input", "uncached input", "output")), places=3, msg=f"{split} {c}")


class WholeFile(unittest.TestCase):
    def test_results_md_is_exactly_what_the_script_writes(self):
        """Nothing in RESULTS.md is written by hand, and it is up to date with runs/ and HELDOUT.md."""
        want = document("heldout", load_runs("heldout"), heldout_ids(ROOT / "HELDOUT.md"))
        self.assertEqual((ROOT / "RESULTS.md").read_text(), want, "run: python3 scripts/make_results.py --write RESULTS.md")

    def test_results_md_names_no_tuning_task(self):
        text = (ROOT / "RESULTS.md").read_text()
        for d in (ROOT / "runs" / "tuning").iterdir():
            if d.is_dir():
                self.assertNotIn(d.name, text)


if __name__ == "__main__":
    unittest.main()
