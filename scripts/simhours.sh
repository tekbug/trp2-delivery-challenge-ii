#!/usr/bin/env bash
# Check the interim world and its incidents offline, then pack the project bundle for Sim Hours.
#   scripts/simhours.sh          check everything, then write dist/simhours/copperline-bundle.zip
#   scripts/simhours.sh check    check only
#
# The bundle has the layout a project's "Upload package (zip)" takes (authoring guide §10.1):
#   world.yaml
#   scenarios/<id>/scenario.yaml, sealed.yaml, rubric.yaml
# It holds the sealed halves, so it goes to dist/ (gitignored) and is uploaded only on Sim Hours.
#
# The world is a world v2 in the software domain (engine check, 2026-12-09: a software project's
# world needs "domain": "software", an id software/<slug>, and at least one software component;
# units may sit beside it). The bundled checkers only read world v1, so this script:
#   - checks the world v2's shape offline (scripts/simhours_world.py check),
#   - lints every id-like field against the engine's slug pattern (scripts/simhours_slugs.py),
#     which the skills' check.py does not fully cover,
#   - validates every params block against the catalog's JSON Schemas with a full validator
#     (scripts/simhours_params.py): check.py skips map-typed params such as `where`, and
#   - runs the scenario checker against a v1 view of the world's units, staged under dist/ and
#     never packed (incident scenarios only name units).
# The engine is the authority on the world v2 itself: run world_validate / scenario_check over the
# swan MCP, or upload the zip on the Project card and click Check. Never save over MCP.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PY="$ROOT/.venv/bin/python"
[ -x "$PY" ] || { python3 -m venv "$ROOT/.venv" && "$ROOT/.venv/bin/pip" install -q pyyaml; }
"$PY" -c "import jsonschema" 2>/dev/null || "$ROOT/.venv/bin/pip" install -q jsonschema
SRC="$ROOT/interim/world"
OUT="$ROOT/dist/simhours"
STAGE="$OUT/stage"
mode="${1:-pack}"

rm -rf "$STAGE"; mkdir -p "$STAGE"
echo "== world (v2, offline shape check; the engine checks the rest)"
"$PY" -I "$ROOT/scripts/simhours_world.py" check "$SRC/world.yaml"
"$PY" -I "$ROOT/scripts/simhours_slugs.py" "$SRC/world.yaml"
"$PY" -I "$ROOT/scripts/simhours_world.py" v1-view "$SRC/world.yaml" "$STAGE/world.v1.yaml"

world_id="$(sed -n 's/^id: //p' "$SRC/world.yaml")"
world_version="$(sed -n 's/^version: //p' "$SRC/world.yaml" | head -1)"
for dir in "$SRC"/scenarios/*/; do
	id="$(basename "$dir")"
	echo "== $id"
	grep -q "^id: $id\$" "$dir/scenario.yaml" || { echo "folder name must equal the scenario id"; exit 1; }
	grep -q "^world: {id: $world_id, version: $world_version}" "$dir/scenario.yaml" \
		|| { echo "scenario must pin world $world_id $world_version"; exit 1; }
	mkdir -p "$STAGE/$id"
	cp "$dir"/{scenario,sealed,rubric}.yaml "$STAGE/$id/"
	cp "$STAGE/world.v1.yaml" "$STAGE/$id/world.yaml"
	"$PY" -I "$ROOT/interim/simhours-scenario-author/scripts/check.py" "$STAGE/$id"
	"$PY" -I "$ROOT/scripts/simhours_slugs.py" "$dir"/{scenario,sealed,rubric}.yaml
done

echo "== params (every effect, generator, fault, check and unit against the catalog)"
"$PY" -I "$ROOT/scripts/simhours_params.py" "$ROOT/interim/simhours-scenario-author/reference/catalog.json" \
	"$SRC/world.yaml" "$SRC"/scenarios/*/

[ "$mode" = pack ] || exit 0
zip="$OUT/copperline-bundle.zip"
rm -f "$zip"
(cd "$SRC" && zip -q -X "$zip" world.yaml scenarios/*/scenario.yaml scenarios/*/sealed.yaml scenarios/*/rubric.yaml)
echo "== bundle: $zip ($(wc -c < "$zip" | tr -d ' ') bytes; the limit is 2 MiB)"
unzip -l "$zip" | sed -n '4,$p'
