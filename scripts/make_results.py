#!/usr/bin/env python3
"""Write RESULTS.md from runs/, all of it, and refuse when the run set is incomplete.

    python3 scripts/make_results.py                      # held-out: HELDOUT.md ids x A, B, best
    python3 scripts/make_results.py --split tuning       # tuning: whatever runs/tuning/ holds
    python3 scripts/make_results.py --write RESULTS.md   # write the whole file; nothing in it is kept
    python3 scripts/make_results.py --check RESULTS.md   # exit 1 if the file is not exactly what this writes

Nothing in RESULTS.md is written by hand. What the results mean is argued elsewhere: FAILURES.md (why tasks
failed), CLAIMS.md, DESIGN.md (the estimates) and MEMO.md. scripts/test/test_results.py runs the same check.

Integrity check (held-out): every HELDOUT.md id must have a run for A, B and best, and runs/heldout/
must hold no other task. Otherwise the script prints what is missing or extra and exits 1, writing
nothing. --allow-incomplete prints the tables with an INCOMPLETE banner instead (drafts only).

Every number here comes from the run files: the reward from Harbor's verifier, dollars and tokens
from the router's records (every completed call, compaction summaries included), seconds from
Harbor's timings. Trials that ended in an exception (a timeout, say) are listed;
the verifier's reward still decides, and no reward counts as a fail.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from statistics import median

sys.path.insert(0, str(Path(__file__).resolve().parent))
from runlib import CONFIGS, ROOT, Run, cost_split, heldout_ids, load_runs, rel, wilson  # noqa: E402

STRONGEST = "anthropic/claude-opus-5-5"
NAME = {"A": "A", "B": "B", "best": "Best"}  # run directory -> the name used in the text


def pct(x: float | None) -> str:
    return "n/a" if x is None else f"{100 * x:.0f}%"


def money(x: float | None) -> str:
    return "n/a" if x is None else f"${x:.4f}"  # always four decimals, so every ratio below can be recomputed


def secs(x: float | None) -> str:
    return "n/a" if x is None else f"{x / 60:.1f} min"


def integrity(split: str, runs: list[Run], ids: list[str] | None) -> list[str]:
    problems = []
    have = {(r.task, r.config) for r in runs}
    tasks = sorted({r.task for r in runs})
    if ids is not None:
        for t in ids:
            for c in CONFIGS:
                if (t, c) not in have:
                    problems.append(f"missing: {t} x {c}")
        for t in tasks:
            if t not in ids:
                problems.append(f"extra task in runs/{split}/ not in HELDOUT.md: {t}")
    for r in runs:
        if r.config not in CONFIGS:
            problems.append(f"unknown configuration directory: {rel(r.dir)}")
        if not r.result:
            problems.append(f"no result.json: {rel(r.dir)}")
        if not r.records:
            problems.append(f"no router records: {rel(r.dir)}")
    return problems


def oracle_fails(split: str) -> set[str]:
    """Tasks whose reference fix fails here (eval/oracle/<split>/<task>/report.json): no configuration can pass them."""
    base = ROOT / "eval" / "oracle" / split
    if not base.exists():
        return set()
    return {d.name for d in base.iterdir() if (d / "report.json").exists() and not json.loads((d / "report.json").read_text()).get("resolved")}


def estimates(split: str, bests: list[tuple[str, Run]]) -> list[str]:
    """What the router expected a call to cost, written before the call, against what the provider billed."""
    short = lambda m: (m or "").split("/")[-1].removeprefix("claude-").removesuffix(":free")
    L = ["", f"## Estimates against the bill ({split}, Best)", "",
         "Before every call the router writes down what staying and switching would cost. \"Billed\" is the usage the provider reported, at its prices.", "",
         "| Task, call | Switch | Prompt: expected / reported tokens | Already cached | Reply: expected / written | Stay, estimated | Switch, estimated | Billed | Off by |",
         "|---|---|---|---|---|---|---|---|---|"]
    other: list[tuple[float, float]] = []
    prompts: dict[str, list[float]] = {"switch": [], "other": []}
    paid: list[float] = []
    for t, run in bests:
        for rec in run.records:
            est, act = rec.get("estimate") or {}, rec.get("actual")
            ch, dec = est.get("chosen"), rec.get("decision") or {}
            if rec.get("kind") != "decision" or not act or act.get("stop") in ("error", "aborted"):
                continue
            if not ch:
                if dec.get("switched"):  # a retry on the next tier up, after a failed call
                    L.append(f"| {t}, {rec['call']} | {short(dec.get('from'))} to {short(dec.get('model'))} | not priced: `{dec.get('rule')}` after a failed call "
                             f"| {act.get('cacheRead') or 0:,} | {act.get('output') or 0:,} written | none | none | {money(act.get('usd'))} | n/a |")
                continue
            want = ch["tokens"]["cached"] + ch["tokens"]["uncached"]
            got = (act.get("input") or 0) + (act.get("cacheRead") or 0) + (act.get("cacheWrite") or 0)
            switched = bool(dec.get("switched"))
            if want and got:
                prompts["switch" if switched else "other"].append(abs(got - want) / want)
            if ch.get("usd"):
                paid.append(abs(act["usd"] - ch["usd"]) / ch["usd"])
                if not switched:
                    other.append((ch["usd"], act["usd"]))
            if switched:
                stay = est.get("stay") or {}
                off = f"{100 * (act['usd'] - ch['usd']) / ch['usd']:+.0f}%" if ch.get("usd") else "n/a"
                L.append(f"| {t}, {rec['call']} | {short(dec.get('from'))} to {short(dec.get('model'))} | {want:,} / {got:,} | {act.get('cacheRead') or 0:,} "
                         f"| {ch['tokens']['output']:,} / {act.get('output') or 0:,} | {money(stay.get('usd'))} | {money(ch.get('usd'))} | {money(act.get('usd'))} | {off} |")
    med = lambda xs: f"{100 * median(xs):.1f}% (n={len(xs)})" if xs else "n/a"
    within = f"{sum(x <= 0.5 for x in paid)} of {len(paid)}"
    L += ["", f"Median error in the size of the prompt: {med(prompts['switch'])} on switches, {med(prompts['other'])} on other calls. "
          f"Median error in dollars over every paid call: {med(paid)}; {within} were within 50%. "
          f"Paid calls without a switch, added up: estimated {money(sum(e for e, _ in other))}, billed {money(sum(b for _, b in other))}. "
          "A call that failed is left out."]
    return L


def setup(split: str, by: dict[tuple[str, str], Run], tasks: list[str]) -> list[str]:
    """What each configuration was, read from its run files."""
    def cell(values: set) -> str:
        return ", ".join(sorted(str(v) for v in values if v not in (None, ""))) or "n/a"
    rows: dict[str, list[str]] = {}
    for c in CONFIGS:
        rs = [by[(t, c)] for t in tasks if (t, c) in by]
        agents = [((r.result.get("config") or {}).get("agent") or {}) for r in rs]
        kw = [a.get("kwargs") or {} for a in agents]
        starts = [r for run in rs for r in run.records if r.get("kind") == "session_start"]
        days = {(r.result.get("started_at") or "")[:10] for r in rs}
        served = {m for r in rs for m in r.totals()["per_model"]}
        for row, value in (("Model asked for", cell({a.get("model_name") for a in agents})),
                           ("Models that served calls", cell(served)),
                           ("Pi version", cell({k.get("version") for k in kw})),
                           ("Thinking level", cell({k.get("thinking") for k in kw})),
                           ("Turn limit", cell({k.get("max_turns") for k in kw})),
                           ("Policy version", cell({r.get("policy") if isinstance(r.get("policy"), str) else (r.get("policy") or {}).get("version") for r in starts}) if c == "best" else "none: one model on every call"),
                           ("Runs", f"{len(rs)}, one per task" if len(rs) == len(tasks) else str(len(rs))),
                           ("Started (UTC)", cell(days))):
            rows.setdefault(row, []).append(value)
    return [f"## Configurations ({split})", "", "| | A | B | Best |", "|---|---|---|---|"] + [f"| {k} | " + " | ".join(v) + " |" for k, v in rows.items()] + [""]


def by_model(split: str, by: dict[tuple[str, str], Run], tasks: list[str]) -> list[str]:
    """Calls, tokens and dollars per model: where a difference in cost came from."""
    L = ["", f"## Calls, tokens and dollars by model ({split})", "",
         "| Configuration | Model | Calls | Cached input tokens | Uncached input tokens | Output tokens | Cost |", "|---|---|---|---|---|---|---|"]
    for c in CONFIGS:
        sums: dict[str, dict] = {}
        for t in tasks:
            if (t, c) in by:
                for m, x in by[(t, c)].totals()["per_model"].items():
                    for k, v in x.items():
                        sums.setdefault(m, {}).setdefault(k, 0)
                        sums[m][k] += v
        for m, x in sorted(sums.items(), key=lambda kv: -kv[1]["output"]):
            L.append(f"| {NAME[c]} | {m} | {x['calls']} | {x['cacheRead']:,} | {x['input'] + x['cacheWrite']:,} | {x['output']:,} | {money(x['usd'])} |")
    return L


def failed_tests(split: str, by: dict[tuple[str, str], Run], tasks: list[str]) -> list[str]:
    """The hidden tests that kept a run from passing, by name, from the verifier's report."""
    def names(report: Path) -> dict[str, set[str]]:
        r = json.loads(report.read_text()) if report.exists() else {}
        return {g: {k for k, v in (r.get(g) or {}).items() if v != "PASSED"} for g in ("fail_to_pass", "pass_to_pass")}
    L = ["", f"## Hidden tests that failed ({split})", "",
         "\"Target\" tests are the ones the fix must make pass. \"Regression\" tests passed before the change and must still pass.", "",
         "| Task | Configuration | Target tests that failed | Regression tests that failed | Of these, fail with the reference fix too |", "|---|---|---|---|---|"]
    def show(xs: set[str], total: int) -> str:
        if not xs:
            return "none"
        if len(xs) == total and total > 4:
            return f"all {total}"
        count: dict[str, int] = {}
        for x in sorted(xs):
            f = x.split("::")[-1].split("[")[0]
            count[f] = count.get(f, 0) + 1
        return ", ".join(f"`{f}`" + (f" ({n} cases)" if n > 1 else "") for f, n in count.items())
    for t in tasks:
        ref = names(ROOT / "eval" / "oracle" / split / t / "report.json")
        for c in CONFIGS:
            r = by.get((t, c))
            f = r and r.dir / "verifier" / "report.json"
            if not r or r.passed or not f.exists():
                continue
            rep, bad = json.loads(f.read_text()), names(f)
            both = (bad["fail_to_pass"] | bad["pass_to_pass"]) & (ref["fail_to_pass"] | ref["pass_to_pass"])
            L.append(f"| {t} | {NAME[c]} | {show(bad['fail_to_pass'], len(rep['fail_to_pass']))} | {show(bad['pass_to_pass'], len(rep['pass_to_pass']))} "
                     f"| {len(both)} of {len(bad['fail_to_pass'] | bad['pass_to_pass'])} |")
    return L if len(L) > 6 else []


def document(split: str, runs: list[Run], ids: list[str] | None, banner: str | None = None) -> str:
    """The whole file. Nothing in it depends on when it is written, so it can be compared byte for byte."""
    command = "python3 scripts/make_results.py --write RESULTS.md" if split == "heldout" else f"python3 scripts/make_results.py --split {split}"
    return "\n".join([
        "# Results", "",
        f"`scripts/make_results.py` wrote this file from `runs/{split}/`" + (", for the tasks in `HELDOUT.md`" if split == "heldout" else "") + ". Do not edit it by hand. To write it again:", "",
        "```bash", command, "```", "", tables(split, runs, ids, banner), ""])


def tables(split: str, runs: list[Run], ids: list[str] | None, banner: str | None) -> str:
    by = {(r.task, r.config): r for r in runs}
    tasks = ids if ids is not None else sorted({r.task for r in runs})
    unpassable = oracle_fails(split) & set(tasks)
    L: list[str] = []
    if banner:
        L += [f"> **{banner}**", ""]

    # per configuration: every figure the brief asks for, in one table
    summary: dict[str, dict] = {}
    cols: dict[str, dict[str, str]] = {}
    for c in CONFIGS:
        rs = [by[(t, c)] for t in tasks if (t, c) in by]
        n, k = len(rs), sum(r.passed for r in rs)
        tot = [r.totals() for r in rs]
        usd = sum(t["usd"] for t in tot)
        prompt, cached = sum(t["prompt"] for t in tot), sum(t["cacheRead"] for t in tot)
        calls = [x for r in rs for x in r.calls()]
        parts = [p for p in (cost_split(x) for x in calls + [w for r in rs for w in r.warming()]) if p]
        split_usd = {part: sum(p[part] for p in parts) for part in ("cached", "uncached", "output")}
        if abs(sum(split_usd.values()) - usd) > max(0.001, 0.01 * usd):
            L.insert(0, f"> **{c}: the cost split adds up to {money(sum(split_usd.values()))}, but the records say {money(usd)}. Check router/prices.json.**")
        lat = [x["latency_s"] for x in calls if x.get("latency_s")]
        times = sorted(r.agent_seconds for r in rs if r.agent_seconds is not None)
        w = wilson(k, n)
        switches = sum(t["switches"] for t in tot)
        summary[c] = {"n": n, "k": k, "usd": usd}
        per = lambda x: money(x / k) if k else "none passed"
        cols[c] = {
            "Tasks passed": f"{k} of {n}",
            "Pass rate, 95% interval": f"{pct(w[0])} to {pct(w[1])}" if w else "n/a",
            "Total cost": money(usd),
            "**Cost per passed task** (total ÷ passed)": f"**{per(usd)}**",
            "of it, cached input": per(split_usd["cached"]),
            "of it, uncached input": per(split_usd["uncached"]),
            "of it, output": per(split_usd["output"]),
            "Cache hit rate": f"{100 * cached / prompt:.1f}%" if prompt else "n/a",
            "Median latency per LLM call": f"{median(lat):.1f} s" if lat else "n/a",
            "Wall-clock time per task, mean": secs(sum(times) / len(times)) if times else "n/a",
            "Wall-clock time per task, median (range)": f"{secs(median(times))} ({secs(times[0])} to {secs(times[-1])})" if times else "n/a",
            "Model switches, total (per task)": f"{switches} ({switches / n:.1f})" if n else "n/a",
            "LLM calls, total (per task)": f"{sum(t['calls'] for t in tot)} ({sum(t['calls'] for t in tot) / n:.1f})" if n else "n/a",
        }
    L += setup(split, by, tasks)
    L += [f"## Summary ({split}, {len(tasks)} tasks)", "", "| | A | B | Best |", "|---|---|---|---|"]
    L += [f"| {row} | " + " | ".join(cols[c][row] for c in CONFIGS) + " |" for row in cols["A"]]
    L += ["", "The total is everything the configuration spent, failed tasks included. Uncached input includes cache writes. "
          "Wall-clock time is the agent's, without setup and the verifier."]
    if unpassable:
        L += ["", f"Not passable here (Harbor's oracle, which applies the reference fix, fails them: `eval/oracle/`): "
              + ", ".join(sorted(unpassable)) + ". Over the other " + str(len(tasks) - len(unpassable)) + " tasks: "
              + "; ".join(f"{NAME[c]} {sum(by[(t, c)].passed for t in tasks if t not in unpassable and (t, c) in by)}/"
                          f"{sum(1 for t in tasks if t not in unpassable and (t, c) in by)}" for c in CONFIGS) + "."]
    looked = [(t, c) for t in tasks for c in CONFIGS if (t, c) in by and by[(t, c)].looked_up]
    if looked:  # the reward stays what Harbor's verifier gave; this is the rate without those runs
        L += ["", f"Runs that reached the upstream project, and so may have copied its fix: {len(looked)} (listed below). Without them: "
              + "; ".join(f"{NAME[c]} {sum(by[(t, c)].passed for t in tasks if (t, c) in by and (t, c) not in looked)}/"
                          f"{sum(1 for t in tasks if (t, c) in by and (t, c) not in looked)}" for c in CONFIGS) + "."]
    if summary["A"]["usd"] > 0 and summary["best"]["n"]:
        L += ["", f"Best cost {pct(summary['best']['usd'] / summary['A']['usd'])} of A's dollars and passed {summary['best']['k']} tasks to A's {summary['A']['k']}."]

    # per task
    L += ["", f"## Per task ({split})", "",
          "| Task | A | B | Best | Best: calls on " + STRONGEST.split("/")[-1] + " | Best: switches |",
          "|---|---|---|---|---|---|"]
    for t in tasks:
        cells = []
        for c in CONFIGS:
            r = by.get((t, c))
            if not r:
                cells.append("**missing**")
                continue
            tt = r.totals()
            mark = ("pass (looked up the fix)" if r.looked_up else "pass") if r.passed else ("fail (not passable here)" if t in unpassable else "fail (out of time)" if (r.exception or "").startswith("AgentTimeoutError") else "infra fail" if r.exception else "fail")
            cells.append(f"{mark}, {money(tt['usd'])}, {tt['calls']} calls")
        b = by.get((t, "best"))
        if b:
            bt = b.totals()
            strong = bt["per_model"].get(STRONGEST, {}).get("calls", 0)
            extra = [f"{strong}/{bt['calls']}", str(bt["switches"])]
        else:
            extra = ["n/a", "n/a"]
        L.append(f"| {t} | " + " | ".join(cells + extra) + " |")

    # the verifier's own test counts: how far from passing a failed run was
    def tests(report: Path) -> str:
        if not report.exists():
            return "no report"
        r = json.loads(report.read_text())
        ok = lambda g: f"{sum(v == 'PASSED' for v in r[g].values())} of {len(r[g])}"
        return f"{ok('fail_to_pass')}; {ok('pass_to_pass')}"
    L += ["", "Hidden tests passed: the tests the fix must make pass; the tests that passed before and must still pass. "
          "A task passes only when every one does.", "",
          "| Task | Reference fix | A | B | Best |", "|---|---|---|---|---|"]
    for t in tasks:
        L.append(f"| {t} | {tests(ROOT / 'eval' / 'oracle' / split / t / 'report.json')} | "
                 + " | ".join(tests(by[(t, c)].dir / "verifier" / "report.json") if (t, c) in by else "**missing**" for c in CONFIGS) + " |")

    L += failed_tests(split, by, tasks)

    # where Best did worse than A (fixed section: always present, even when empty)
    worse = []
    for t in tasks:
        a, b = by.get((t, "A")), by.get((t, "best"))
        if not a or not b:
            continue
        if a.passed and not b.passed:
            worse.append(f"- {t}: A passed, Best failed{' (' + b.exception + ')' if b.exception else ''}.")
        elif b.totals()["usd"] > a.totals()["usd"]:
            worse.append(f"- {t}: Best cost more than A ({money(b.totals()['usd'])} vs {money(a.totals()['usd'])}).")
        if a.agent_seconds and b.agent_seconds and b.agent_seconds > a.agent_seconds:
            worse.append(f"- {t}: Best took longer than A ({secs(b.agent_seconds)} vs {secs(a.agent_seconds)}).")
    unpaired = [t for t in tasks if (t, "A") not in by or (t, "best") not in by]
    if unpaired:  # never say "no task" about tasks that have no pair to compare
        worse.append(f"- Not compared, A or Best has no run: {', '.join(unpaired)}.")
    L += ["", f"## Where Best did worse than A ({split})", ""] + (worse or ["- No task: Best passed every task A passed, at no more than A's cost, and no slower."])

    L += by_model(split, by, tasks)
    L += estimates(split, [(t, by[(t, "best")]) for t in tasks if (t, "best") in by])

    # D4 (planning/PAPER-NOTES.md): split each Best run into the two places it can lose to A.
    # Routing: calls a cheaper model made, and what the switch audit's judge said about them, when an
    # audit exists (runs/<split>/<task>/best/audit/judgments.jsonl). Handover: switches up, early-stop
    # handovers, and the strongest model's calls right after a switch up (it starts from another model's
    # history, without that model's reasoning).
    L += ["", f"## Best's calls, split by where they can lose to A ({split})", "",
          "| Task | Best | Cheaper-model calls | Audited: strongest better (major / minor) of judged | Switches up | Strongest-model calls right after a switch up | Sub-tasks (level 2): child calls, cost |",
          "|---|---|---|---|---|---|---|"]
    for t in tasks:
        b = by.get((t, "best"))
        if not b:
            continue
        # level 1 only here: a sub-task's child calls are in the last column
        calls = [c for c in b.calls() if c["kind"] != "compaction" and not c["subtask"]]
        cheap = sum(1 for c in calls if c.get("model") != STRONGEST)
        ups, after_up, prev_tier = 0, 0, None
        for c in calls:
            tier = (c["record"].get("decision") or {}).get("tier")
            if c["record"].get("switch") and None not in (prev_tier, tier) and tier > prev_tier:
                ups += 1
                after_up += c.get("model") == STRONGEST
            prev_tier = tier if tier is not None else prev_tier
        n_sub = sum(1 for r in b.records if r.get("kind") == "subtask")
        bt = b.totals()
        sub_cell = f"{n_sub}: {bt['subtask_calls']} calls, {money(bt['subtask_usd'])}" if n_sub else "0"
        jpath = b.dir / "audit" / "judgments.jsonl"
        if jpath.exists():
            js = [json.loads(l) for l in jpath.read_text().splitlines() if l.strip()]
            judged = [j for j in js if not j.get("error")]
            major = sum(1 for j in judged if j.get("better") == "strongest" and j.get("harm") == "major")
            minor = sum(1 for j in judged if j.get("better") == "strongest" and j.get("harm") != "major")
            audit = f"{major} / {minor} of {len(judged)}"
        else:
            audit = "not audited"
        mark = "pass" if b.passed else "fail"
        L.append(f"| {t} | {mark} | {cheap} of {len(calls)} | {audit} | {ups} | {after_up} | {sub_cell} |")

    # D1: does the strongest model think harder only at the moment of trouble? Output tokens per call on
    # the strongest model when UP-EFFORT fired, against its other calls, with A's calls for reference.
    def out_tokens(rs: list, pred) -> list[int]:
        return [c.get("output") or 0 for r in rs for c in r.calls() if c["kind"] != "compaction" and c.get("model") == STRONGEST and pred(c)]
    bests = [by[(t, "best")] for t in tasks if (t, "best") in by]
    As = [by[(t, "A")] for t in tasks if (t, "A") in by]
    fired = lambda c: "UP-EFFORT" in ((c["record"].get("policy") or {}).get("fired") or [])
    burst, rest, a_out = out_tokens(bests, fired), out_tokens(bests, lambda c: not fired(c)), out_tokens(As, lambda c: True)
    mean = lambda xs: f"{sum(xs) / len(xs):,.0f} (n={len(xs)})" if xs else "n/a (n=0)"
    L += ["", "A sub-task's child starts fresh from a written spec, so it is the router's other handover: its "
          "calls are counted in every total above, and listed in the last column."]
    L += ["", f"## Thinking at the moment of trouble ({split})", "",
          f"Output tokens per call on {STRONGEST}: Best when `UP-EFFORT` fired {mean(burst)}; Best otherwise {mean(rest)}; "
          f"configuration A {mean(a_out)}. The rules raise effort only when a step-up rule fires on the strongest model "
          "(planning/PAPER-NOTES.md, D1)."]

    # upstream lookups: did a model fetch the project whose fix it was asked to write?
    L += ["", f"## Upstream lookups ({split})", "",
          "Upstream blocked: while the agent worked, its container could reach only the model APIs "
          "(`eval/harbor/upstream_block.py`). Attempts are commands that tried to fetch the project from GitHub or PyPI; "
          "found by `scripts/upstream.py`, which sees downloads, not what a model remembers from training.", "",
          "| Configuration | Runs | Upstream blocked | Runs with an attempt | Attempts | Runs that reached upstream |",
          "|---|---|---|---|---|---|"]
    for c in CONFIGS:
        rs = [by[(t, c)] for t in tasks if (t, c) in by]
        tries = [r.upstream_attempts() for r in rs]
        L.append(f"| {NAME[c]} | {len(rs)} | {sum(r.allowed_hosts is not None for r in rs)} of {len(rs)} | {sum(1 for x in tries if x)} | {sum(map(len, tries))} "
                 f"| {', '.join(t for t, c2 in looked if c2 == c) or 'none'} |")

    L += ["", f"## Cache left by other runs ({split})", "",
          "Anthropic's prompt cache belongs to the account, not the run. A run that starts within five minutes of another "
          "reads Pi's system prompt, and sometimes the task, from the cache the other run paid for. The costs above are what "
          "was billed; the last column is what they would be without this.", "",
          "| Configuration | Runs that read such a cache | Tokens | It saved | Total $ without it |",
          "|---|---|---|---|---|"]
    for c in CONFIGS:
        rs = [by[(t, c)] for t in tasks if (t, c) in by]
        b = [r.borrowed_cache() for r in rs]
        saved = sum(x["usd"] for x in b)
        L.append(f"| {NAME[c]} | {sum(1 for x in b if x['tokens'])} of {len(rs)} | {sum(x['tokens'] for x in b):,} | {money(saved)} | {money(summary[c]['usd'] + saved)} |")

    # requests Pi sends on its own, which the router never sees
    L += ["", f"## Cache warming by Pi ({split})", "",
          "During a long test run Pi 1.8.0 re-reads the prompt every few minutes to keep Anthropic's cache alive, when that should save at least "
          "$0.05. It does so only when the session's own model declares a cache lifetime, so a routed session (`router/auto`) gets none. "
          "These requests reach none of the router's hooks. Their cost, from Pi's session file, is in every dollar figure above.", "",
          "| Configuration | Runs with warming | Requests | Cost |", "|---|---|---|---|"]
    for c in CONFIGS:
        ws = [w for t in tasks if (t, c) in by and (w := by[(t, c)].totals()["warming"])["requests"]]
        L.append(f"| {NAME[c]} | {len(ws)} of {sum(1 for t in tasks if (t, c) in by)} | {sum(w['requests'] for w in ws)} | {money(sum(w['usd'] for w in ws))} |")

    # infrastructure failures, and Harbor's totals beside ours
    infra = [f"- {r.task} x {NAME[r.config]}: {r.exception}" + (" (the verifier still ran, and passed)" if r.passed else "") for t in tasks for c in CONFIGS if (r := by.get((t, c))) and r.exception]
    if infra:
        L += ["", "## Trials that ended in an exception (the verifier's reward decides pass or fail)", ""] + infra
    L += ["", "## Token totals: router records vs Harbor", "",
          "| Task | Config | Router prompt tokens (cached) | Harbor input tokens (cached) | Router output | Harbor output | Of the router's: sub-task prompt / output |",
          "|---|---|---|---|---|---|---|"]
    for t in tasks:
        for c in CONFIGS:
            r = by.get((t, c))
            if not r:
                continue
            tt, h = r.totals(), r.harbor_tokens()
            L.append(f"| {t} | {NAME[c]} | {tt['prompt']} ({tt['cacheRead']}) | {h['input']} ({h['cached']}) | {tt['output']} | {h['output']} | {tt['subtask_prompt']} / {tt['subtask_output']} |")
    L += ["", "Harbor counts the tokens in the parent Pi session only. A sub-task runs in a Pi process of its own, "
          "so its tokens are in the router's records (last column) and not in Harbor's."]
    return "\n".join(L)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--split", default="heldout", choices=("heldout", "tuning"))
    ap.add_argument("--heldout", type=Path, default=ROOT / "HELDOUT.md")
    ap.add_argument("--write", type=Path, help="write the whole file here (RESULTS.md)")
    ap.add_argument("--check", type=Path, help="exit 1 if this file is not exactly what --write would write")
    ap.add_argument("--allow-incomplete", action="store_true")
    ap.add_argument("--runs", type=Path, default=ROOT / "runs")
    a = ap.parse_args()

    runs = load_runs(a.split, a.runs)
    ids = heldout_ids(a.heldout) if a.split == "heldout" else None
    if a.split == "heldout" and not ids:
        sys.exit(f"no task ids found in {a.heldout}")
    problems = integrity(a.split, runs, ids)
    if problems and not a.allow_incomplete:
        print("\n".join(problems), file=sys.stderr)
        sys.exit(f"integrity check failed: {len(problems)} problem(s); nothing written")
    banner = f"INCOMPLETE: {len(problems)} problem(s): " + "; ".join(problems[:5]) if problems else None
    text = document(a.split, runs, ids, banner)
    if a.check:
        if not a.check.exists() or a.check.read_text() != text:
            sys.exit(f"{rel(a.check)} is not what this script writes; run it with --write {a.check}")
        print(f"{rel(a.check)} is exactly what this script writes")
    elif a.write:
        a.write.write_text(text)
        print(f"wrote {rel(a.write)}")
    else:
        print(text, end="")


if __name__ == "__main__":
    main()
