#!/usr/bin/env python3
"""Copy one Harbor job's trials into runs/<split>/<task>/<config>/ (layout: scripts/runlib.py).

    python3 scripts/collect_run.py eval/jobs/<job-name> --config A|B|best --split tuning|heldout [--force]

Harbor's raw job directory (eval/jobs/, gitignored) keeps everything; this copies what the results
need and nothing else. Local paths are replaced by <repo> and <home>. A run already collected is
never replaced silently: --force is needed, and RERUNS.md in the split directory records why.
For configuration best, the router's records are also copied to traces/<split>/<task>.jsonl.
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "eval" / "harbor"))
from runlib import CONFIGS, ROOT, RUNS  # noqa: E402
from summarize_job import trial_summary  # noqa: E402

HOME = str(Path.home())


def scrub(text: str) -> str:
    return text.replace(str(ROOT), "<repo>").replace(HOME, "<home>")


def copy_text(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(scrub(src.read_text(errors="replace")))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("job", type=Path)
    ap.add_argument("--config", required=True, choices=CONFIGS)
    ap.add_argument("--split", required=True, choices=("tuning", "heldout"))
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--why", default="", help="with --force: why the earlier run is replaced")
    ap.add_argument("--runs", type=Path, default=RUNS)
    ap.add_argument("--traces", type=Path, default=ROOT / "traces")
    a = ap.parse_args()

    trials = [t for t in sorted(a.job.iterdir()) if t.is_dir() and (t / "result.json").exists()]
    if not trials:
        sys.exit(f"no finished trials in {a.job}")
    for trial in trials:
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
        (out / "SOURCE.txt").write_text(f"Harbor job {a.job.name}, trial {trial.name}, collected {datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC\n")

        if a.config == "best":
            dst = a.traces / a.split / f"{task}.jsonl"
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_text("".join(scrub(f.read_text()) for f in sorted((out / "copperline-traces").glob("*.jsonl"))))
        reward = ((res.get("verifier_result") or {}).get("rewards") or {}).get("reward")
        print(f"{task} {a.config}: reward {reward} -> {out}")


if __name__ == "__main__":
    main()
