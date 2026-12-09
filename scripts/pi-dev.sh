#!/usr/bin/env bash
# Run Pi (pinned 1.8.0) in the dev container with the copperline-router extension loaded.
# Pi has no permission prompts, so it only ever runs in here. Of .env, only the provider variables
# listed below reach it (.env also holds the Sim Hours token, which Pi must never see), and of the
# repo only probes/ is mounted.
#
#   scripts/pi-dev.sh                         interactive Pi in sandbox/
#   scripts/pi-dev.sh -p "list the files"     one-shot (print mode)
#   PI_NO_ROUTER=1 scripts/pi-dev.sh ...      Pi without our extension (configurations A and B)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
IMAGE="copperline/pi-dev:1.8.0"

docker image inspect "$IMAGE" >/dev/null 2>&1 || docker build -t "$IMAGE" "$ROOT/docker/pi-dev"
mkdir -p "$ROOT/.pi-home" "$ROOT/sandbox" "${TRACE_DIR:=$ROOT/.traces}"
cp "$ROOT/docker/pi-dev/agent/models.json" "$ROOT/.pi-home/models.json"

args=()
# Pass allowed keys by name (-e KEY): docker reads the value from this environment, so no value
# appears on the command line, and nothing else from .env is exported.
if [ -f "$ROOT/.env" ]; then
	# `|| [ -n "$k" ]` keeps a last line that has no newline; the CR strip handles a Windows-edited file.
	while IFS="=" read -r k v || [ -n "$k" ]; do
		v="${v%$'\r'}"
		[ "$k" = OPEN_ROUTER_API_KEY ] && k=OPENROUTER_API_KEY # .env spelling -> the name Pi reads
		case "$k" in ANTHROPIC_API_KEY|OPENROUTER_API_KEY|OPENCODE_API_KEY|GEMINI_API_KEY|LOCAL_BASE_URL)
			[ -n "$v" ] && export "$k=$v" && args+=(-e "$k") ;;
		esac
	done < "$ROOT/.env"
fi
[ -t 0 ] && [ -t 1 ] && args+=(-it)
for v in ROUTER_ENGINE ROUTER_HORIZON_CALLS ROUTER_POLICY ROUTER_PRICES PROBE_SETMODEL_AFTER_TOOL PROBE_COMPACT_AT_TURN; do
	[ -n "${!v:-}" ] && args+=(-e "$v=${!v}")
done
ext=()
[ -z "${PI_NO_ROUTER:-}" ] && ext+=(--extension /router/src/index.ts)
[ -n "${PI_PROBE_EXT:-}" ] && ext+=(--extension "/repo/$PI_PROBE_EXT")

exec docker run --rm ${args[@]+"${args[@]}"} \
	-e ROUTER_TRACE_DIR=/traces \
	-v "$ROOT/router:/router:ro" \
	-v "$ROOT/probes:/repo/probes:ro" \
	-v "$ROOT/.pi-home:/pi-agent" \
	-v "$ROOT/sandbox:/workspace" \
	-v "$TRACE_DIR:/traces" \
	"$IMAGE" ${ext[@]+"${ext[@]}"} "$@"
