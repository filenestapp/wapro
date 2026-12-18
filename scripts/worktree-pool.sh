#!/usr/bin/env bash
set -euo pipefail

# Fixed 4-slot Git worktree manager for multi-agent parallel development.
# Prevents worktree and branch sprawl by reusing one physical directory per agent.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PARENT_DIR="$(dirname "$ROOT_DIR")"

slot_dir() {
  case "$1" in
    main|antigravity) git -C "$ROOT_DIR" worktree list --porcelain | sed -n '1s/^worktree //p' ;;
    claude) echo "$PARENT_DIR/wapro-slot-claude" ;;
    codex)  echo "$PARENT_DIR/wapro-slot-codex" ;;
    zcode)  echo "$PARENT_DIR/wapro-slot-zcode" ;;
    *)
      echo "Error: unknown slot '$1'. Valid slots: main, claude, codex, zcode" >&2
      exit 1
      ;;
  esac
}

default_base_ref() {
  # A different slot may have a stale local main checked out.
  if git -C "$ROOT_DIR" show-ref --verify --quiet refs/remotes/origin/main; then
    echo "origin/main"
  else
    echo "main"
  fi
}

cmd_init() {
  local base_ref="${1:-$(default_base_ref)}"
  echo "Initializing fixed 4-slot worktree pool from base ref '$base_ref'..."

  for slot in claude codex zcode; do
    local dir
    dir="$(slot_dir "$slot")"
    if [ -d "$dir/.git" ] || [ -f "$dir/.git" ]; then
      echo "  [skip] $slot -> $dir (already exists)"
      continue
    fi
    git -C "$ROOT_DIR" worktree add --detach "$dir" "$base_ref"
    echo "  [ok]   $slot -> $dir"
  done

  cmd_status
}

require_clean_slot() {
  local dir="$1" status common target
  if [ ! -e "$dir/.git" ]; then
    echo "Error: $dir is not initialized." >&2
    exit 1
  fi
  common="$(git -C "$ROOT_DIR" rev-parse --path-format=absolute --git-common-dir)"
  target="$(git -C "$dir" rev-parse --path-format=absolute --git-common-dir)"
  if [ "$common" != "$target" ]; then
    echo "Error: $dir belongs to a different repository." >&2
    exit 1
  fi
  status="$(git -C "$dir" status --porcelain --untracked-files=all)"
  if [ -n "$status" ]; then
    echo "Error: $dir has uncommitted changes. Preserve them before switching." >&2
    exit 1
  fi
}

cmd_start() {
  local slot="${1:-}"
  local issue_num="${2:-}"
  local slug="${3:-}"
  local branch_type="${4:-feat}"

  if [ -z "$slot" ] || [ -z "$issue_num" ] || [ -z "$slug" ]; then
    echo "Usage: $0 start <main|claude|codex|zcode> <issue-number> <slug> [feat|fix|chore|docs|test]" >&2
    exit 1
  fi
  if ! [[ "$issue_num" =~ ^[0-9]+$ ]]; then
    echo "Error: issue-number must be numeric, got '$issue_num'" >&2
    exit 1
  fi
  case "$branch_type" in
    feat|fix|chore|docs|test) ;;
    *)
      echo "Error: invalid branch type '$branch_type' (use feat|fix|chore|docs|test)" >&2
      exit 1
      ;;
  esac

  local clean_slug
  clean_slug="$(echo "$slug" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9-]+/-/g; s/^-+|-+$//g')"
  if [ -z "$clean_slug" ]; then
    echo "Error: slug produced empty branch suffix" >&2
    exit 1
  fi

  local dir
  dir="$(slot_dir "$slot")"
  require_clean_slot "$dir"
  local base_ref
  base_ref="$(default_base_ref)"
  local branch="${branch_type}/issue-${issue_num}-${clean_slug}"

  local current
  current="$(git -C "$dir" symbolic-ref -q --short HEAD || true)"
  if [ -n "$current" ] && [ "$current" != main ] && [ "$current" != "$branch" ]; then
    echo "Error: $slot still holds $current. Confirm release before resetting that slot." >&2
    exit 1
  fi
  if git -C "$dir" show-ref --verify --quiet "refs/heads/$branch"; then
    git -C "$dir" checkout --no-overwrite-ignore "$branch"
    echo "Checked out existing branch '$branch' in $dir"
  else
    git -C "$dir" checkout --no-overwrite-ignore --no-track -b "$branch" "$base_ref"
    echo "Created branch '$branch' from '$base_ref' in $dir"
  fi
}

cmd_reset() {
  if [ "$#" -ne 1 ]; then
    echo "Usage: $0 reset <main|claude|codex|zcode>" >&2
    exit 1
  fi
  local slot="$1" dir base_ref
  dir="$(slot_dir "$slot")"
  require_clean_slot "$dir"
  base_ref="$(default_base_ref)"
  git -C "$dir" checkout --no-overwrite-ignore --detach "$base_ref"
  echo "  [reset] $slot -> detached at $base_ref (all branches retained)"
}

cmd_status() {
  echo "=== Worktree Pool Status ==="
  git -C "$ROOT_DIR" worktree list
  echo ""
  local wt_count branch_count
  wt_count="$(git -C "$ROOT_DIR" worktree list --porcelain | grep -c '^worktree ' || true)"
  branch_count="$(git -C "$ROOT_DIR" branch --list | wc -l | tr -d ' ')"
  echo "Worktrees: $wt_count / 4 max | Local branches: $branch_count"
  if [ "$wt_count" -gt 4 ]; then
    echo "WARNING: More than 4 worktrees detected! Check ownership before any cleanup." >&2
  fi
  if [ "$branch_count" -gt 6 ]; then
    echo "WARNING: More than 6 local branches detected! Check branch ownership and approvals." >&2
  fi
}

case "${1:-}" in
  init)   shift; cmd_init "$@" ;;
  start)  shift; cmd_start "$@" ;;
  reset)  shift; cmd_reset "$@" ;;
  status) shift; cmd_status "$@" ;;
  *)
    cat << 'EOF'
WAPro Fixed-Slot Worktree Pool

Commands:
  ./scripts/worktree-pool.sh init [base-ref]
  ./scripts/worktree-pool.sh start <main|claude|codex|zcode> <issue-number> <slug> [feat|fix|chore|docs|test]
  ./scripts/worktree-pool.sh reset <main|claude|codex|zcode>
  ./scripts/worktree-pool.sh status
EOF
    exit 1
    ;;
esac
