#!/usr/bin/env python3
"""What has been spent so far, from our own records, and how much room is left before a run.

    python3 scripts/spend.py [--json]

Sources (raw, so nothing is counted twice; runs/ holds copies of the jobs):
- eval/jobs/*/*/agent/copperline-traces/*.jsonl   every LLM call Pi made in Harbor, compaction included,
                                                  and the jev engine's classifier calls
- eval/audit/out/*/replays.jsonl, judgments.jsonl  the switch audit's replays and the judge's verdicts

Not counted: the probes in eval/smoke/observations and interim/observations (under $0.01 in all) and
anything run outside this repository. The provider consoles are the authority; this is the
running total we check before each task (FINAL-PLAN §2.3: stop at $9 of the $10 Anthropic credit).
OpenRouter's free models allow 1,000 requests per UTC day; the count per day is printed.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from runlib import ROOT, read_jsonl  # noqa: E402

BUDGET = {"anthropic": {"credit": 10.0, "stop_at": 9.0}, "openrouter": {"credit": 10.0, "stop_at": 8.0}}
FREE_QUOTA_PER_DAY = 1000


def provider(model: str) -> str:
    return model.split("/", 1)[0] if "/" in model else "anthropic" if model.startswith("claude") else "unknown"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    usd: dict[str, float] = defaultdict(float)
    calls: dict[str, int] = defaultdict(int)
    per_source: dict[str, float] = defaultdict(float)
    free_per_day: dict[str, int] = defaultdict(int)
    seen: set[tuple] = set()

    for f in sorted((ROOT / "eval" / "jobs").glob("*/*/agent/copperline-traces/*.jsonl")):
        job = f.parts[-5]
        for r in read_jsonl(f):
            eng = r.get("engine")  # a dict on decisions; the engine's name on session_start
            c = ((eng.get("advice") or {}).get("classifier") if isinstance(eng, dict) else None) or {}
            if c.get("usd") and not c.get("reused"):  # the jev engine's classifier calls
                usd[provider(c.get("model") or "")] += c["usd"]
                per_source[f"job {job} (classifier)"] += c["usd"]
            u = r.get("actual") if r.get("kind") in ("decision", "observe") else r.get("usage") if r.get("kind") == "compaction" else None
            if not u:
                continue
            key = (r.get("session"), r.get("kind"), r.get("call"), r.get("ts"))
            if key in seen:
                continue
            seen.add(key)
            p = provider(u.get("model") or "")
            usd[p] += u.get("usd") or 0.0
            calls[p] += 1
            per_source[f"job {job}"] += u.get("usd") or 0.0
            if p == "openrouter" and str(u.get("model", "")).endswith(":free"):
                free_per_day[str(r.get("ts", ""))[:10]] += 1

    # Pi's own cache-warming requests: billed, but in the session file only
    for f in sorted((ROOT / "eval" / "jobs").glob("*/*/agent/pi/sessions/**/*.jsonl")):
        for r in read_jsonl(f):
            if r.get("type") == "usage" and (f.name, r.get("id")) not in seen:
                seen.add((f.name, r.get("id")))
                cost = ((r.get("usage") or {}).get("cost") or {}).get("total") or 0.0
                usd[provider(f"{r.get('provider')}/")] += cost
                per_source[f"job {f.parts[f.parts.index('jobs') + 1]}"] += cost

    for d in sorted((ROOT / "eval" / "audit" / "out").glob("*")):
        for name in ("replays.jsonl", "judgments.jsonl"):
            for r in read_jsonl(d / name):
                # a judgment names its judge; those from before 12 Dec do not, and were Opus on Anthropic
                p = provider(r.get("judge") or (r.get("counterfactual") or {}).get("model") or "anthropic/")
                usd[p] += r.get("usd") or 0.0
                calls[p] += 1
                per_source[f"audit {d.name} ({name.split('.')[0]})"] += r.get("usd") or 0.0

    out = {
        "usd_by_provider": dict(usd),
        "calls_by_provider": dict(calls),
        "usd_by_source": dict(per_source),
        "openrouter_free_requests_by_utc_day": dict(free_per_day),
        "budget": {p: {**b, "spent": usd.get(p, 0.0), "left_before_stop": b["stop_at"] - usd.get(p, 0.0)} for p, b in BUDGET.items()},
    }
    if a.json:
        print(json.dumps(out, indent=1))
        return
    for p, b in out["budget"].items():
        print(f"{p}: spent ${b['spent']:.4f} of ${b['credit']:.0f} by our records; ${b['left_before_stop']:.2f} left before the ${b['stop_at']:.0f} stop")
    print("by source:")
    for s, v in sorted(per_source.items(), key=lambda kv: -kv[1]):
        print(f"  {s}: ${v:.4f}")
    if free_per_day:
        print("OpenRouter free requests by UTC day:")
        for day, n in sorted(free_per_day.items()):
            print(f"  {day}: {n} of {FREE_QUOTA_PER_DAY}")
    print("(probes under eval/smoke/observations and interim/observations are not counted; the consoles are the authority)")


if __name__ == "__main__":
    main()
