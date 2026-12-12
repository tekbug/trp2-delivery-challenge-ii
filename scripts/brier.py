#!/usr/bin/env python3
"""Score PREDICTIONS.md: run each prediction's written detector over the runs, then the Brier score.

    python3 scripts/brier.py [--splits tuning,heldout] [--experiments] [--json]

Each detector below is the "Outcome o = 1 condition" column of PREDICTIONS.md, turned into code
that reads runs/<split>/<task>/<config>/ (router records, Pi's session file, Harbor's result). Every
outcome is printed with the evidence that decided it, so FAILURES.md can explain each miss.
Brier score = mean over the 7 predictions of (p - o)^2; lower is better, 0.25 is a coin flip at 0.5.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from runlib import ROOT, Run, cost_split, load_run, load_runs, rel  # noqa: E402


def predictions() -> list[dict]:
    rows = []
    for line in (ROOT / "PREDICTIONS.md").read_text().splitlines():
        m = re.match(r"\|\s*(\d+)\s*\|\s*`([^`]+)`\s*\|\s*\*\*([0-9.]+)\*\*\s*\|", line)
        if m:
            rows.append({"n": int(m.group(1)), "slug": m.group(2), "p": float(m.group(3))})
    if len(rows) != 7:
        sys.exit(f"expected 7 predictions in PREDICTIONS.md, found {len(rows)}")
    return rows


def floors() -> list[dict]:
    """The floors as the router loads them (same parser, so the detector cannot drift from the code)."""
    js = ("import { loadPolicy } from './router/src/policy.ts';"
          "const p = loadPolicy('router/policy.yaml');"
          "console.log(JSON.stringify({floors: p.floors, models: p.models}));")
    out = subprocess.run(["node", "--input-type=module", "-e", js], cwd=ROOT, capture_output=True, text=True, check=True).stdout
    d = json.loads(out)
    strongest = max(m["tier"] for m in d["models"])
    fl = []
    for f in d["floors"]:
        tier = strongest if f.get("min_tier") == "strongest" else f.get("min_tier")
        if f.get("paths"):
            fl.append({"id": f["id"], "tier": tier, "res": [glob_re(g) for g in f["paths"]]})
    return fl


def glob_re(g: str) -> re.Pattern:
    out, i = "", 0
    while i < len(g):
        if g.startswith("**/", i):
            out, i = out + "(?:.*/)?", i + 3
        elif g.startswith("**", i):
            out, i = out + ".*", i + 2
        elif g[i] == "*":
            out, i = out + "[^/]*", i + 1
        else:
            out, i = out + re.escape(g[i]), i + 1
    return re.compile(f"^{out}$")


def evidence(r: Run, what: str) -> str:
    return f"{rel(r.dir)}: {what}"


# ---- detectors: (outcome, evidence lines) ----

def d1_floor(runs: list[Run]) -> tuple[int, list[str]]:
    fl = floors()
    ev = []
    for r in runs:
        if r.config != "best":  # A runs the strongest model; B is an explicit pin, which the condition excludes
            continue
        for rec in r.records:
            if rec.get("kind") != "decision":
                continue
            unmet = (rec.get("policy") or {}).get("unmet") or []
            if unmet:
                ev.append(evidence(r, f"call {rec.get('call')}: policy recorded {unmet}"))
            tier = (rec.get("decision") or {}).get("tier")
            for path in (rec.get("features") or {}).get("pathsTouched") or []:
                p = path.lstrip("/")
                for f in fl:
                    if tier is not None and tier < f["tier"] and any(x.match(p) or x.match(path) for x in f["res"]):
                        ev.append(evidence(r, f"call {rec.get('call')}: {path} touched, {f['id']} needs tier {f['tier']}, routed to tier {tier}"))
    return int(bool(ev)), ev or ["no decision ran below a floor, and every sub-task runs on the strongest model"]


def d2_switch_estimate(runs: list[Run]) -> tuple[int, list[str]]:
    """The condition needs a miss over 50% that is *caused by* the price table. Pricing the tokens the provider
    reported with that table separates the causes: if it reproduces the bill, the tokens were misjudged, not the prices."""
    ev, other, n = [], [], 0
    for r in runs:
        for rec in r.records:
            d, est, act = rec.get("decision") or {}, (rec.get("estimate") or {}).get("chosen"), rec.get("actual")
            if rec.get("kind") != "decision" or not d.get("switched") or not est or not act:
                continue
            n += 1
            if est.get("usd") and abs(act.get("usd", 0) - est["usd"]) / est["usd"] > 0.5:
                usd = act.get("usd", 0)
                miss = f"call {rec.get('call')} switch to {d.get('model')}: estimated ${est['usd']:.4f}, actual ${usd:.4f}"
                split = cost_split({**act, "model": d.get("model")})
                priced = sum(split.values()) if split else None
                if priced is not None and abs(usd - priced) <= 0.01 * max(usd, 1e-9):
                    other.append(evidence(r, f"{miss}. The price table reproduces the bill, so the miss is in the token count, not the prices"))
                else:
                    ev.append(evidence(r, f"{miss}. The price table gives {priced} for the reported tokens"))
    return int(bool(ev)), ev or [f"{n} switch calls with a dollar estimate; {len(other)} off by more than 50%, none because of prices"] + other


def d3_compaction_spend(runs: list[Run]) -> tuple[int, list[str]]:
    ev, n = [], 0
    for r in runs:
        in_session = sum(1 for e in r.session if e.get("type") == "compaction")
        recorded = sum(1 for rec in r.records if rec.get("kind") == "compaction" and rec.get("usage"))
        n += in_session
        if in_session > recorded:
            ev.append(evidence(r, f"{in_session} compactions in Pi's session, {recorded} with usage in the router's records"))
    return int(bool(ev)), ev or [f"{n} compactions in all; each has its summary call's usage in the router's records"]


def d4_cached_zero(runs: list[Run]) -> tuple[int, list[str]]:
    ev = []
    for r in runs:
        session = sum((m.get("usage") or {}).get("cacheRead", 0) for m in r.session_assistant_messages())
        # pi-session.jsonl is the parent's session only, so leave a sub-task's calls out of this comparison
        router = sum(c.get("cacheRead") or 0 for c in r.calls() if c["kind"] != "compaction" and not c["subtask"])
        if router != session:
            ev.append(evidence(r, f"router records {router} cached tokens, Pi's session {session}"))
        h = r.harbor_tokens()
        if h["cached"] is not None and h["cached"] > 0 and router == 0:
            ev.append(evidence(r, f"Harbor saw {h['cached']} cached tokens, router 0"))
    return int(bool(ev)), ev or ["router cached-token totals equal Pi's session totals in every run"]


def d5_local_overflow(runs: list[Run]) -> tuple[int, list[str]]:
    ev = []
    for r in runs:
        for m in r.session_assistant_messages():
            msg = str(m.get("errorMessage") or "")
            if m.get("stopReason") == "error" and re.search(r"exceed_context_size|context (length|size|window)", msg, re.I):
                ev.append(evidence(r, f"{m.get('provider')}/{m.get('model')}: {msg[:120]}"))
    note = "no context-size error in any run; the final pool has no local runner tier, so this incident cannot occur in it as written"
    return int(bool(ev)), ev or [note]


def d6_double_count(runs: list[Run]) -> tuple[int, list[str]]:
    ev = []
    for r in runs:
        # completed calls in the parent's session: a failed call has no usage to bill, and a sub-task's calls are
        # in a session file of their own (duplicates are still looked for in every session)
        done = [c for c in r.calls() if c["kind"] != "compaction" and c.get("stop") not in ("error", "aborted")]
        every = [(c["record"].get("session"), c["call"]) for c in done]
        dups = len(every) - len(set(every))
        keys = [c for c in done if not c["subtask"]]
        completed = sum(1 for m in r.session_assistant_messages() if m.get("stopReason") not in ("error", "aborted"))
        if dups:
            ev.append(evidence(r, f"{dups} calls recorded twice"))
        if len(keys) > completed:
            ev.append(evidence(r, f"{len(keys)} calls with usage in the router's records, {completed} completed in Pi's session"))
    return int(bool(ev)), ev or ["one usage record per completed call in every run"]


def d7_warm_after_compaction(runs: list[Run]) -> tuple[int, list[str]]:
    ev = []
    for r in runs:
        for rec in r.records:
            est, act, feat = (rec.get("estimate") or {}).get("chosen"), rec.get("actual"), rec.get("features") or {}
            P = feat.get("prefixTokens") or 0
            if rec.get("kind") != "decision" or not est or not act or not P or act.get("stop") in ("error", "aborted"):
                continue  # a call that failed read nothing from any cache
            if est.get("cache") == "warm" and (est.get("tokens") or {}).get("cached", 0) > 0.5 * P and (act.get("cacheRead") or 0) < 0.2 * P:
                ev.append(evidence(r, f"call {rec.get('call')}: predicted warm ({est['tokens']['cached']} of {P} cached), read {act.get('cacheRead')}"))
    return int(bool(ev)), ev or ["no call predicted warm and then read under 20% of its prefix from cache"]


DETECTORS = [d1_floor, d2_switch_estimate, d3_compaction_spend, d4_cached_zero, d5_local_overflow, d6_double_count, d7_warm_after_compaction]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--splits", default="tuning,heldout")
    ap.add_argument("--runs", type=Path, default=ROOT / "runs")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--experiments", action="store_true", help="also read eval/experiments/: tuning runs on earlier pools and versions")
    a = ap.parse_args()
    runs = [r for s in a.splits.split(",") for r in load_runs(s, a.runs)]
    if a.experiments:
        runs += [load_run(f.parent, "experiments") for f in sorted((ROOT / "eval" / "experiments").rglob("result.json")) if (f.parent / "copperline-traces").exists()]
    if not runs:
        sys.exit("no runs found")
    rows = []
    for pred, det in zip(predictions(), DETECTORS):
        o, ev = det(runs)
        rows.append({**pred, "o": o, "sq_err": (pred["p"] - o) ** 2, "evidence": ev})
    brier = sum(r["sq_err"] for r in rows) / len(rows)
    if a.json:
        print(json.dumps({"runs": len(runs), "splits": a.splits, "brier": brier, "predictions": rows}, indent=1))
        return
    print(f"{len(runs)} runs ({a.splits})")
    print("| # | Incident | p | o | (p - o)^2 |\n|---|---|---|---|---|")
    for r in rows:
        print(f"| {r['n']} | `{r['slug']}` | {r['p']:.2f} | {r['o']} | {r['sq_err']:.4f} |")
    print(f"\nBrier score: {brier:.4f}\n")
    for r in rows:
        print(f"{r['n']}. {r['slug']} (o = {r['o']}):")
        for e in r["evidence"][:10]:
            print(f"   - {e}")
        if len(r["evidence"]) > 10:
            print(f"   - ... {len(r['evidence']) - 10} more")


if __name__ == "__main__":
    main()
