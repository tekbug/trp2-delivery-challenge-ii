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
# The world's id field is a plain slug (the engine's schema refuses "software/..." there): the
# project puts the world in its software domain and adds the handle, so it is stored as
# software/<handle>-<slug>. Engine check, 2026-12-09: "id: schema.string_pattern_mismatch".
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PY="$ROOT/.venv/bin/python"
[ -x "$PY" ] || { python3 -m venv "$ROOT/.venv" && "$ROOT/.venv/bin/pip" install -q pyyaml; }
SRC="$ROOT/interim/world"
OUT="$ROOT/dist/simhours"
STAGE="$OUT/stage"
mode="${1:-pack}"

rm -rf "$STAGE"; mkdir -p "$STAGE"
grep -Eq '^id: [a-z0-9][a-z0-9._-]{0,99}$' "$SRC/world.yaml" || { echo "world id must be a plain slug (no domain)"; exit 1; }

echo "== world"
"$PY" -I "$ROOT/simhours-world-author/scripts/check.py" "$SRC/world.yaml" | sed -n '1,/^Fault mechanisms/p' | sed '$d'

world_id="$(sed -n 's/^id: //p' "$SRC/world.yaml")"
world_version="$(sed -n 's/^version: //p' "$SRC/world.yaml" | head -1)"
for dir in "$SRC"/scenarios/*/; do
	id="$(basename "$dir")"
	echo "== $id"
	grep -q "^id: $id\$" "$dir/scenario.yaml" || { echo "folder name must equal the scenario id"; exit 1; }
	grep -q "^world: {id: $world_id, version: $world_version}" "$dir/scenario.yaml" \
		|| { echo "scenario must pin world $world_id $world_version"; exit 1; }
	mkdir -p "$STAGE/$id"
	cp "$dir"/{scenario,sealed,rubric}.yaml "$SRC/world.yaml" "$STAGE/$id/"
	"$PY" -I "$ROOT/simhours-scenario-author/scripts/check.py" "$STAGE/$id"
done

[ "$mode" = pack ] || exit 0
zip="$OUT/copperline-bundle.zip"
rm -f "$zip"
(cd "$SRC" && zip -q -X "$zip" world.yaml scenarios/*/scenario.yaml scenarios/*/sealed.yaml scenarios/*/rubric.yaml)
echo "== bundle: $zip ($(wc -c < "$zip" | tr -d ' ') bytes; the limit is 2 MiB)"
unzip -l "$zip" | sed -n '4,$p'
