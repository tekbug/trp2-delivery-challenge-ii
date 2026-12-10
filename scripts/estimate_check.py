#!/usr/bin/env python3
"""How far the router's estimates were from what the providers reported, per call and per model.

    python3 scripts/estimate_check.py [paths...] [--split tuning|heldout] [--json] [--worst 10]

Paths are router record files or directories searched for copperline-traces/*.jsonl; the default
is runs/. Every routed call's record holds the estimate for the model chosen (`estimate.chosen`) and
the usage the provider reported (`actual`), so each call can be checked:

- dollars:          actual.usd vs estimate.chosen.usd (relative error where the estimate is > 0)
- seconds:          actual.latency_s vs estimate.chosen.s
- cached tokens:    actual.cacheRead vs estimate.chosen.tokens.cached
- uncached tokens:  actual.input + actual.cacheWrite vs estimate.chosen.tokens.uncached
- output tokens:    actual.output vs estimate.chosen.tokens.output

Free models cost $0, so their dollar error is undefined; their token and seconds errors still are.
Switch calls (decision.switched) are reported separately: their estimates carry the switch decision.
"""

from __future__ import annotations

import argparse
import json
import statistics
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from runlib import ROOT, read_jsonl, rel  # noqa: E402


def record_files(paths: list[Path]) -> list[Path]:
    out: list[Path] = []
    for p in paths:
        if p.is_file():
            out.append(p)
        elif p.is_dir():
            out += sorted(f for f in p.rglob("*.jsonl") if f.parent.name == "copperline-traces" or f.parent.parent.name == "traces")
    return out


def rel_err(actual: float | None, est: float | None) -> float | None:
    if actual is None or est is None or est == 0:
        return None
    return (actual - est) / est


def check(rec: dict, src: Path) -> dict | None:
    est = (rec.get("estimate") or {}).get("chosen")
    act = rec.get("actual")
    if rec.get("kind") != "decision" or not est or not act:
        return None
    tok = est.get("tokens") or {}
    uncached = (act.get("input") or 0) + (act.get("cacheWrite") or 0)
    return {
        "file": rel(src),
        "call": rec.get("call"),
        "model": act.get("model"),
        "switch": bool((rec.get("decision") or {}).get("switched")),
        "est_cache": est.get("cache"),
        "usd": {"est": est.get("usd"), "actual": act.get("usd"), "rel": rel_err(act.get("usd"), est.get("usd"))},
        "s": {"est": est.get("s"), "actual": act.get("latency_s"), "rel": rel_err(act.get("latency_s"), est.get("s"))},
        "cached": {"est": tok.get("cached"), "actual": act.get("cacheRead"), "diff": (act.get("cacheRead") or 0) - (tok.get("cached") or 0)},
        "uncached": {"est": tok.get("uncached"), "actual": uncached, "rel": rel_err(uncached, tok.get("uncached"))},
        "output": {"est": tok.get("output"), "actual": act.get("output"), "rel": rel_err(act.get("output"), tok.get("output"))},
    }


def summarise(rows: list[dict]) -> dict:
    def stat(key: str, field: str = "rel") -> dict:
        xs = [abs(r[key][field]) for r in rows if r[key].get(field) is not None]
        if not xs:
            return {"n": 0}
        return {"n": len(xs), "median_abs": statistics.median(xs), "within_25pct": sum(x <= 0.25 for x in xs) / len(xs), "within_50pct": sum(x <= 0.5 for x in xs) / len(xs)}

    cached_abs = [abs(r["cached"]["diff"]) for r in rows]
    return {
        "calls": len(rows),
        "usd": stat("usd"),
        "seconds": stat("s"),
        "uncached_tokens": stat("uncached"),
        "output_tokens": stat("output"),
        "cached_tokens_median_abs_diff": statistics.median(cached_abs) if cached_abs else None,
        "cache_state_right": sum(1 for r in rows if (r["est_cache"] == "warm") == ((r["cached"]["actual"] or 0) > 0)) / len(rows) if rows else None,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("paths", nargs="*", type=Path)
    ap.add_argument("--split", choices=("tuning", "heldout"))
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--worst", type=int, default=10)
    a = ap.parse_args()
    paths = a.paths or [ROOT / "runs" / a.split] if a.split else a.paths or [ROOT / "runs"]
    rows = []
    for f in record_files(paths):
        for rec in read_jsonl(f):
            c = check(rec, f)
            if c:
                rows.append(c)
    if not rows:
        sys.exit("no routed calls with both an estimate and actual usage")
    groups: dict[str, list[dict]] = defaultdict(list)
    for r in rows:
        groups["all calls"].append(r)
        groups["switch calls" if r["switch"] else "calls without a switch"].append(r)
        groups[f"model {r['model']}"].append(r)
    out = {k: summarise(v) for k, v in groups.items()}
    over = [r for r in rows if r["switch"] and r["usd"]["rel"] is not None and abs(r["usd"]["rel"]) > 0.5]
    if a.json:
        print(json.dumps({"groups": out, "switch_calls_over_50pct_usd_error": over, "rows": rows}, indent=1))
        return

    def fmt(s: dict) -> str:
        return "n/a" if not s.get("n") else f"median |err| {100 * s['median_abs']:.0f}%, {100 * s['within_50pct']:.0f}% within 50% (n={s['n']})"

    for k, s in out.items():
        print(f"{k}: {s['calls']} calls")
        print(f"  dollars:  {fmt(s['usd'])}")
        print(f"  seconds:  {fmt(s['seconds'])}")
        print(f"  uncached: {fmt(s['uncached_tokens'])}   output: {fmt(s['output_tokens'])}")
        print(f"  cached tokens: median |actual - est| {s['cached_tokens_median_abs_diff']}; warm/cold called right on {100 * (s['cache_state_right'] or 0):.0f}% of calls")
    print(f"\nswitch calls with dollar error over 50%: {len(over)}")
    for r in over:
        print(f"  {r['file']} call {r['call']} ({r['model']}): est ${r['usd']['est']:.4f}, actual ${r['usd']['actual']:.4f}")
    worst = sorted((r for r in rows if r["usd"]["rel"] is not None), key=lambda r: -abs(r["usd"]["rel"]))[: a.worst]
    if worst:
        print(f"\nlargest dollar errors:")
        for r in worst:
            print(f"  {r['file']} call {r['call']} ({r['model']}{', switch' if r['switch'] else ''}): est ${r['usd']['est']:.4f}, actual ${r['usd']['actual']:.4f} ({100 * r['usd']['rel']:+.0f}%)")


if __name__ == "__main__":
    main()
