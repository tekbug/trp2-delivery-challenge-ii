"""Check the id-like fields of a Sim Hours bundle against the engine's slug pattern.

  simhours_slugs.py FILE...      exit 1 if any id-like value is not a slug

The engine requires ^[a-z0-9][a-z0-9._-]{0,99}$ for ids, references and keywords. The skills'
check.py does not test every such field: on 2026-12-09 the engine refused the disclosure keyword
"/model" (personas[0].disclosure[1].when_asked_about[3]: schema.string_pattern_mismatch), which
check.py had passed. This lint covers those fields. A world id (and a scenario's world.id) may
carry a domain prefix, <domain>/<slug>.
"""

import re
import sys

import yaml

SLUG = re.compile(r"^[a-z0-9][a-z0-9._-]{0,99}$")
DOMAIN_SLUG = re.compile(r"^[a-z0-9][a-z0-9-]{0,62}/[a-z0-9][a-z0-9._-]{0,99}$")
KEYS = {
    "id", "about", "when_asked_about", "knowledge_scope", "keywords", "fact_id", "component_id",
    "evidence_id", "action_id", "persona_id", "finding_id", "doc_id", "role", "person", "target",
    "target_kinds", "mechanism", "after_beat", "reporter",
}
DOMAIN_PATHS = {".id", ".world.id"}  # a world id, and the world a scenario pins


def slug_key(key):
    return key in KEYS or (isinstance(key, str) and key.endswith("_ids"))


def walk(node, path, key, out):
    if isinstance(node, dict):
        for k, v in node.items():
            walk(v, f"{path}.{k}", k, out)
    elif isinstance(node, list):
        for i, v in enumerate(node):
            walk(v, f"{path}[{i}]", key, out)
    elif slug_key(key):
        if not isinstance(node, str):
            out.append((path, node, f"expected string slug, got {type(node).__name__} (quote numeric tokens)"))
        elif not SLUG.match(node):
            if not (path in DOMAIN_PATHS and DOMAIN_SLUG.match(node)):
                out.append((path, node, f"is not a slug ({SLUG.pattern})"))


def main(paths):
    bad = 0
    for p in paths:
        with open(p, encoding="utf-8") as f:
            found = []
            walk(yaml.safe_load(f), "", None, found)
        for path, value, reason in found:
            print(f"  error  {p}: {path.lstrip('.')}: {value!r} {reason}")
        bad += len(found)
    print(f"slug lint: {bad} problem(s) in {len(paths)} file(s)")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]) if len(sys.argv) > 1 else print(__doc__) or 2)
