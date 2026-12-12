#!/usr/bin/env bash
# Run the switch audit (eval/audit/switch_audit.ts) in the pi-dev container, which has Pi 1.8.0 and
# pi-ai. Of .env, only ANTHROPIC_API_KEY (replays) and OPENROUTER_API_KEY (the judge) reach the
# container, by name.
# eval/ and router/ are mounted read-only; results go to eval/audit/out/<name>/.
#
#   eval/audit/run.sh --session <pi-session.jsonl> --trace <records.jsonl> --out <name> --stage plan
#   ... --stage replay --sample 12 --max-usd 0.10
#   ... --stage judge --max-usd 0.30
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
IMAGE="copperline/pi-dev:1.8.0"
args=()
if [ -f "$ROOT/.env" ]; then
	while IFS="=" read -r k v || [ -n "$k" ]; do
		v="${v%$'\r'}"
		[ "$k" = OPEN_ROUTER_API_KEY ] && k=OPENROUTER_API_KEY
		case "$k" in ANTHROPIC_API_KEY|OPENROUTER_API_KEY)
			[ -n "$v" ] && export "$k=$v" && args+=(-e "$k") ;;
		esac
	done < "$ROOT/.env"
fi
mkdir -p "$ROOT/eval/audit/out"
mounts=(-v "$ROOT/eval:/repo/eval:ro" -v "$ROOT/router:/repo/router:ro" -v "$ROOT/eval/audit/out:/out")
[ -d "$ROOT/runs" ] && mounts+=(-v "$ROOT/runs:/repo/runs:ro")
exec docker run --rm ${args[@]+"${args[@]}"} "${mounts[@]}" -w /repo --entrypoint node "$IMAGE" \
	/repo/eval/audit/switch_audit.ts "$@"
