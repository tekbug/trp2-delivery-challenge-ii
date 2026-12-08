#!/usr/bin/env bash
# Check and pack the interim world and its incidents for Sim Hours (Author → Import & check).
#   scripts/simhours.sh            check the world, sync it into every incident, check and pack each
#   scripts/simhours.sh check      the same without packing
# interim/world/world.yaml is the one copy to edit; each incident folder gets a synced copy, because
# an upload zip must carry the world it runs on. Zips go to dist/simhours/ (gitignored: they hold
# the sealed halves).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PY="$ROOT/.venv/bin/python"
[ -x "$PY" ] || { python3 -m venv "$ROOT/.venv" && "$ROOT/.venv/bin/pip" install -q pyyaml; }
WORLD="$ROOT/interim/world/world.yaml"
OUT="$ROOT/dist/simhours"
mode="${1:-pack}"

echo "== world"
"$PY" -I "$ROOT/simhours-world-author/scripts/check.py" "$WORLD" | sed -n '1,/^Fault mechanisms/p' | sed '$d'

mkdir -p "$OUT"
for dir in "$ROOT"/interim/world/scenarios/*/; do
	[ -f "$dir/scenario.yaml" ] || continue
	cp "$WORLD" "$dir/world.yaml"
	echo "== $(basename "$dir")"
	"$PY" -I "$ROOT/simhours-scenario-author/scripts/check.py" "$dir"
	if [ "$mode" = pack ]; then
		"$PY" -I "$ROOT/simhours-scenario-author/scripts/pack.py" "$dir" --out "$OUT/$(basename "$dir").zip" --force
	fi
done
