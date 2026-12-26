#!/bin/sh
# Splits the automatic tests and runs them at the same time. Memory is measured separately at the end so other tests do not disturb it.
# Usage: ELECTRON=<Electron executable> sh run.sh [q1|q2]
cd "$(dirname "$0")" || exit 1
out=$(mktemp -d)
status=0
pids=""
start() { PART=$2 "$ELECTRON" "$PWD/$1.mjs" >"$out/$1-$2.log" 2>&1 & pids="$pids $!"; }
[ "$1" = q2 ] || for p in clear-window window lifetime; do start q1-background $p; done
[ "$1" = q1 ] || for p in reading big evaluate; do start q2-snapshot $p; done
for p in $pids; do wait "$p" || status=1; done
if [ "$1" != q2 ]; then start q1-background memory; wait $! || status=1; fi
grep -hE '^(PASS|FAIL|INFO|    at )' "$out"/*.log
rm -r "$out"
echo "exit $status"
exit $status
