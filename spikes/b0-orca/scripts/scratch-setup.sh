#!/usr/bin/env bash
# B0 시험 작업 공간. 사용법: scripts/scratch-setup.sh create|destroy
# 원격(맥미니)은 B0_ORCA_ENV='Mac Mini1'을 주고, 폴더 준비(git init)는 그 기기 터미널에서 따로 한다.
set -euo pipefail
action=${1:?create|destroy}
dir=${B0_SCRATCH_DIR:-$HOME/krill-b0-scratch}
env_args=()
[ -n "${B0_ORCA_ENV:-}" ] && env_args=(--environment "$B0_ORCA_ENV")

case "$action" in
  create)
    if [ -z "${B0_ORCA_ENV:-}" ] && [ ! -d "$dir/.git" ]; then
      mkdir -p "$dir"
      git -C "$dir" init -q -b main
      printf 'krill B0 시험 저장소. 시험이 끝나면 지운다.\n' > "$dir/README.md"
      git -C "$dir" add README.md
      git -C "$dir" -c user.name=krill-b0 -c user.email=krill-b0@invalid commit -q -m init
    fi
    orca repo add --path "$dir" --json "${env_args[@]}" >/dev/null
    orca worktree create --repo "path:$dir" --name krill-b0 --setup skip --json "${env_args[@]}" \
      | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["result"]["worktree"]["id"])'
    ;;
  destroy)
    # 시험 워크트리만 정확히 고른다: id가 /krill-b0-scratch/krill-b0로 끝나고 본 워크트리가 아닌 것.
    orca worktree list --json "${env_args[@]}" | python3 -c '
import json,sys
for w in json.load(sys.stdin)["result"].get("worktrees", []):
    if w["id"].endswith("/krill-b0-scratch/krill-b0") and not w.get("isMainWorktree"):
        print(w["id"])' | while read -r id; do
      echo "삭제: $id" >&2
      orca worktree rm --worktree "id:$id" --force --delete-branch --json "${env_args[@]}" >/dev/null
    done
    orca repo hide --repo "path:$dir" --json "${env_args[@]}" >/dev/null || true
    if [ -z "${B0_ORCA_ENV:-}" ]; then rm -rf "$dir"; fi
    ;;
  *) echo "create|destroy" >&2; exit 2 ;;
esac
