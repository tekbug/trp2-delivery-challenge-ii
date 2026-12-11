#!/usr/bin/env python3
"""Summarise a Harbor job directory: one line per trial, then the router's records for it.

    python3 eval/harbor/summarize_job.py eval/jobs/<job-name> [--json]

Per trial, from Harbor's result.json: reward, exception, phase timings, and Harbor's own token and
cost totals. From the router's records (agent/copperline-traces/*.jsonl, present for CopperlinePi
runs): calls per model, switches, cache hit rate, dollars, and the rules that fired. The two token
totals are printed side by side so any disagreement between Harbor's accounting and ours shows.
"""

from __future__ import annotations

import json
import sys
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path


def seconds(timing: dict | None) -> float | None:
    if not timing or not timing.get("started_at") or not timing.get("finished_at"):
        return None
    start = datetime.fromisoformat(timing["started_at"])
    end = datetime.fromisoformat(timing["finished_at"])
    return (end - start).total_seconds()


def router_summary(trial: Path) -> dict | None:
    files = sorted((trial / "agent" / "copperline-traces").glob("*.jsonl"))
    if not files:
        return None
    per_model: dict[str, dict] = defaultdict(lambda: {"calls": 0, "input": 0, "cacheRead": 0, "cacheWrite": 0, "output": 0, "usd": 0.0})
    fired: Counter = Counter()
    switches = 0
    compactions = 0
    subtasks = []
    for f in files:
        for line in f.open():
            r = json.loads(line)
            if r.get("kind") == "compaction":
                compactions += 1
            if r.get("kind") == "subtask":
                fired[r["rule"]] += 1
                res = r.get("result") or {}
                subtasks.append({"rule": r["rule"], "from": (r.get("trigger") or {}).get("model"), "to": (r.get("child") or {}).get("model"),
                                 "ended": res.get("ended"), "turns": res.get("turns"), "usd": (res.get("usage") or {}).get("usd"),
                                 "estimate_usd_first_call": ((r.get("estimate") or {}).get("first_call") or {}).get("usd")})
            # decision/observe records carry `actual`; compaction records carry `usage` (the summary call)
            a = r.get("actual") or (r.get("usage") if r.get("kind") == "compaction" else None)
            if not a:
                continue
            m = per_model[a["model"]]
            m["calls"] += 1
            for k in ("input", "cacheRead", "cacheWrite", "output"):
                m[k] += a.get(k, 0)
            m["usd"] += a.get("usd", 0.0)
            if r.get("switch"):
                switches += 1
            for rule in (r.get("policy") or {}).get("fired", []) if isinstance(r.get("policy"), dict) else []:
                fired[rule] += 1
    prompt = sum(m["input"] + m["cacheRead"] + m["cacheWrite"] for m in per_model.values())
    cached = sum(m["cacheRead"] for m in per_model.values())
    return {
        "calls": sum(m["calls"] for m in per_model.values()),
        "per_model": dict(per_model),
        "switches": switches,
        "subtasks": subtasks,
        "compactions": compactions,
        "prompt_tokens": prompt,
        "cached_tokens": cached,
        "cache_hit_rate": cached / prompt if prompt else None,
        "output_tokens": sum(m["output"] for m in per_model.values()),
        "usd": sum(m["usd"] for m in per_model.values()),
        "rules_fired": dict(fired),
    }


def trial_summary(trial: Path) -> dict:
    res = json.loads((trial / "result.json").read_text())
    ar = res.get("agent_result") or {}
    exc = res.get("exception_info") or {}
    rewards = (res.get("verifier_result") or {}).get("rewards")
    return {
        "trial": trial.name,
        "task": res.get("task_name"),
        "model": ((res.get("agent_info") or {}).get("model_info") or {}).get("name"),
        "reward": rewards,
        "exception": f"{exc.get('exception_type')}: {exc.get('exception_message', '')[:160]}" if exc else None,
        "seconds": {
            "environment_setup": seconds(res.get("environment_setup")),
            "agent_setup": seconds(res.get("agent_setup")),
            "agent": seconds(res.get("agent_execution")),
            "verifier": seconds(res.get("verifier")),
        },
        "harbor_tokens": {"input": ar.get("n_input_tokens"), "cached": ar.get("n_cache_tokens"), "output": ar.get("n_output_tokens"), "usd": ar.get("cost_usd")},
        "router": router_summary(trial),
    }


def main() -> None:
    job = Path(sys.argv[1])
    trials = [trial_summary(t) for t in sorted(job.iterdir()) if (t / "result.json").exists() and t.is_dir()]
    if "--json" in sys.argv:
        print(json.dumps(trials, indent=2, default=str))
        return
    for t in trials:
        s = t["seconds"]
        fmt = lambda v: "-" if v is None else f"{v:.0f}s"
        print(f"{t['trial']}  model={t['model']}  reward={t['reward']}  exception={t['exception']}")
        print(f"  time: env setup {fmt(s['environment_setup'])}, agent setup {fmt(s['agent_setup'])}, agent {fmt(s['agent'])}, verifier {fmt(s['verifier'])}")
        h = t["harbor_tokens"]
        print(f"  harbor: input {h['input']} (cached {h['cached']}), output {h['output']}, usd {h['usd']}")
        r = t["router"]
        if r:
            rate = "n/a" if r["cache_hit_rate"] is None else f"{100 * r['cache_hit_rate']:.1f}%"
            print(f"  router: {r['calls']} calls, prompt {r['prompt_tokens']} (cached {r['cached_tokens']}, {rate}), output {r['output_tokens']}, usd {r['usd']:.6f}, switches {r['switches']}, compactions {r['compactions']}")
            for model, m in r["per_model"].items():
                print(f"    {model}: {m['calls']} calls, cached {m['cacheRead']} / uncached {m['input'] + m['cacheWrite']}, output {m['output']}, usd {m['usd']:.6f}")
            if r["rules_fired"]:
                print(f"    rules fired: {r['rules_fired']}")
            for st in r.get("subtasks", []):
                print(f"    sub-task {st['rule']}: {st['from']} -> {st['to']}, {st['ended']} after {st['turns']} turns, usd {st['usd']} (first call estimated {st['estimate_usd_first_call']})")


if __name__ == "__main__":
    main()
