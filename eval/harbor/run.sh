#!/usr/bin/env bash
# Run one configuration on Harbor 0.28.0. Raw job output goes to eval/jobs/<job-name>/ (gitignored);
# curated results are copied to runs/ by the results scripts.
#
#   eval/harbor/run.sh <config> <task-dir | dataset> [job-name] [extra harbor args...]
#
# configs (all run Pi 1.8.0; all but smoke-stock load the copperline router):
#   smoke-stock    Harbor's own Pi agent on local Flint (llama-server), no router. Checks Harbor alone.
#   smoke-routed   router/auto over the local pool (qwen3-0.6b tier 0, Flint tier 1). No cost, no quota.
#   A              pinned to anthropic/claude-opus-5-5, router observing
#   B              pinned to openrouter/recursive/flint-v1.1:free, router observing
#   best           router/auto with router/policy.yaml
#   B-local        pinned to local Flint (llama-server), router observing, eval/tuning-local pool
#   best-local     router/auto over eval/tuning-local (qwen3-0.6b, local Flint, Sonnet 5.5)
#                  B-local and best-local stood in for B and best until the OpenRouter credit came;
#                  tuning only, never held-out (EXPERIMENTS.md, E1). They keep the pool they ran with.
#   oracle         Harbor's oracle agent: applies the task's reference fix, no model. Shows whether a task
#                  can pass in this environment at all (EXPERIMENTS.md, E5).
#
# A, B, best and their local stand-ins run with upstream blocked while the agent works: the container
# reaches only the model APIs, so no model can download the fix it is asked to write
# (eval/harbor/upstream_block.py; EXPERIMENTS.md, E6). They take one task directory, not a dataset.
#
# Local configs need scripts/llama-flint.sh running (and Docker Model Runner for qwen3-0.6b).
# Keys come from .env by name, only those listed below; values never appear on a command line.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
export PATH="$HOME/.local/bin:$PATH"
CONFIG="${1:?config: smoke-stock | smoke-routed | A | B | best | B-local | best-local}"
TASKS="${2:?task directory or dataset}"
JOB="${3:-$CONFIG-$(date -u +%Y%m%dT%H%M%SZ)}"
shift $(( $# < 3 ? $# : 3 ))

if [ -f .env ]; then
	while IFS="=" read -r k v || [ -n "$k" ]; do
		v="${v%$'\r'}"
		[ "$k" = OPEN_ROUTER_API_KEY ] && k=OPENROUTER_API_KEY
		case "$k" in ANTHROPIC_API_KEY|OPENROUTER_API_KEY|OPENCODE_API_KEY|GEMINI_API_KEY)
			[ -n "$v" ] && export "$k=$v" ;;
		esac
	done < .env
fi

case "$CONFIG" in A|B|best|B-local|best-local)
	TASKS="$(python3 eval/harbor/upstream_block.py "$TASKS")"
	export COPPERLINE_BLOCK=1 ;;
esac

if [ -d "$TASKS" ]; then src=(-p "$TASKS"); else src=(-d "$TASKS"); fi
# Each SWE-rebench task asks for 8 GB; Docker's VM here has 8 GB in all, so give each trial 4 GB.
common=(--override-memory-mb 4096 -n 1 -o eval/jobs --job-name "$JOB" -y)
# Setup also fetches a uv project's test dependencies before the block starts (copier: about 2 minutes on top
# of 3), which can pass Harbor's 360 s limit. Setup time is not part of the agent's time.
[ -n "${COPPERLINE_BLOCK:-}" ] && common+=(--agent-setup-timeout-multiplier 3)
# Install Node and Pi from a saved copy when there is one (eval/README.md), instead of downloading them each time.
archive="$ROOT/eval/datasets/cache/pi-1.8.0-linux-x64.tar.gz"
[ -f "$archive" ] && export COPPERLINE_PI_ARCHIVE="$archive"
# A and Best run at the same thinking level, so Best's strongest-model calls match A's.
ours=(-a copperline_pi:CopperlinePi --ak version=1.8.0 --ak thinking=medium)
export PYTHONPATH="$ROOT/eval/harbor${PYTHONPATH:+:$PYTHONPATH}"

case "$CONFIG" in
smoke-stock)
	export LOCAL_LLM_KEY=local-no-key
	exec harbor run "${src[@]}" -a pi -m openai/flint-v1.1 \
		--base-url http://host.docker.internal:12435/v1 --api-key-name LOCAL_LLM_KEY --api-format openai_chat_completions \
		--ak version=1.8.0 --ak context_window=32768 --ak max_output_tokens=8192 "${common[@]}" "$@" ;;
smoke-routed)
	export COPPERLINE_POLICY=eval/smoke/policy.local.yaml COPPERLINE_PRICES=eval/smoke/prices.local.json \
		COPPERLINE_MODELS=eval/smoke/models.local.json
	exec harbor run "${src[@]}" "${ours[@]}" -m router/auto "${common[@]}" "$@" ;;
A)
	exec harbor run "${src[@]}" "${ours[@]}" -m anthropic/claude-opus-5-5 "${common[@]}" "$@" ;;
B)
	exec harbor run "${src[@]}" "${ours[@]}" -m openrouter/recursive/flint-v1.1:free "${common[@]}" "$@" ;;
best)
	exec harbor run "${src[@]}" "${ours[@]}" -m router/auto "${common[@]}" "$@" ;;
B-local|best-local)
	export COPPERLINE_POLICY=eval/tuning-local/policy.yaml COPPERLINE_PRICES=eval/tuning-local/prices.json \
		COPPERLINE_MODELS=eval/tuning-local/models.json
	if [ "$CONFIG" = B-local ]; then model=llama/flint-v1.1; else model=router/auto; fi
	exec harbor run "${src[@]}" "${ours[@]}" -m "$model" "${common[@]}" "$@" ;;
oracle)
	exec harbor run "${src[@]}" -a oracle "${common[@]}" "$@" ;;
*)
	echo "unknown config $CONFIG" >&2; exit 2 ;;
esac
