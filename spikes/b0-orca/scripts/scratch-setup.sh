#!/usr/bin/env bash
# B0 test workspace. Usage: scripts/scratch-setup.sh create|destroy
# For the remote Mac, pass B0_ORCA_ENV='remote-mac' and prepare the folder (git init) separately in that device's terminal.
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
      printf 'krill B0 test repository. Deleted when the test ends.\n' > "$dir/README.md"
      git -C "$dir" add README.md
      git -C "$dir" -c user.name=krill-b0 -c user.email=krill-b0@invalid commit -q -m init
    fi
    orca repo add --path "$dir" --json "${env_args[@]}" >/dev/null
    orca worktree create --repo "path:$dir" --name krill-b0 --setup skip --json "${env_args[@]}" \
      | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["result"]["worktree"]["id"])'
    ;;
  destroy)
    # Pick exactly the test worktree: the id ends with /krill-b0-scratch/krill-b0 and it is not the main worktree.
    orca worktree list --json "${env_args[@]}" | python3 -c '
import json,sys
for w in json.load(sys.stdin)["result"].get("worktrees", []):
    if w["id"].endswith("/krill-b0-scratch/krill-b0") and not w.get("isMainWorktree"):
        print(w["id"])' | while read -r id; do
      echo "Deleting: $id" >&2
      orca worktree rm --worktree "id:$id" --force --delete-branch --json "${env_args[@]}" >/dev/null
    done
    orca repo hide --repo "path:$dir" --json "${env_args[@]}" >/dev/null || true
    if [ -z "${B0_ORCA_ENV:-}" ]; then rm -rf "$dir"; fi
    ;;
  *) echo "create|destroy" >&2; exit 2 ;;
esac
