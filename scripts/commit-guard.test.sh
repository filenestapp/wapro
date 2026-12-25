#!/usr/bin/env bash
# Tests .githooks/prepare-commit-msg in a temporary repository.
set -euo pipefail

hooks="$(cd "$(dirname "$0")/../.githooks" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com

fail() { echo "FAIL: $1" >&2; exit 1; }
refused() { local name="$1"; shift; if "$@" >"$tmp/out" 2>&1; then fail "$name was allowed"; fi; grep -q 'Commit refused' "$tmp/out" || { cat "$tmp/out" >&2; fail "$name failed for another reason"; }; }
allowed() { local name="$1"; shift; "$@" >"$tmp/out" 2>&1 || { cat "$tmp/out" >&2; fail "$name was refused"; }; }

git init -q -b main "$tmp/primary"
cd "$tmp/primary"
git commit -q --allow-empty -m base
git config core.hooksPath "$hooks"
git worktree add -q -b task "$tmp/task"

refused 'a commit on main' git commit --allow-empty -m x
refused 'a commit with --no-verify' git commit --no-verify --allow-empty -m x
allowed 'a commit in a worktree' git -C "$tmp/task" commit --allow-empty -m work
allowed 'a fast-forward of main' git merge --ff-only task
refused 'a merge commit on main' git merge --no-ff --no-edit "$(git -C "$tmp/task" commit-tree -p task -m y 'task^{tree}')"
git merge --abort 2>/dev/null || true
git switch -q -c other
refused 'a commit on a branch of the primary checkout' git commit --allow-empty -m x
echo 'commit guard tests passed'
