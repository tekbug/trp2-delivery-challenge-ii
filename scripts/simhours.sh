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
# The project's world must be in the software domain (id software/<slug>). The bundled world
# check.py predates domain ids and refuses a "/" in a world id, so the world is checked on a copy
# with the domain stripped; the engine's Check is the verdict on the id itself.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PY="$ROOT/.venv/bin/python"
[ -x "$PY" ] || { python3 -m venv "$ROOT/.venv" && "$ROOT/.venv/bin/pip" install -q pyyaml; }
SRC="$ROOT/interim/world"
OUT="$ROOT/dist/simhours"
STAGE="$OUT/stage"
mode="${1:-pack}"

rm -rf "$STAGE"; mkdir -p "$STAGE"
grep -q '^id: software/' "$SRC/world.yaml" || { echo "world id must be software/<slug>"; exit 1; }

echo "== world (checked with the domain stripped from its id)"
sed 's#^id: software/#id: #' "$SRC/world.yaml" > "$STAGE/world-slug-only.yaml"
"$PY" -I "$ROOT/simhours-world-author/scripts/check.py" "$STAGE/world-slug-only.yaml" | sed -n '1,/^Fault mechanisms/p' | sed '$d'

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
