#!/usr/bin/env bash
# Exercise a disposable repository only. All seven checkouts live under the fixture root.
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
agy=../wapro-slot-agy
git worktree add -q --detach "$agy" "$base"
"$pool" start agy 74 migration chore
test "$(git -C "$agy" rev-parse HEAD)" = "$tip"
reject start antigravity 75 duplicate
# The primary checkout is not a slot.
reject start main 75 primary
{ "$pool" start main 75 primary 2>&1 || true; } | grep -Fq "unknown slot 'main'"
# The primary checkout is refused even when its directory has a slot name.
mkdir "$tmp/named" "$tmp/named/wapro-slot-agy"
git clone -q . "$tmp/named/wapro-slot-agy"
{ "$tmp/named/wapro-slot-agy/scripts/worktree-pool.sh" reset agy 2>&1 || true; } | grep -Fq "is the primary checkout"
test "$(git -C "$tmp/named/wapro-slot-agy" branch --show-current)" = main
reject reset main
git -C ../wapro-slot-claude init -q
reject start claude 75 foreign
reject reset claude
reject init
test ! -e ../wapro-slot-codex
mv ../wapro-slot-claude ../foreign-repo
reject reset all
reject reset agy --force
echo keep > "$agy/new-file"
git config status.showUntrackedFiles no
reject reset agy
test "$(cat "$agy/new-file")" = keep
git -C "$agy" add new-file
reject reset agy
git -C "$agy" restore --staged new-file
mv "$agy/new-file" .git/saved
echo '# keep' >> "$agy/scripts/worktree-pool.sh"
reject reset agy
grep -q '^# keep' "$agy/scripts/worktree-pool.sh"
git -C "$agy" restore scripts/worktree-pool.sh
"$pool" reset agy
test -z "$(git -C "$agy" branch --show-current)"
test "$(git -C "$agy" rev-parse HEAD)" = "$tip"
test "$(git rev-parse chore/issue-74-migration)" = "$tip"
test "$(git rev-parse fix/issue-1-other)" = "$base"
test "$(git rev-parse main)" = "$base"
"$pool" init
"$pool" init | grep -F 'Worktrees: 7 / 7 max'
reject start codex-4 83 invalid
reject start codex-3 0 invalid
reject start codex-3 083 invalid
reject start codex-2 83 bad invalid
for slot in agy claude codex codex-2 codex-3 zcode; do
  dir="../wapro-slot-$slot"
  test "$(git -C "$dir" rev-parse HEAD)" = "$tip"
  test -z "$(git -C "$dir" branch --show-current)"
done
# A slot can still sit on a stale local main.
git -C ../wapro-slot-claude checkout -q --ignore-other-worktrees main
"$pool" start claude 87 from-main fix
test "$(git rev-parse fix/issue-87-from-main)" = "$tip"
test "$(git rev-parse main)" = "$base"
"$pool" reset claude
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
test "$(git symbolic-ref HEAD)" = refs/heads/main
test -z "$(git status --porcelain --untracked-files=all)"
echo "Slot safety checks passed."
