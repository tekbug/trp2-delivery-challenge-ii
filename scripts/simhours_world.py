"""Offline help for the Copperline world v2 (the bundled Sim Hours checkers only read world v1).

  simhours_world.py check WORLD            structural check of the world v2; exit 1 on a problem
  simhours_world.py v1-view WORLD OUT      write a v1 view of its units for the scenario checker

The engine is the authority on a world v2 (world_validate, scenario_check, or the Project card's
Check button). This script only catches the slips that are cheap to catch offline: ids, `use`
refs, ports, connectors, and the software-domain rules the engine gave us on 2026-12-09:
"domain": "software", an id software/<slug>, and at least one software component beside the units.

The v1 view keeps every unit (`use: builtin/<kind>@1`) as a v1 component (kind, ports, params) and
drops the composed components and their connectors. Incident scenarios only name units, so the
scenario checker's references still resolve; the view is staged for checking and never packed.
"""

import re
import sys

import yaml

UNIT = re.compile(r"^builtin/([a-z_]+)@1$")
COMPOSED = re.compile(r"^([a-z0-9][a-z0-9-]*)/[a-z0-9][a-z0-9._-]*@\d+\.\d+\.\d+$")
SLUG = r"[a-z0-9][a-z0-9._-]{0,99}"


def load(path):
    with open(path, encoding="utf-8") as f:
        return yaml.safe_load(f)


def check(world):
    problems = []
    if world.get("domain") != "software":
        problems.append('domain: expected "software"')
    if not re.fullmatch(rf"software/{SLUG}", str(world.get("id", ""))):
        problems.append("id: expected software/<slug>")
    comps = world.get("components") or []
    ids = [c.get("id") for c in comps]
    if len(ids) != len(set(ids)):
        problems.append("components: duplicate ids")
    ports = {}
    software = 0
    for c in comps:
        use = str(c.get("use", ""))
        if UNIT.match(use):
            declared = (c.get("props") or {}).get("ports")
            if not isinstance(declared, list):
                problems.append(f"{c.get('id')}: a unit declares its ports in props.ports")
                declared = []
            ports[c.get("id")] = {p.get("id") for p in declared}
        elif m := COMPOSED.match(use):
            software += m.group(1) == "software"
            ports[c.get("id")] = None  # the component's interface has them; the engine checks
        else:
            problems.append(f"{c.get('id')}: use {use!r} is neither builtin/<kind>@1 nor <domain>/<slug>@x.y.z")
    if not software:
        problems.append("components: a software world needs at least one software/<slug>@x.y.z component")
    for conn in world.get("connectors") or []:
        for end in ("from", "to"):
            comp, _, port = str(conn.get(end, "")).partition(".")
            if comp not in ports:
                problems.append(f"{conn.get('id')}.{end}: no component {comp!r}")
            elif ports[comp] is not None and port not in ports[comp]:
                problems.append(f"{conn.get('id')}.{end}: {comp} has no port {port!r}")
    return problems, len(comps) - software, software


def v1_view(world):
    units, comps = set(), []
    for c in world.get("components") or []:
        m = UNIT.match(str(c.get("use", "")))
        if not m:
            continue
        props = dict(c.get("props") or {})
        ports = props.pop("ports", [])
        comp = {"id": c["id"], "kind": m.group(1), "title": c.get("title", c["id"])}
        comp.update({"fidelity": "simulated", "ports": ports, "params": props})
        comps.append(comp)
        units.add(c["id"])
    conns = []
    for conn in world.get("connectors") or []:
        a, _, ap = conn["from"].partition(".")
        b, _, bp = conn["to"].partition(".")
        if a in units and b in units:
            out = {"id": conn["id"], "from": {"component_id": a, "port_id": ap}}
            out["to"] = {"component_id": b, "port_id": bp}
            out.update({k: v for k, v in conn.items() if k not in ("id", "from", "to")})
            conns.append(out)
    head = {k: world[k] for k in ("id", "version", "title")}
    return {**head, "components": comps, "connectors": conns}


def main(argv):
    if len(argv) == 3 and argv[1] == "check":
        problems, units, software = check(load(argv[2]))
        for p in problems:
            print(f"  error  {p}")
        print(f"world v2: {units} units, {software} software component(s), {len(problems)} problem(s)")
        return 1 if problems else 0
    if len(argv) == 4 and argv[1] == "v1-view":
        with open(argv[3], "w", encoding="utf-8") as f:
            yaml.safe_dump(v1_view(load(argv[2])), f, sort_keys=False, allow_unicode=True)
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
