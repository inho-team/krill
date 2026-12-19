#!/bin/sh
# 자동 시험을 나눠 동시에 돌린다. 메모리는 다른 시험에 흔들리지 않게 마지막에 따로 잰다.
# 사용: ELECTRON=<Electron 실행 파일> sh run.sh [q1|q2]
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
