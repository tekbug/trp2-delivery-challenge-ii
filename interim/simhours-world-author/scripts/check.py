#!/usr/bin/env python3
"""Check a Sim Hours world before you upload it. Needs only Python 3.9+ and PyYAML.

    python3 scripts/check.py [WORLD] [--catalog reference/catalog.json]

WORLD is a world.yaml file or a folder holding one (default: the current folder). The catalog
defaults to ../reference/catalog.json next to this script.

This is a convenience that catches most mistakes early: the shape of the file, ids, kinds and
their params, ports and connectors, references between components, and integers only. The engine's
compiler is authoritative: check the world online (POST /api/authoring/check, alone or with a scenario, or
the author MCP's content_validate for the world alone) for the real verdict. Messages name files,
paths and ids, never your text, so the output is safe to paste into a chat.

On success it also lists the fault mechanisms the world supports (from the catalog): the kinds of
failure a scenario on this world can plant.

Exit status: 0 no errors (warnings may remain), 1 errors, 2 the files or catalog cannot be read.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

try:
    import yaml
    from yaml.composer import ComposerError
    from yaml.constructor import ConstructorError
    from yaml.nodes import MappingNode, ScalarNode
except ImportError:  # pragma: no cover - depends on the machine
    sys.exit("check.py needs PyYAML: pip install pyyaml")

# ── Strict YAML (the engine's subset) ─────────────────────────────────────────────────────────

_REFUSE = "tag:simhours:refuse:"
_REFUSED_PLAIN = [
    (
        "float (use an integer: basis points, ms)",
        r"^[-+]?(?:\.[0-9]+|[0-9][0-9_]*\.[0-9_]*|[0-9][0-9_]*[eE][-+]?[0-9]+)(?:[eE][-+]?[0-9]+)?$",
    ),
    ("inf/nan", r"^(?:[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$"),
    ("unquoted time like 13:05", r"^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+(?:\.[0-9_]*)?$"),
    ("unquoted date or timestamp", r"^[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}(?:[Tt ].*)?$"),
    ("octal, hex or binary integer", r"^[-+]?0(?:[0-7_]+|x[0-9a-fA-F_]+|o[0-7]+|b[01_]+)$"),
    ("integer with underscores", r"^[-+]?[0-9]+(?:_[0-9]+)+$"),
    (
        "yes/no/on/off boolean (write true/false or quote it)",
        r"^(?:y|Y|yes|Yes|YES|n|N|no|No|NO|on|On|ON|off|Off|OFF|True|TRUE|False|FALSE)$",
    ),
]


class _Strict(yaml.SafeLoader):
    yaml_implicit_resolvers: dict[Any, Any] = {}  # noqa: RUF012 - reset: only ours apply

    def compose_node(self, parent: Any, index: Any) -> Any:
        event = self.peek_event()
        if isinstance(event, yaml.AliasEvent):
            raise ComposerError(None, None, "aliases (*name) are not allowed", event.start_mark)
        if getattr(event, "anchor", None) is not None:
            raise ComposerError(None, None, "anchors (&name) are not allowed", event.start_mark)
        if getattr(event, "tag", None) not in (None, "!"):
            raise ComposerError(None, None, "explicit tags are not allowed", event.start_mark)
        return super().compose_node(parent, index)

    def construct_mapping(self, node: MappingNode, deep: bool = False) -> dict[Any, Any]:
        seen: set[str] = set()
        for key_node, _ in node.value:
            if not isinstance(key_node, ScalarNode) or key_node.tag != "tag:yaml.org,2002:str":
                raise ConstructorError(None, None, "mapping keys must be strings", key_node.start_mark)
            if key_node.value == "<<":
                raise ConstructorError(None, None, "merge keys (<<) are not allowed", key_node.start_mark)
            if key_node.value in seen:
                raise ConstructorError(None, None, f"duplicate key {key_node.value!r}", key_node.start_mark)
            seen.add(key_node.value)
        return super().construct_mapping(node, deep=deep)


def _refuser(kind: str) -> Any:
    def construct(loader: Any, node: Any) -> Any:
        raise ConstructorError(None, None, f"{kind} is not allowed; quote it if it is text", node.start_mark)

    return construct


for _name, _pattern in _REFUSED_PLAIN:
    _Strict.add_implicit_resolver(_REFUSE + _name, re.compile(_pattern), None)
    _Strict.add_constructor(_REFUSE + _name, _refuser(_name))
_Strict.add_implicit_resolver("tag:yaml.org,2002:bool", re.compile(r"^(?:true|false)$"), list("tf"))
_Strict.add_implicit_resolver("tag:yaml.org,2002:null", re.compile(r"^(?:~|null|)$"), ["~", "n", ""])
_Strict.add_implicit_resolver("tag:yaml.org,2002:int", re.compile(r"^[-+]?(?:0|[1-9][0-9]*)$"), None)
MAX_SAFE_INT = 2**53 - 1


# ── Reporting ─────────────────────────────────────────────────────────────────────────────────


class Report:
    def __init__(self) -> None:
        self.lines: list[tuple[str, str, str, str, str]] = []

    def error(self, file: str, path: str, code: str, message: str) -> None:
        self.lines.append(("error", file, path, code, message))

    def warn(self, file: str, path: str, code: str, message: str) -> None:
        self.lines.append(("warning", file, path, code, message))

    @property
    def errors(self) -> int:
        return sum(1 for line in self.lines if line[0] == "error")

    def print(self) -> None:
        for severity, file, path, code, message in self.lines:
            print(f"{severity}: {file}: {path or '<root>'}: {code}: {message}")
        warnings = len(self.lines) - self.errors
        print(f"\n{self.errors} error(s), {warnings} warning(s).", end=" ")
        if self.errors:
            print("Fix the errors and run it again.")
        else:
            print("Looks good: check it online for the engine's verdict.")


def load_strict(path: Path, report: Report) -> Any:
    try:
        data = yaml.load(path.read_text(encoding="utf-8"), Loader=_Strict)  # noqa: S506 - a SafeLoader
    except yaml.MarkedYAMLError as exc:
        mark = exc.problem_mark or exc.context_mark
        where = f"line {mark.line + 1}, column {mark.column + 1}" if mark else ""
        report.error(path.name, where, "yaml", exc.problem or "invalid YAML")
        return None
    except (yaml.YAMLError, UnicodeDecodeError) as exc:
        report.error(path.name, "", "yaml", f"cannot read: {type(exc).__name__}")
        return None

    def ints(value: Any, where: str) -> None:
        if isinstance(value, int) and not isinstance(value, bool) and abs(value) > MAX_SAFE_INT:
            report.error(path.name, where, "yaml", "integer out of the safe range")
        elif isinstance(value, list):
            for i, v in enumerate(value):
                ints(v, f"{where}[{i}]")
        elif isinstance(value, dict):
            for k, v in value.items():
                ints(v, f"{where}.{k}" if where else k)

    ints(data, "")
    return data


# ── A small JSON Schema subset (what the catalog's params schemas use) ───────────────────────

_TYPES = {
    "string": lambda v: isinstance(v, str),
    "integer": lambda v: isinstance(v, int) and not isinstance(v, bool),
    "boolean": lambda v: isinstance(v, bool),
    "array": lambda v: isinstance(v, list),
    "object": lambda v: isinstance(v, dict),
    "null": lambda v: v is None,
}


def schema_errors(value: Any, schema: dict[str, Any], root: dict[str, Any], where: str = "") -> list[str]:
    """Problems with ``value`` against ``schema`` (``$ref``, ``anyOf``, types, bounds, properties)."""
    if "$ref" in schema:
        name = schema["$ref"].rsplit("/", 1)[-1]
        return schema_errors(value, root.get("$defs", {}).get(name, {}), root, where)
    if "anyOf" in schema:
        options = [schema_errors(value, s, root, where) for s in schema["anyOf"]]
        return [] if any(not o for o in options) else min(options, key=len)
    at = f"{where}: " if where else ""
    kind = schema.get("type")
    if kind and not _TYPES.get(kind, lambda v: True)(value):
        return [f"{at}expected {kind}"]
    if "const" in schema and value != schema["const"]:
        return [f"{at}must be {schema['const']!r}"]
    if "enum" in schema and value not in schema["enum"]:
        return [f"{at}must be one of {', '.join(map(str, schema['enum']))}"]
    out: list[str] = []
    if isinstance(value, str):
        if len(value) < schema.get("minLength", 0) or len(value) > schema.get("maxLength", 10**9):
            out.append(f"{at}length out of range")
        if "pattern" in schema and not re.search(schema["pattern"], value):
            out.append(f"{at}does not match {schema['pattern']}")
    if isinstance(value, int) and not isinstance(value, bool):
        if "minimum" in schema and value < schema["minimum"]:
            out.append(f"{at}must be >= {schema['minimum']}")
        if "maximum" in schema and value > schema["maximum"]:
            out.append(f"{at}must be <= {schema['maximum']}")
    if isinstance(value, list):
        if len(value) < schema.get("minItems", 0) or len(value) > schema.get("maxItems", 10**9):
            out.append(f"{at}number of items out of range")
        if isinstance(schema.get("items"), dict):
            for i, item in enumerate(value):
                out += schema_errors(item, schema["items"], root, f"{where}[{i}]")
    if isinstance(value, dict):
        props = schema.get("properties", {})
        for req in schema.get("required", []):
            if req not in value:
                out.append(f"{at}missing {req}")
        for key, item in value.items():
            if key in props:
                out += schema_errors(item, props[key], root, f"{where}.{key}" if where else key)
            elif schema.get("additionalProperties") is False:
                out.append(f"{at}unknown param {key}")
    return out


# ── The checks ────────────────────────────────────────────────────────────────────────────────

WORLD_KEYS = ["id", "version", "title", "components", "connectors"]
COMPONENT_KEYS = {"id", "kind", "title", "ports", "params", "fidelity"}
CONNECTOR_KEYS = {"id", "from", "to", "kind", "protocol"}
DIRECTIONS = {"in", "out", "inout"}
# Params that name another component, and the kinds each may name: the common ref_kind rules of
# the compiler (worker rules, routes, calls and jobs are left to the online check).
REFS = {
    ("object_store", "source"): {"message_log"},
    ("scheduled_job", "target"): {"message_log"},
    ("table", "source"): {"object_store"},
    ("dashboard", "source"): {"table"},
    ("worker", "source"): {"outbox", "queue"},
    ("worker", "target"): {"outbox", "queue", "external_api"},
    ("outbox", "dead_letter"): {"queue"},
    ("queue", "dead_letter"): {"queue"},
    ("gate", "target"): {"worker"},
}
F = "world.yaml"


class WorldChecker:
    def __init__(self, cat: dict[str, Any], report: Report) -> None:
        self.cat = cat
        self.r = report
        self.slug = re.compile(cat["id_patterns"]["slug"])
        self.semver = re.compile(cat["id_patterns"]["semver"])
        self.kinds: dict[str, str] = {}

    def _slug(self, value: Any, where: str, what: str) -> bool:
        if not isinstance(value, str) or not self.slug.match(value):
            self.r.error(F, where, "id", f"{what} is a lower-case slug")
            return False
        return True

    def check(self, w: dict[str, Any]) -> None:
        for key in WORLD_KEYS:
            if key not in w:
                self.r.error(F, key, "missing", "required")
        for key in w:
            if key not in WORLD_KEYS:
                code = "world_fault" if key in ("faults", "fault", "answer_key") else "unknown_key"
                why = (
                    "a world never holds a fault; faults go in a scenario"
                    if code == "world_fault"
                    else "not a world field"
                )
                self.r.error(F, key, code, why)
        self._slug(w.get("id"), "id", "the world id")
        if not isinstance(w.get("version"), str) or not self.semver.match(w.get("version", "")):
            self.r.error(
                F, "version", "semver", "a semver like 1.0.0, quoted if YAML would read it as a number"
            )
        title = w.get("title")
        if not isinstance(title, str) or not 1 <= len(title) <= 200:
            self.r.error(F, "title", "title", "a title of 1 to 200 characters")
        comps = w.get("components")
        conns = w.get("connectors")
        if not isinstance(comps, list) or not comps:
            self.r.error(F, "components", "shape", "expected a non-empty list")
            comps = []
        if not isinstance(conns, list):
            self.r.error(F, "connectors", "shape", "expected a list")
            conns = []
        ports = self.components(comps)
        self.references(comps)
        self.connectors(conns, ports)

    def components(self, comps: list[Any]) -> dict[str, dict[str, str]]:
        ports: dict[str, dict[str, str]] = {}
        kinds_cat = self.cat["component_kinds"]
        for i, comp in enumerate(comps):
            where = f"components[{i}]"
            if not isinstance(comp, dict):
                self.r.error(F, where, "shape", "expected a mapping")
                continue
            for key in sorted(COMPONENT_KEYS - {"title"} - set(comp)):
                self.r.error(F, f"{where}.{key}", "missing", "required")
            for key in sorted(set(comp) - COMPONENT_KEYS):
                self.r.error(F, f"{where}.{key}", "unknown_key", "not a component field")
            cid = comp.get("id")
            if self._slug(cid, f"{where}.id", "a component id"):
                if cid in self.kinds:
                    self.r.error(F, f"{where}.id", "duplicate", f"{cid} is used twice")
                self.kinds[cid] = str(comp.get("kind"))
            title = comp.get("title")
            if not isinstance(title, str) or not 1 <= len(title) <= 200:
                self.r.error(F, f"{where}.title", "title", "a title of 1 to 200 characters")
            kind = comp.get("kind")
            if comp.get("fidelity") not in self.cat["fidelities"]:
                self.r.error(F, f"{where}.fidelity", "fidelity", "use fidelity: simulated")
            own: dict[str, str] = {}
            raw_ports = comp.get("ports")
            if not isinstance(raw_ports, list):
                self.r.error(F, f"{where}.ports", "shape", "expected a list of {id, direction}")
                raw_ports = []
            for j, port in enumerate(raw_ports):
                pwhere = f"{where}.ports[{j}]"
                if not isinstance(port, dict) or set(port) != {"id", "direction"}:
                    self.r.error(F, pwhere, "shape", "a port is {id, direction}")
                    continue
                if self._slug(port["id"], f"{pwhere}.id", "a port id") and port["id"] in own:
                    self.r.error(F, f"{pwhere}.id", "duplicate", "duplicate port id")
                if port["direction"] not in DIRECTIONS:
                    self.r.error(F, f"{pwhere}.direction", "direction", "use in, out or inout")
                own[str(port["id"])] = str(port["direction"])
            if isinstance(cid, str):
                ports[cid] = own
            if kind not in kinds_cat:
                self.r.error(F, f"{where}.kind", "kind_unknown", f"{kind} is not a component kind")
                continue
            params = comp.get("params", {})
            if not isinstance(params, dict):
                self.r.error(F, f"{where}.params", "shape", "expected a mapping")
                continue
            schema = kinds_cat[kind]["params"]
            for problem in schema_errors(params, schema, schema):
                self.r.error(F, f"{where}.params", "kind_params", problem)
            if "card" not in params:
                self.r.warn(
                    F,
                    f"{where}.params.card",
                    "no_card",
                    "add a card (purpose, owner): Learn and agents read it",
                )
        return ports

    def references(self, comps: list[Any]) -> None:
        for i, comp in enumerate(comps):
            if not isinstance(comp, dict) or not isinstance(comp.get("params"), dict):
                continue
            kind = comp.get("kind")
            for (ref_kind, field), allowed in sorted(REFS.items()):
                if ref_kind != kind or field not in comp["params"]:
                    continue
                ref = comp["params"][field]
                where = f"components[{i}].params.{field}"
                if ref not in self.kinds:
                    self.r.error(F, where, "ref_component", f"{ref} is not a component")
                elif self.kinds[ref] not in allowed:
                    self.r.error(F, where, "ref_kind", f"{ref} must be one of {', '.join(sorted(allowed))}")

    def connectors(self, conns: list[Any], ports: dict[str, dict[str, str]]) -> None:
        seen: set[str] = set()
        linked: set[str] = set()
        protocols = set(self.cat.get("protocols", []))
        for i, conn in enumerate(conns):
            where = f"connectors[{i}]"
            if not isinstance(conn, dict):
                self.r.error(F, where, "shape", "expected a mapping")
                continue
            for key in sorted({"id", "from", "to", "kind"} - set(conn)):
                self.r.error(F, f"{where}.{key}", "missing", "required")
            for key in sorted(set(conn) - CONNECTOR_KEYS):
                self.r.error(F, f"{where}.{key}", "unknown_key", "not a connector field")
            if self._slug(conn.get("id"), f"{where}.id", "a connector id"):
                if conn["id"] in seen:
                    self.r.error(F, f"{where}.id", "duplicate", f"{conn['id']} is used twice")
                seen.add(conn["id"])
            if conn.get("kind") not in self.cat["connector_kinds"]:
                self.r.error(
                    F,
                    f"{where}.kind",
                    "connector_kind",
                    f"use one of {', '.join(self.cat['connector_kinds'])}",
                )
            if "protocol" in conn and protocols and conn["protocol"] not in protocols:
                self.r.error(F, f"{where}.protocol", "protocol", "not a known protocol (see the catalog)")
            elif "protocol" not in conn:
                self.r.warn(
                    F, f"{where}.protocol", "no_protocol", "name the wire protocol (rest, sql, kafka …)"
                )
            for end in ("from", "to"):
                ref = conn.get(end)
                if not isinstance(ref, dict) or set(ref) != {"component_id", "port_id"}:
                    self.r.error(F, f"{where}.{end}", "shape", "expected {component_id, port_id}")
                    continue
                if ref["port_id"] not in ports.get(ref["component_id"], {}):
                    self.r.error(F, f"{where}.{end}", "ref_port", "component or port does not resolve")
                linked.add(str(ref["component_id"]))
        for cid in sorted(set(self.kinds) - linked):
            self.r.warn(F, cid, "unconnected", "no connector reaches this component")

    def mechanisms(self) -> list[dict[str, Any]]:
        kinds = set(self.kinds.values())
        return [m for m in self.cat.get("mechanisms", []) if kinds.intersection(m["kinds"])]


def main(argv: list[str] | None = None) -> int:
    here = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("world", nargs="?", default=".")
    parser.add_argument("--catalog", default=str(here.parent / "reference" / "catalog.json"))
    args = parser.parse_args(argv)
    path = Path(args.world)
    if path.is_dir():
        path = path / "world.yaml"
    try:
        cat = json.loads(Path(args.catalog).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        print(f"cannot read the catalog at {args.catalog}", file=sys.stderr)
        return 2
    if not path.is_file():
        print(f"no world file at {path}", file=sys.stderr)
        return 2
    report = Report()
    data = load_strict(path, report)
    checker = WorldChecker(cat, report)
    if data is not None and not isinstance(data, dict):
        report.error(F, "", "shape", "expected a mapping at the top")
    elif isinstance(data, dict):
        checker.check(data)
    report.print()
    if not report.errors:
        found = checker.mechanisms()
        print(f"\nFault mechanisms this world supports ({len(found)}; driver = the simulation computes it):")
        for m in found:
            driver = "driver" if m.get("has_driver") else "no driver"
            print(f"  {m['id']}: {m['title']} [{', '.join(m['kinds'])}; {driver}]")
    return 1 if report.errors else 0


if __name__ == "__main__":
    sys.exit(main())
