#!/bin/bash
# 사용법: scripts/check-analysis-links.sh <md파일>...
# herdr/herdr-app/herdr-core/orca GitHub blob 링크를 검사한다. 통과 시 "OK <링크 수>", 실패 시 "BAD <파일>: <링크> <사유>"와 종료 코드 1.
# 사유: UNPINNED_HASH, NO_FILE, LINE_OUT_OF_RANGE, NO_LINE_ANCHOR
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
README="$ROOT/docs/analysis/README.md"
EXT="${ANALYSIS_EXTERNAL_DIR:-$HOME/orca/external}"

[ $# -ge 1 ] || { echo "usage: $0 <md파일>..." >&2; exit 2; }
[ -f "$README" ] || { echo "README 없음: $README" >&2; exit 2; }

pin_hash() { # $1 = owner/repo
  grep -E "^\| *$1 *\|" "$README" | head -n1 | awk -F'|' '{gsub(/[ \t]/,"",$4); print $4}'
}

HERDR_PIN="$(pin_hash herdrdev/herdr)"
HERDR_APP_PIN="$(pin_hash herdrdev/herdr-app)"
HERDR_CORE_PIN="$(pin_hash herdrdev/herdr-core)"
ORCA_PIN="$(pin_hash stablyai/orca)"

total=0
bad=0
for f in "$@"; do
  [ -f "$f" ] || { echo "BAD $f: - NO_FILE_ARG"; bad=1; continue; }
  links="$(grep -oE 'https://github\.com/(herdrdev/herdr(-app|-core)?|stablyai/orca)/blob/[^][:space:])>"'"'"'`]*' "$f" | sort -u)"
  [ -n "$links" ] || continue
  while IFS= read -r link; do
    total=$((total + 1))
    rest="${link#https://github.com/}"
    owner_repo="$(echo "$rest" | cut -d/ -f1,2)"
    after="${rest#"$owner_repo"/blob/}"
    hash="${after%%/*}"
    pathpart="${after#*/}"
    case "$owner_repo" in
      herdrdev/herdr) pin="$HERDR_PIN"; dir="$EXT/herdr" ;;
      herdrdev/herdr-app) pin="$HERDR_APP_PIN"; dir="$EXT/herdr-app" ;;
      herdrdev/herdr-core) pin="$HERDR_CORE_PIN"; dir="$EXT/herdr-core" ;;
      *) pin="$ORCA_PIN"; dir="$EXT/orca" ;;
    esac
    if [ "$hash" != "$pin" ] || [ -z "$pin" ]; then
      echo "BAD $f: $link UNPINNED_HASH"; bad=1; continue
    fi
    case "$pathpart" in
      *'#'*) filepath="${pathpart%%#*}"; anchor="${pathpart#*#}" ;;
      *) echo "BAD $f: $link NO_LINE_ANCHOR"; bad=1; continue ;;
    esac
    if ! echo "$anchor" | grep -qE '^L[0-9]+(-L[0-9]+)?$'; then
      echo "BAD $f: $link NO_LINE_ANCHOR"; bad=1; continue
    fi
    if ! git -C "$dir" cat-file -e "$hash:$filepath" 2>/dev/null; then
      echo "BAD $f: $link NO_FILE"; bad=1; continue
    fi
    start="$(echo "$anchor" | sed -E 's/^L([0-9]+).*/\1/')"
    end="$(echo "$anchor" | sed -E 's/^L[0-9]+(-L([0-9]+))?$/\2/')"
    [ -n "$end" ] || end="$start"
    lines="$(git -C "$dir" show "$hash:$filepath" | awk 'END{print NR}')"
    if [ "$start" -lt 1 ] || [ "$end" -lt "$start" ] || [ "$end" -gt "$lines" ]; then
      echo "BAD $f: $link LINE_OUT_OF_RANGE"; bad=1; continue
    fi
  done <<< "$links"
done

if [ "$bad" -ne 0 ]; then exit 1; fi
echo "OK $total"
