#!/usr/bin/env bash
# Exercise a disposable repository only. All six checkouts live under the fixture root.
set -euo pipefail
pool="$(cd "$(dirname "$0")" && pwd)/worktree-pool.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/wapro-commercial" "$tmp/wapro-slot-claude"
cd "$tmp/wapro-commercial"
git init -q
git symbolic-ref HEAD refs/heads/main
git config user.email fixture@example.invalid
git config user.name Fixture
mkdir scripts
cp "$pool" scripts/
git add scripts/
base="$(git commit-tree "$(git write-tree)" -m fixture)"
git update-ref refs/heads/main "$base"
tip="$(git commit-tree "$(git write-tree)" -p "$base" -m upstream)"
git update-ref refs/remotes/origin/main "$tip"
git branch fix/issue-1-other "$base"
pool=./scripts/worktree-pool.sh
reject() {
  if "$pool" "$@" >/dev/null 2>&1; then
    echo "Unexpected success: $*" >&2
    exit 1
  fi
}
"$pool" start main 74 migration chore
test "$(git rev-parse HEAD)" = "$tip"
reject start main 75 duplicate
git -C ../wapro-slot-claude init -q
reject start claude 75 foreign
reject reset claude
reject init
test ! -e ../wapro-slot-codex
mv ../wapro-slot-claude ../foreign-repo
reject reset all
reject reset main --force
echo keep > new-file
git config status.showUntrackedFiles no
reject reset main
test "$(cat new-file)" = keep
git add new-file
reject reset main
git restore --staged new-file
mv new-file .git/saved
echo '# keep' >> scripts/worktree-pool.sh
reject reset main
grep -q '^# keep' scripts/worktree-pool.sh
git restore scripts/worktree-pool.sh
"$pool" reset main
test -z "$(git branch --show-current)"
test "$(git rev-parse HEAD)" = "$tip"
test "$(git rev-parse chore/issue-74-migration)" = "$tip"
test "$(git rev-parse fix/issue-1-other)" = "$base"
test "$(git rev-parse main)" = "$base"
"$pool" init
"$pool" init | grep -F 'Worktrees: 6 / 6 max'
reject start codex-4 83 invalid
reject start codex-3 0 invalid
reject start codex-3 083 invalid
reject start codex-2 83 bad invalid
for slot in agy claude codex codex-2 codex-3 zcode; do
  case "$slot" in
    agy) dir=. ;;
    *) dir="../wapro-slot-$slot" ;;
  esac
  test "$(git -C "$dir" rev-parse HEAD)" = "$tip"
  test -z "$(git -C "$dir" branch --show-current)"
done
"$pool" start codex-1 83 message-actions fix
"$pool" start codex-2 84 compose-translate
"$pool" start codex-3 86 parallel-codex-pool chore
reject start codex 99 busy
reject start claude 84 compose-translate
reject start claude 84 another-slug fix
"$pool" start codex-2 84 compose-translate
echo preserve > ../wapro-slot-codex-2/local
reject reset codex-2
"$pool" reset codex-3
test "$(git -C ../wapro-slot-codex branch --show-current)" = fix/issue-83-message-actions
test "$(git -C ../wapro-slot-codex-2 branch --show-current)" = feat/issue-84-compose-translate
test "$(cat ../wapro-slot-codex-2/local)" = preserve
test "$(git rev-parse chore/issue-86-parallel-codex-pool)" = "$tip"
test "$(git rev-parse main)" = "$base"
echo "Slot safety checks passed."
