"""Validate every parameter block of a Sim Hours bundle against the catalog's JSON Schemas.

  simhours_params.py CATALOG WORLD SCENARIO_DIR...      exit 1 on any problem

The skills' check.py validates params with a small validator that skips two JSON Schema rules:
additionalProperties given as a schema (how map params such as `where`, `holds`, `mix` and
`routes` type their values) and propertyNames. On 2026-12-09 the engine refused
store.cancel_where with `where: {campaign: [payments]}` ("Input should be a valid string"),
which check.py had passed. This runs a full validator (jsonschema) on:

  world.yaml       each unit's props (ports aside)        component_kinds[<kind>].params
  scenario.yaml    beats[].effect, actions[].effect        beat_effects / action_effects
                   evidence[].generator                    evidence_generators
  sealed.yaml      faults[]                                fault_drivers[<mechanism>]
                   answer_key fix and containment checks   grader_checks[<kind>]
  rubric.yaml      oracle_trajectory[] tool args           tools[<tool>]

The catalog is the skill's copy of the engine's; the engine stays the authority.
"""

import json
import os
import re
import sys

import yaml
from jsonschema.validators import validator_for

UNIT = re.compile(r"^builtin/([a-z_]+)@1$")


def load(path):
    with open(path, encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


class Lint:
    def __init__(self, catalog):
        self.cat = catalog
        self.problems = []

    def check(self, where, section, name, value):
        entry = self.cat[section].get(name)
        if entry is None:
            self.problems.append(f"{where}: {name!r} is not in the catalog's {section}")
            return
        schema = entry if section == "tools" else entry["params"]
        validator = validator_for(schema)(schema)
        for err in sorted(validator.iter_errors(value), key=lambda e: list(e.absolute_path)):
            at = ".".join(str(p) for p in err.absolute_path)
            self.problems.append(f"{where}{'.' + at if at else ''}: {err.message}")

    def world(self, path):
        for i, comp in enumerate(load(path).get("components") or []):
            m = UNIT.match(str(comp.get("use", "")))
            if m:
                props = {k: v for k, v in (comp.get("props") or {}).items() if k != "ports"}
                self.check(f"world.yaml components[{i}].props", "component_kinds", m.group(1), props)

    def scenario(self, folder):
        s = load(os.path.join(folder, "scenario.yaml"))
        for key, section in (("beats", "beat_effects"), ("actions", "action_effects")):
            for i, item in enumerate(s.get(key) or []):
                eff = item.get("effect") or {}
                where = f"scenario.yaml {key}[{i}].effect.params"
                self.check(where, section, eff.get("type"), eff.get("params") or {})
        for i, item in enumerate(s.get("evidence") or []):
            gen = item.get("generator") or {}
            where = f"scenario.yaml evidence[{i}].generator.params"
            self.check(where, "evidence_generators", gen.get("name"), gen.get("params") or {})
        sealed_path = os.path.join(folder, "sealed.yaml")
        if os.path.exists(sealed_path):
            sealed = load(sealed_path)
            for i, fault in enumerate(sealed.get("faults") or []):
                where = f"sealed.yaml faults[{i}].params"
                self.check(where, "fault_drivers", fault.get("mechanism"), fault.get("params") or {})
            key = sealed.get("answer_key") or {}
            for group in ("fix_checks", "containment_checks"):
                for i, chk in enumerate(key.get(group) or []):
                    where = f"sealed.yaml answer_key.{group}[{i}].params"
                    self.check(where, "grader_checks", chk.get("kind"), chk.get("params") or {})
        rubric_path = os.path.join(folder, "rubric.yaml")
        if os.path.exists(rubric_path):
            for i, step in enumerate(load(rubric_path).get("oracle_trajectory") or []):
                where = f"rubric.yaml oracle_trajectory[{i}].args"
                self.check(where, "tools", step.get("tool"), step.get("args") or {})


def main(argv):
    if len(argv) < 4:
        print(__doc__)
        return 2
    with open(argv[1], encoding="utf-8") as f:
        lint = Lint(json.load(f))
    lint.world(argv[2])
    for folder in argv[3:]:
        lint.scenario(folder)
    for p in lint.problems:
        print(f"  error  {p}")
    print(f"params lint: {len(lint.problems)} problem(s)")
    return 1 if lint.problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
