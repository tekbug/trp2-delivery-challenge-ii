#!/usr/bin/env bash
# Pi-level probes on the local probe model. Records go to interim/observations/<probe>/:
#   *.jsonl from the router (one record per LLM call: served-by model, usage, latency)
#   probe-events.jsonl from probes/probe-ext.ts (setModel calls, compactions, turn ends)
#   stdout.txt, Pi's printed answer
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OBS="$ROOT/interim/observations"
MODEL_A="qwen3-0.6b"                                       # local/..., matched by models.json name
TARGET_B="localb/hf.co/unsloth/qwen3-0.6b-gguf:q4_k_m"     # same weights, second provider name

run() { # run <probe-dir> <env...> -- <pi args...>
	local dir="$OBS/$1"; shift
	rm -rf "$dir"; mkdir -p "$dir"
	local envs=(); while [ "$1" != "--" ]; do envs+=("$1"); shift; done; shift
	env "${envs[@]}" TRACE_DIR="$dir" PI_PROBE_EXT=probes/probe-ext.ts \
		"$ROOT/scripts/pi-dev.sh" --no-session --provider local --model "$MODEL_A" --tools bash,read "$@" \
		> "$dir/stdout.txt" 2> "$dir/stderr.txt" || echo "pi exited $? (see $dir/stderr.txt)"
	echo "== $dir"; ls "$dir"
}

# OBS-5: setModel() called from a tool_result handler, in the middle of a run.
# Question: is the call right after the tool result served by B (next LLM call) or still by A?
run p5_setmodel_midrun PROBE_SETMODEL_AFTER_TOOL="$TARGET_B" -- \
	-p "Use the bash tool to run exactly: echo probe-five. After the tool returns, reply with one word: done."

# OBS-6: compaction at the end of turn 1, then more work. What does the call after it cost?
run p6_compaction PROBE_COMPACT_AT_TURN=1 -- \
	-p "Use the bash tool to run exactly: seq 1 300. Then reply with one word: first." \
	"Use the bash tool to run exactly: echo after-compaction. Then reply with one word: second."
