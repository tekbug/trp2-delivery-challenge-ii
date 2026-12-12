#!/usr/bin/env python3
"""Copy one Harbor job's trials into runs/<split>/<task>/<config>/ (layout: scripts/runlib.py).

    python3 scripts/collect_run.py eval/jobs/<job-name> --config A|B|best --split tuning|heldout [--force]
    python3 scripts/collect_run.py eval/jobs/<job-name>... --experiment

--experiment is for runs that EXPERIMENTS.md quotes but that are not A, B or Best (the local stand-in
pool, earlier router versions, tests of the harness). They go to eval/experiments/<job-name>/ in the same
layout, so make_results.py never reads them.

Harbor's raw job directory (eval/jobs/, gitignored) keeps everything; this copies what the results
need and nothing else. Local paths are replaced by <repo> and <home>, and credentials by [REDACTED]. A run already collected is
never replaced silently: --force is needed, and RERUNS.md in the split directory records why.
For configuration best, the router's records are also copied to traces/<split>/<task>.jsonl, with the task's
outcome added to every decision: the router cannot know it, because the verifier runs after the session ends.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "eval" / "harbor"))
from runlib import CONFIGS, ROOT, RUNS  # noqa: E402
from summarize_job import trial_summary  # noqa: E402

HOME = str(Path.home())
EXPERIMENTS = ROOT / "eval" / "experiments"


def secrets(env_file: Path = ROOT / ".env") -> list[str]:
    """Values in .env whose names say they are credentials. Read to remove them, never printed."""
    if not env_file.exists():
        return []
    rows = (re.match(r"\s*(?:export\s+)?([A-Za-z_0-9]+)\s*=\s*[\"']?([^\"'\n]+)", line) for line in env_file.read_text().splitlines())
    return [m.group(2).strip() for m in rows if m and re.search(r"KEY|TOKEN|SECRET|PAT$", m.group(1)) and len(m.group(2).strip()) >= 12]


def redact(text: str, known: list[str] | None = None) -> str:
    """Take out credentials. An agent can print its environment (`env`), and then a key is in the session file."""
    for value in secrets() if known is None else known:
        text = text.replace(value, "[REDACTED]")
    # Keys that are not ours count too: ytmusicapi has a public Google key in its source, and an agent read that file.
    return re.sub(r"sk-(?:ant|or)-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}", "[REDACTED]", text)


def scrub(text: str) -> str:
    return redact(text.replace(str(ROOT), "<repo>").replace(HOME, "<home>"))


def copy_text(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(scrub(src.read_text(errors="replace")))


def copy_trial(job: Path, trial: Path, out: Path) -> None:
    copy_text(trial / "result.json", out / "result.json")
    (out / "summary.json").write_text(scrub(json.dumps(trial_summary(trial), indent=2, default=str)) + "\n")
    for f in sorted((trial / "verifier").glob("*")):
        if f.is_file():
            copy_text(f, out / "verifier" / f.name)
    sessions = sorted((trial / "agent" / "pi" / "sessions").rglob("*.jsonl"))
    if len(sessions) > 1:
        print(f"  note: {len(sessions)} session files in {trial.name}; keeping the largest", file=sys.stderr)
    if sessions:
        copy_text(max(sessions, key=lambda p: p.stat().st_size), out / "pi-session.jsonl")
    for f in sorted((trial / "agent" / "copperline-traces").glob("*")):
        if f.is_file():
            copy_text(f, out / "copperline-traces" / f.name)
    # A sub-task's child is a Pi session of its own (router/src/subtask.ts); Harbor does not read it.
    for f in sorted((trial / "agent" / "copperline-traces" / "subtask-sessions").rglob("*.jsonl")):
        copy_text(f, out / "subtask-sessions" / f.name)
    (out / "SOURCE.txt").write_text(f"Harbor job {job.name}, trial {trial.name}, collected {datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC\n")


def with_outcome(records: str, outcome: dict) -> str:
    """The same JSONL records, with the task's outcome on each one that describes a model call."""
    out = []
    for line in records.splitlines():
        if not line.strip():
            continue
        rec = json.loads(line)
        if rec.get("kind") in ("decision", "observe"):
            rec["outcome"] = outcome
        out.append(json.dumps(rec, ensure_ascii=False, separators=(",", ":")) + "\n")
    return "".join(out)


def finished_trials(job: Path) -> list[Path]:
    trials = [t for t in sorted(job.iterdir()) if t.is_dir() and (t / "result.json").exists()]
    if not trials:
        sys.exit(f"no finished trials in {job}")
    return trials


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("jobs", nargs="+", type=Path)
    ap.add_argument("--config", choices=CONFIGS)
    ap.add_argument("--split", choices=("tuning", "heldout"))
    ap.add_argument("--experiment", action="store_true", help="copy to eval/experiments/<job-name>/ instead")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--why", default="", help="with --force: why the earlier run is replaced")
    ap.add_argument("--runs", type=Path, default=RUNS)
    ap.add_argument("--traces", type=Path, default=ROOT / "traces")
    a = ap.parse_args()

    if a.experiment:
        for job in a.jobs:
            trials = finished_trials(job)
            for trial in trials:
                out = EXPERIMENTS / job.name / (trial.name if len(trials) > 1 else "")
                if out.exists():
                    sys.exit(f"{out} exists; an experiment's evidence is not replaced")
                out.mkdir(parents=True)
                copy_trial(job, trial, out)
                print(f"{job.name} -> {out.relative_to(ROOT)}")
        return
    if len(a.jobs) != 1 or not a.config or not a.split:
        ap.error("give one job with --config and --split, or --experiment")
    a.job = a.jobs[0]
    for trial in finished_trials(a.job):
        res = json.loads((trial / "result.json").read_text())
        task = str(res.get("task_name") or trial.name.rsplit("__", 1)[0]).split("/")[-1]
        out = a.runs / a.split / task / a.config
        if out.exists():
            if not a.force:
                sys.exit(f"{out} exists; pass --force --why '...' to replace it")
            if not a.why:
                sys.exit("--force needs --why")
            log = a.runs / a.split / "RERUNS.md"
            with log.open("a") as f:
                f.write(f"- {datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC: {task} {a.config} replaced by job {a.job.name}. {a.why}\n")
            shutil.rmtree(out)
        out.mkdir(parents=True)

        copy_trial(a.job, trial, out)

        reward = ((res.get("verifier_result") or {}).get("rewards") or {}).get("reward")
        if a.config == "best":
            dst = a.traces / a.split / f"{task}.jsonl"
            dst.parent.mkdir(parents=True, exist_ok=True)
            outcome = {"task": task, "passed": (reward or 0) >= 1, "reward": reward, "exception": (res.get("exception_info") or {}).get("exception_type")}
            dst.write_text("".join(with_outcome(scrub(f.read_text()), outcome) for f in sorted((out / "copperline-traces").glob("*.jsonl"))))
        print(f"{task} {a.config}: reward {reward} -> {out}")


if __name__ == "__main__":
    main()
