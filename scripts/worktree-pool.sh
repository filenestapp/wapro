#!/usr/bin/env bash
set -euo pipefail

# Fixed six-slot Git worktree manager for multi-agent parallel development.
# Prevents worktree and branch sprawl by reusing one physical directory per concurrent writer.
# The primary checkout is not a slot. It stays on main for the owner's local services.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
PARENT_DIR="$(dirname "$ROOT_DIR")"

slot_dir() {
  case "$1" in
    agy|antigravity) echo "$PARENT_DIR/wapro-slot-agy" ;;
    claude) echo "$PARENT_DIR/wapro-slot-claude" ;;
    codex|codex-1) echo "$PARENT_DIR/wapro-slot-codex" ;;
    codex-2|codex-3) echo "$PARENT_DIR/wapro-slot-$1" ;;
    zcode)  echo "$PARENT_DIR/wapro-slot-zcode" ;;
    *)
      echo "Error: unknown slot '$1'. Valid slots: agy, claude, codex, codex-2, codex-3, zcode" >&2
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
  echo "Initializing fixed six-slot worktree pool from base ref '$base_ref'..."

  local slot dir registered
  local slots=(agy claude codex codex-2 codex-3 zcode)
  # Preflight the entire pool before creating anything. Never adopt a foreign
  # directory, overwrite an unregistered checkout or prune a missing one.
  registered="$(git -C "$ROOT_DIR" worktree list --porcelain | grep -c '^worktree ')"
  local expected=1
  for slot in "${slots[@]}"; do
    dir="$(slot_dir "$slot")"
    if [[ -e "$dir" || -L "$dir" ]]; then
      require_pool_member "$dir"
      expected=$((expected + 1))
    fi
  done
  if [[ "$registered" != "$expected" ]]; then
    echo "Unexpected worktree registration. Check pool status before init." >&2
    exit 1
  fi
  for slot in "${slots[@]}"; do
    dir="$(slot_dir "$slot")"
    if [[ ! -e "$dir" ]]; then
      git -C "$ROOT_DIR" worktree add --detach "$dir" "$base_ref"
      echo "  [ok]   $slot -> $dir"
    fi
  done
  cmd_status
}

require_pool_member() {
  local dir="$1" common target
  if [[ -L "$dir" || ! -e "$dir/.git" ]]; then
    echo "Error: expected a fixed checkout at $dir" >&2
    exit 1
  fi
  common="$(git -C "$ROOT_DIR" rev-parse --path-format=absolute --git-common-dir)"
  target="$(git -C "$dir" rev-parse --path-format=absolute --git-common-dir)"
  if [[ "$common" != "$target" || "$(git -C "$dir" rev-parse --show-toplevel)" != "$dir" ]] ||
     ! git -C "$ROOT_DIR" worktree list --porcelain | grep -Fx "worktree $dir" >/dev/null; then
    echo "Error: $dir is not a registered worktree of this repository." >&2
    exit 1
  fi
  # Only the primary checkout keeps its Git directory as the common one.
  if [[ "$(git -C "$dir" rev-parse --absolute-git-dir)" == "$common" ]]; then
    echo "Error: $dir is the primary checkout, not a slot." >&2
    exit 1
  fi
}

# Use the per-worktree Git directory so aliases and calls from different slots
# contend for the same lock. Leave unexpected locks for manual reconciliation.
POOL_LOCK=""
ISSUE_LOCK=""
release_slot() {
  if [[ -n "$ISSUE_LOCK" ]]; then
    rmdir "$ISSUE_LOCK"
    ISSUE_LOCK=""
  fi
  if [[ -n "$POOL_LOCK" ]]; then
    rmdir "$POOL_LOCK"
    POOL_LOCK=""
  fi
}

lock_slot() {
  local dir="$1" lock
  require_pool_member "$dir"
  lock="$(git -C "$dir" rev-parse --absolute-git-dir)/wapro-writer.lock"
  if ! mkdir "$lock" 2>/dev/null; then
    echo "Error: cannot acquire writer lock for $dir. Check active sessions." >&2
    exit 1
  fi
  POOL_LOCK="$lock"
  trap release_slot EXIT
}

# Guard concurrent starts even when two writers chose different branch slugs.
claim_issue() {
  local dir="$1" issue="$2" lock roster
  lock="$(git -C "$dir" rev-parse --path-format=absolute --git-common-dir)/wapro-issue-$issue.lock"
  if ! mkdir "$lock" 2>/dev/null; then
    echo "Error: cannot acquire Issue #$issue. Check active sessions." >&2
    exit 1
  fi
  ISSUE_LOCK="$lock"
  roster="$(git -C "$dir" worktree list --porcelain)"
  if printf '%s\n' "$roster" | awk -v here="$dir" -v id="$issue" '
    /^worktree / { other = (substr($0, 10) != here) }
    other && $1 == "branch" && $2 ~ ("^refs/heads/[^/]+/issue-" id "-") { busy=1 }
    END { exit !busy }
  '; then
    echo "Error: Issue #$issue already has another checkout." >&2
    exit 1
  fi
}

require_clean_slot() {
  local dir="$1" status
  lock_slot "$dir"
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

  if [[ $# -lt 3 || $# -gt 4 || -z "$slot" || -z "$issue_num" || -z "$slug" ]]; then
    echo "Usage: $0 start <agy|claude|codex|codex-2|codex-3|zcode> <issue-number> <slug> [feat|fix|chore|docs|test]" >&2
    exit 1
  fi
  if ! [[ "$issue_num" =~ ^[1-9][0-9]*$ ]]; then
    echo "Error: issue-number must be a positive integer, got '$issue_num'" >&2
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
  claim_issue "$dir" "$issue_num"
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
    echo "Usage: $0 reset <agy|claude|codex|codex-2|codex-3|zcode>" >&2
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
  echo "Worktrees: $wt_count / 7 max | Local branches: $branch_count"
  if [ "$wt_count" -gt 7 ]; then
    echo "WARNING: More than 7 worktrees detected! Check ownership before any cleanup." >&2
  fi
  if [ "$branch_count" -gt 6 ]; then
    echo "WARNING: More than 6 local branches detected! Check branch ownership and approvals." >&2
  fi
}

# dispatch-agent.sh shares slot resolution and the checkout lock.
if [[ "${BASH_SOURCE[0]}" != "$0" ]]; then
  return 0
fi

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
  ./scripts/worktree-pool.sh start <agy|claude|codex|codex-2|codex-3|zcode> <issue-number> <slug> [feat|fix|chore|docs|test]
  ./scripts/worktree-pool.sh reset <agy|claude|codex|codex-2|codex-3|zcode>
  ./scripts/worktree-pool.sh status
EOF
    exit 1
    ;;
esac
