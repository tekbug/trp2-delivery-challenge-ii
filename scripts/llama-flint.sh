#!/usr/bin/env bash
# Serve local Flint 1.1 (2-bit GGUF) with the host's llama.cpp, for smoke tests at no cost.
#
# Why not Docker Model Runner: its bundled llama.cpp (build ac4cdde, Docker Desktop 28.3.3) fails
# with "unknown model architecture: 'flint'". Homebrew's llama.cpp 1.1.1 loads it. The GGUF is the
# one Docker Model Runner already pulled, so nothing is downloaded twice.
#
# Listens on 127.0.0.1:12435 only (not the LAN). Containers reach it as host.docker.internal:12435.
#
#   scripts/llama-flint.sh          start in the background, wait until healthy
#   scripts/llama-flint.sh stop     stop it
set -euo pipefail
PORT="${PORT:-12435}"
CTX="${CTX:-32768}"
LOG="${LOG:-${TMPDIR:-/tmp}/llama-flint.log}"
MODEL_REF="hf.co/unsloth/flint-v1.1-gguf:ud-iq2_xxs"

if [ "${1:-}" = "stop" ]; then
	pkill -f "llama-server .*--port $PORT" && echo "stopped" || echo "not running"
	exit 0
fi
command -v llama-server >/dev/null || { echo "llama-server missing: brew install llama.cpp" >&2; exit 1; }
if curl -s --max-time 2 "http://127.0.0.1:$PORT/health" | grep -q ok; then echo "already running on :$PORT"; exit 0; fi

# The GGUF blob Docker Model Runner stored for this model.
GGUF="$(docker model inspect "$MODEL_REF" --format '{{.ID}}' 2>/dev/null | sed 's/^sha256://' || true)"
BLOB_DIR="$HOME/.docker/models/blobs/sha256"
if [ -z "$GGUF" ] || [ ! -f "$BLOB_DIR/$GGUF" ]; then
	# The model ID is the manifest digest, not the GGUF's; take the largest blob, which is the weights.
	GGUF="$(ls -S "$BLOB_DIR" | head -1)"
fi
echo "serving $BLOB_DIR/$GGUF on 127.0.0.1:$PORT (ctx $CTX), log: $LOG"
nohup llama-server -m "$BLOB_DIR/$GGUF" --host 127.0.0.1 --port "$PORT" -c "$CTX" --jinja -fa on --alias flint-v1.1 >"$LOG" 2>&1 &
for _ in $(seq 1 90); do
	if curl -s --max-time 2 "http://127.0.0.1:$PORT/health" | grep -q ok; then echo "healthy"; exit 0; fi
	sleep 2
done
echo "not healthy after 180 s; see $LOG" >&2
exit 1
