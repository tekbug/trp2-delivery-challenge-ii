#!/usr/bin/env bash
# Run one configuration through Harbor on a list of task ids, one task after another, and collect each run.
#
#   eval/harbor/run_list.sh <A|B|best> <file with task ids | id ...>
#   eval/harbor/run_list.sh best HELDOUT.md
#
# Ids are read from the file wherever they appear, so HELDOUT.md works as it is. Before each task, the spend so
# far is checked (scripts/spend.py) and the list stops if under $1.50 is left before our stop. Results go to
# runs/heldout/<id>/<config>/ for ids in HELDOUT.md and runs/tuning/<id>/<config>/ for any other; Best's
# decision records also go to traces/. A run that is already collected is skipped.
set -euo pipefail
cd "$(dirname "$0")/../.."
CONFIG="${1:?config: A | B | best}"
shift
case "$CONFIG" in A | B | best) ;; *)
	echo "config must be A, B or best" >&2
	exit 2
	;;
esac
DATASET="${COPPERLINE_DATASET:-eval/datasets/swe-rebench-leaderboard/swe-rebench-leaderboard}"

ids() {
	python3 -c 'import sys
sys.path.insert(0, "scripts")
from pathlib import Path
from runlib import heldout_ids
print("\n".join(heldout_ids(Path(sys.argv[1]))))' "$1"
}

if [ -f "${1:?a file with task ids, or ids}" ]; then
	LIST="$(ids "$1")"
else
	LIST="$(printf '%s\n' "$@")"
fi
HELD="$(ids HELDOUT.md)"

for id in $LIST; do
	split=tuning
	if printf '%s\n' "$HELD" | grep -qxF "$id"; then split=heldout; fi
	if [ -d "runs/$split/$id/$CONFIG" ]; then
		echo "$id: already in runs/$split, skipped"
		continue
	fi
	left="$(python3 scripts/spend.py | sed -nE 's/^anthropic:.*; \$([0-9.]+) left.*/\1/p')"
	if [ -z "$left" ] || [ "$(echo "$left < 1.5" | bc)" = 1 ]; then
		echo "stopped before $id: \$${left:-?} of Anthropic credit left" >&2
		exit 1
	fi
	job="$split-$CONFIG-$id-$(date -u +%Y%m%dT%H%M%SZ)"
	eval/harbor/run.sh "$CONFIG" "$DATASET/$id" "$job" --ak max_turns=100
	python3 eval/harbor/summarize_job.py "eval/jobs/$job"
	python3 scripts/collect_run.py "eval/jobs/$job" --config "$CONFIG" --split "$split"
done
