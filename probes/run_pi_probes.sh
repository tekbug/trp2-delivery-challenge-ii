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
PROBES="${PROBES:-p5 p6}"                                  # e.g. PROBES=p5 to run one probe
want() { case " $PROBES " in *" $1 "*) return 0;; *) return 1;; esac; }

run() { # run <probe-dir> <env...> -- <pi args...>
	local dir="$OBS/$1"; shift
	rm -rf "$dir"; mkdir -p "$dir"
	local envs=(); while [ "$1" != "--" ]; do envs+=("$1"); shift; done; shift
	env ${envs[@]+"${envs[@]}"} TRACE_DIR="$dir" PI_PROBE_EXT=probes/probe-ext.ts \
		"$ROOT/scripts/pi-dev.sh" --no-session --provider local --model "$MODEL_A" --tools bash,read "$@" \
		> "$dir/stdout.txt" 2> "$dir/stderr.txt" || echo "pi exited $? (see $dir/stderr.txt)"
	echo "== $dir"; ls "$dir"
}

# OBS-5: setModel() called from a tool_result handler, in the middle of a run.
# Question: is the call right after the tool result served by B (next LLM call) or still by A?
# The tiny model does not always call a tool, so retry until a tool result is recorded.
want p5 && for attempt in 1 2 3 4; do
	run p5_setmodel_midrun PROBE_SETMODEL_AFTER_TOOL="$TARGET_B" -- \
		-p "Use the bash tool to run exactly: seq 1 50. Then reply with one word: done."
	grep -q '"tool_result"' "$OBS/p5_setmodel_midrun/probe-events.jsonl" && break
	echo "attempt $attempt: no tool call, retrying"
done

# OBS-6: Pi's own threshold compaction, then more work. What does the call after it cost?
# Compaction starts when context > contextWindow (32768) - reserveTokens; reserveTokens=30000 makes
# that ~2.8k tokens, and keepRecentTokens=300 lets a small probe session compact at all.
# (Triggering ctx.compact() from turn_end instead races print mode's next prompt and is cancelled.)
want p6 || exit 0
echo '{"compaction":{"reserveTokens":30000,"keepRecentTokens":300}}' > "$ROOT/.pi-home/settings.json"
run p6_compaction -- \
	-p "Use the bash tool to run exactly: seq 1 300. Then reply with one word: first." \
	"Use the bash tool to run exactly: echo after-compaction. Then reply with one word: second." \
	"Use the bash tool to run exactly: echo third. Then reply with one word: third."
rm -f "$ROOT/.pi-home/settings.json"
