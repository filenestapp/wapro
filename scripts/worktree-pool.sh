#!/usr/bin/env bash
set -euo pipefail

# Fixed 4-slot Git worktree manager for multi-agent parallel development.
# Prevents worktree and branch sprawl by reusing one physical directory per agent.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PARENT_DIR="$(dirname "$ROOT_DIR")"

slot_dir() {
  case "$1" in
    main|antigravity) echo "$ROOT_DIR" ;;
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
  if git -C "$ROOT_DIR" show-ref --verify --quiet refs/heads/main; then
    echo "main"
  elif git -C "$ROOT_DIR" show-ref --verify --quiet refs/remotes/origin/main; then
    echo "origin/main"
  else
    git -C "$ROOT_DIR" rev-parse --abbrev-ref HEAD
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

  git -C "$ROOT_DIR" worktree prune
  cmd_status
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
  if [ ! -e "$dir/.git" ]; then
    echo "Error: slot '$slot' ($dir) is not initialized. Run '$0 init' first." >&2
    exit 1
  fi

  if [ -n "$(git -C "$dir" status --porcelain)" ]; then
    echo "Error: slot '$slot' ($dir) has uncommitted changes. Commit, stash, or clean before starting a new Issue." >&2
    exit 1
  fi

  local base_ref
  base_ref="$(default_base_ref)"
  local branch="${branch_type}/issue-${issue_num}-${clean_slug}"

  if git -C "$dir" show-ref --verify --quiet "refs/heads/$branch"; then
    git -C "$dir" checkout "$branch"
    echo "Checked out existing branch '$branch' in $dir"
  else
    git -C "$dir" checkout -b "$branch" "$base_ref"
    echo "Created branch '$branch' from '$base_ref' in $dir"
  fi
}

reset_one_slot() {
  local slot="$1"
  local force="${2:-}"
  local dir
  dir="$(slot_dir "$slot")"
  if [ ! -e "$dir/.git" ]; then
    echo "  [skip] $slot -> not initialized"
    return
  fi

  if [ "$force" != "--force" ] && [ -n "$(git -C "$dir" status --porcelain)" ]; then
    echo "Error: slot '$slot' ($dir) has uncommitted changes. Re-run with --force to discard." >&2
    exit 1
  fi

  if [ "$force" = "--force" ]; then
    git -C "$dir" reset --hard HEAD
    git -C "$dir" clean -fd
  fi

  local base_ref
  base_ref="$(default_base_ref)"
  git -C "$dir" checkout --detach "$base_ref"
  echo "  [reset] $slot -> detached at $base_ref"
}

cmd_reset() {
  local target="${1:-}"
  local force="${2:-}"
  if [ -z "$target" ]; then
    echo "Usage: $0 reset <claude|codex|zcode|all> [--force]" >&2
    exit 1
  fi

  if [ "$target" = "all" ]; then
    for slot in claude codex zcode; do
      reset_one_slot "$slot" "$force"
    done
  else
    reset_one_slot "$target" "$force"
  fi

  local base_ref
  base_ref="$(default_base_ref)"
  local merged_branches
  merged_branches="$(git -C "$ROOT_DIR" branch --merged "$base_ref" --list '*/issue-*' | sed 's/^[*+ ]*//')"
  if [ -n "$merged_branches" ]; then
    while IFS= read -r b; do
      [ -n "$b" ] || continue
      if git -C "$ROOT_DIR" branch -d "$b" >/dev/null 2>&1; then
        echo "  [pruned branch] $b"
      fi
    done <<< "$merged_branches"
  fi
  git -C "$ROOT_DIR" worktree prune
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
    echo "WARNING: More than 4 worktrees detected! Clean up extra worktrees to prevent sprawl." >&2
  fi
  if [ "$branch_count" -gt 6 ]; then
    echo "WARNING: More than 6 local branches detected! Merge/reset finished slots." >&2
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
  ./scripts/worktree-pool.sh reset <claude|codex|zcode|all> [--force]
  ./scripts/worktree-pool.sh status
EOF
    exit 1
    ;;
esac
