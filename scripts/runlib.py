"""Shared loaders for the results scripts. Standard library only.

Layout written by scripts/collect_run.py (one directory per task and configuration):

    runs/<split>/<task>/<config>/
        result.json             Harbor's trial result (reward, timings, Harbor's token totals)
        summary.json            eval/harbor/summarize_job.py's line for the trial
        verifier/               reward.txt, report.json (which tests passed), test-stdout.txt
        pi-session.jsonl        Pi's session file: every message, as the models saw them
        copperline-traces/      the router's records (*.jsonl) and receipt; network.json when upstream was blocked
        subtask-sessions/       Pi sessions of the router's sub-tasks, if any

split is `tuning` or `heldout`; config is A, B or best.
"""

from __future__ import annotations

import json
import math
import re
from dataclasses import dataclass, field
from pathlib import Path

import upstream

ROOT = Path(__file__).resolve().parent.parent
RUNS = ROOT / "runs"
CONFIGS = ("A", "B", "best")
TASK_ID = re.compile(r"\b[A-Za-z0-9][A-Za-z0-9_.-]*__[A-Za-z0-9_.-]+-\d+(?:_interface)?\b")


def read_jsonl(path: Path) -> list[dict]:
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def heldout_ids(path: Path) -> list[str]:
    """Task ids in HELDOUT.md, in file order, without duplicates."""
    seen: list[str] = []
    for m in TASK_ID.finditer(path.read_text()):
        if m.group(0) not in seen:
            seen.append(m.group(0))
    return seen


@dataclass
class Run:
    split: str
    task: str
    config: str
    dir: Path
    result: dict
    records: list[dict] = field(default_factory=list)
    session: list[dict] = field(default_factory=list)

    # ---- outcome ----
    @property
    def reward(self) -> float | None:
        rewards = (self.result.get("verifier_result") or {}).get("rewards") or {}
        return rewards.get("reward")

    @property
    def passed(self) -> bool:
        return (self.reward or 0) >= 1

    @property
    def exception(self) -> str | None:
        exc = self.result.get("exception_info")
        return f"{exc.get('exception_type')}: {str(exc.get('exception_message', ''))[:120]}" if exc else None

    @property
    def agent_seconds(self) -> float | None:
        t = self.result.get("agent_execution") or {}
        if not t.get("started_at") or not t.get("finished_at"):
            return None
        from datetime import datetime

        return (datetime.fromisoformat(t["finished_at"]) - datetime.fromisoformat(t["started_at"])).total_seconds()

    # ---- usage, from the router's records ----
    def calls(self) -> list[dict]:
        """One entry per completed LLM call: decision/observe records with `actual`, and compaction
        summary calls (their usage sits in `usage`)."""
        out = []
        # A sub-task's child is a Pi session of its own; its session_start names the parent.
        child = {r.get("session") for r in self.records if r.get("kind") == "session_start" and r.get("subtask_of")}
        for r in self.records:
            sub = r.get("session") in child
            if r.get("kind") in ("decision", "observe") and r.get("actual"):
                out.append({**r["actual"], "kind": r["kind"], "call": r.get("call"), "record": r, "subtask": sub})
            elif r.get("kind") == "compaction" and r.get("usage"):
                out.append({**r["usage"], "kind": "compaction", "call": r.get("call"), "record": r, "subtask": sub})
        return out

    def warming(self) -> list[dict]:
        """Requests Pi itself sends to keep Anthropic's cache alive during a long tool run ("cache_warm" usage
        entries in the session). The router's hooks never see them, but they are billed. They are not calls the
        agent made, so they count in the dollars only, not in calls, tokens, latency or the cache hit rate."""
        return [{**{k: (e.get("usage") or {}).get(k) or 0 for k in ("input", "cacheRead", "cacheWrite", "output")},
                 "usd": ((e.get("usage") or {}).get("cost") or {}).get("total") or 0.0,
                 "model": f"{e.get('provider')}/{e.get('model')}"}
                for e in self.session if e.get("type") == "usage"]

    def totals(self) -> dict:
        t = {"calls": 0, "input": 0, "cacheRead": 0, "cacheWrite": 0, "output": 0, "usd": 0.0, "per_model": {},
             "subtask_calls": 0, "subtask_prompt": 0, "subtask_output": 0, "subtask_usd": 0.0}
        for c in self.calls():
            t["calls"] += 1
            if c["subtask"]:
                t["subtask_calls"] += 1
                t["subtask_prompt"] += (c.get("input") or 0) + (c.get("cacheRead") or 0) + (c.get("cacheWrite") or 0)
                t["subtask_output"] += c.get("output") or 0
                t["subtask_usd"] += c.get("usd") or 0.0
            pm = t["per_model"].setdefault(c.get("model") or "?", {"calls": 0, "usd": 0.0, "input": 0, "cacheRead": 0, "cacheWrite": 0, "output": 0})
            pm["calls"] += 1
            for k in ("input", "cacheRead", "cacheWrite", "output"):
                t[k] += c.get(k) or 0
                pm[k] += c.get(k) or 0
            t["usd"] += c.get("usd") or 0.0
            pm["usd"] += c.get("usd") or 0.0
        w = self.warming()
        t["warming"] = {"requests": len(w), "usd": sum(x["usd"] for x in w)}
        t["usd"] += t["warming"]["usd"]
        for x in w:
            if x["model"] in t["per_model"]:
                t["per_model"][x["model"]]["usd"] += x["usd"]
        prompt = t["input"] + t["cacheRead"] + t["cacheWrite"]
        t["prompt"] = prompt
        t["cache_hit_rate"] = t["cacheRead"] / prompt if prompt else None
        t["switches"] = sum(1 for r in self.records if r.get("kind") == "decision" and (r.get("decision") or {}).get("switched"))
        return t

    def borrowed_cache(self) -> dict:
        """Cached tokens a session read on its first call to a model. This session had written none of them,
        so another run on the same account did, inside the provider's five-minute cache lifetime. `usd` is
        what writing them here would have added."""
        seen, tokens, usd = set(), 0, 0.0
        for c in self.calls():
            key = (c["record"].get("session"), c.get("model"))
            p = PRICES.get(c.get("model") or "")
            if key in seen or not p:
                continue
            seen.add(key)
            extra = (p["usd"]["cacheWrite"] - p["usd"]["cacheRead"]) / 1e6
            if extra > 0:  # free models: nothing to add
                tokens += c.get("cacheRead") or 0
                usd += (c.get("cacheRead") or 0) * extra
        return {"tokens": tokens, "usd": usd}

    def harbor_tokens(self) -> dict:
        a = self.result.get("agent_result") or {}
        return {"input": a.get("n_input_tokens"), "cached": a.get("n_cache_tokens"), "output": a.get("n_output_tokens"), "usd": a.get("cost_usd")}

    # ---- upstream lookups (scripts/upstream.py) ----
    @property
    def allowed_hosts(self) -> list[str] | None:
        """The hosts the agent could reach, or None when its network was open."""
        f = self.dir / "copperline-traces" / "network.json"
        return json.loads(f.read_text())["agent_allowed_hosts"] if f.exists() else None

    def upstream_attempts(self) -> list[dict]:
        sessions = [self.dir / "pi-session.jsonl", *sorted((self.dir / "subtask-sessions").glob("*.jsonl"))]
        return upstream.attempts([f for f in sessions if f.exists()], self.task, self.allowed_hosts)

    @property
    def looked_up(self) -> bool:
        return any(a["reached"] for a in self.upstream_attempts())

    def session_assistant_messages(self) -> list[dict]:
        return [e["message"] for e in self.session if e.get("type") == "message" and (e.get("message") or {}).get("role") == "assistant"]


PRICES = json.loads((ROOT / "router" / "prices.json").read_text())["models"]


def cost_split(call: dict) -> dict | None:
    """A call's dollars at list price, split into cached input, uncached input (cache writes included) and output."""
    p = PRICES.get(call.get("model") or "")
    if not p:
        return None
    t = {k: call.get(k) or 0 for k in ("input", "cacheRead", "cacheWrite", "output")}
    step = p.get("long_context")
    k = step["multiplier"] if step and t["input"] + t["cacheRead"] + t["cacheWrite"] > step["above_tokens"] else 1
    usd = p["usd"]
    return {"cached": k * t["cacheRead"] * usd["cacheRead"] / 1e6,
            "uncached": k * (t["input"] * usd["input"] + t["cacheWrite"] * usd["cacheWrite"]) / 1e6,
            "output": k * t["output"] * usd["output"] / 1e6}


def load_run(d: Path, split: str) -> Run:
    records: list[dict] = []
    for f in sorted((d / "copperline-traces").glob("*.jsonl")):
        records += read_jsonl(f)
    return Run(
        split=split,
        task=d.parent.name,
        config=d.name,
        dir=d,
        result=json.loads((d / "result.json").read_text()) if (d / "result.json").exists() else {},
        records=records,
        session=read_jsonl(d / "pi-session.jsonl"),
    )


def load_runs(split: str, runs_root: Path = RUNS) -> list[Run]:
    base = runs_root / split
    if not base.exists():
        return []
    return [load_run(c, split) for t in sorted(base.iterdir()) if t.is_dir() for c in sorted(t.iterdir()) if c.is_dir()]


def wilson(k: int, n: int, z: float = 1.96) -> tuple[float, float] | None:
    """95% Wilson score interval for k passes out of n."""
    if n == 0:
        return None
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return max(0.0, c - h), min(1.0, c + h)


def rel(path: Path) -> str:
    try:
        return str(path.resolve().relative_to(ROOT))
    except ValueError:
        return str(path)
