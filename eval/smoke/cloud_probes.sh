#!/usr/bin/env bash
# Cloud probes for the final's pool, through Pi itself (so the cache markers are the ones Pi sends
# and the usage is what the router sees). One short session per model: a tool call, its follow-up,
# then a second prompt, so calls 2 and 3 can read the prefix call 1 wrote.
#
# Cost: about 3 requests per model. The OpenRouter free models spend free-quota requests, not credit;
# Haiku 5.5 spends well under $0.01. Records go to eval/smoke/observations/<probe>/.
#
#   eval/smoke/cloud_probes.sh                 all probes
#   PROBES="haiku" eval/smoke/cloud_probes.sh   one probe
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OBS="$ROOT/eval/smoke/observations"
PROBES="${PROBES:-flint_free muse_ember_free haiku}"
mkdir -p "$OBS"
want() { case " $PROBES " in *" $1 "*) return 0;; *) return 1;; esac; }

# OpenRouter key status: limits and usage only (no key, label or account ids). The key goes in on stdin.
or_key_status() {
	local key
	key="$(grep -E '^OPEN_?ROUTER_API_KEY=' "$ROOT/.env" | head -1 | cut -d= -f2- | tr -d '\r')"
	[ -n "$key" ] || { echo "no OpenRouter key in .env"; return; }
	printf 'Authorization: Bearer %s\n' "$key" | curl -s -H @- https://openrouter.ai/api/v1/key |
		python3 -c 'import json,sys; d=json.load(sys.stdin).get("data",{}); keep=("limit","limit_remaining","usage","usage_daily","is_free_tier","free_model_daily_requests"); print(json.dumps({k: d.get(k) for k in keep}))'
}

probe() { # probe <dir> <provider> <model>
	local dir="$OBS/$1"
	rm -rf "$dir"; mkdir -p "$dir"
	local t0=$SECONDS
	TRACE_DIR="$dir" "$ROOT/scripts/pi-dev.sh" --no-session --provider "$2" --model "$3" --tools bash -p \
		"Use the bash tool to run exactly: echo probe-one. Then reply with one word: done." \
		"Reply with one word: again." \
		> "$dir/stdout.txt" 2> "$dir/stderr.txt" || echo "pi exited $? (see $dir/stderr.txt)"
	echo "== $1 ($2/$3): $((SECONDS - t0)) s wall"
	python3 - "$dir" <<'EOF'
import json, pathlib, sys
d = pathlib.Path(sys.argv[1])
for f in sorted(d.glob("*.jsonl")):
    for line in f.open():
        r = json.loads(line)
        a = r.get("actual")
        if not a:
            continue
        prompt = a["input"] + a["cacheRead"] + a["cacheWrite"]
        print(f"  call {r['call']}: {a['model']} stop={a['stop']} prompt={prompt} "
              f"(uncached {a['input']}, cacheRead {a['cacheRead']}, cacheWrite {a['cacheWrite']}) "
              f"out={a['output']} usd={a['usd']:.6f} latency={a['latency_s']:.2f}s ttft={a['ttft_s']}")
EOF
}

echo "OpenRouter key before: $(or_key_status)" | tee "$OBS/openrouter_key_before.json.txt"
want flint_free && probe flint_free openrouter "recursive/flint-v1.1:free"
want muse_ember_free && probe muse_ember_free openrouter "meta/muse-ember-1.1:free"
want haiku && probe haiku anthropic "claude-haiku-5-5"
echo "OpenRouter key after: $(or_key_status)" | tee "$OBS/openrouter_key_after.json.txt"
