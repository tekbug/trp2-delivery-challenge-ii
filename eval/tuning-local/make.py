"""Regenerate the local tuning pool (policy.yaml, prices.json, models.json) from router/policy.yaml.

The rules are copied unchanged from router/policy.yaml; only the models block differs. Run from the
repo root:  python3 eval/tuning-local/make.py
"""

import json, re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "eval/tuning-local"


def main() -> None:
    src = (ROOT / "router/policy.yaml").read_text()
    version = re.search(r"^version: (\S+)", src, re.M).group(1)
    rules = src[src.index("\n# Minimum tier for sensitive code"):]
    head = (OUT / "policy.yaml").read_text().split("\n# Minimum tier for sensitive code")[0]
    head = re.sub(r"router/policy.yaml v\S+\.", f"router/policy.yaml v{version}.", head)
    head = re.sub(r"^version: \S+", f"version: {version}-local", head, flags=re.M)
    (OUT / "policy.yaml").write_text(head + rules)
    local = json.loads((ROOT / "eval/smoke/prices.local.json").read_text())["models"]
    cloud = json.loads((ROOT / "router/prices.json").read_text())["models"]
    prices = json.loads((OUT / "prices.json").read_text())
    prices["models"] = {**local, "anthropic/claude-sonnet-5-5": cloud["anthropic/claude-sonnet-5-5"]}
    (OUT / "prices.json").write_text(json.dumps(prices, indent=2) + "\n")
    (OUT / "models.json").write_text((ROOT / "eval/smoke/models.local.json").read_text())


if __name__ == "__main__":
    main()
