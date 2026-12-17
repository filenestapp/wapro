#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DISPATCH="$ROOT_DIR/scripts/dispatch-agent.sh"

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/dispatch-agent-test.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT

PROMPT_FILE="$TMP_DIR/prompt.txt"
WORKDIR="$TMP_DIR/workdir"
mkdir -p "$WORKDIR"
printf 'Test prompt payload\n' > "$PROMPT_FILE"

MOCK_CLAUDE="$TMP_DIR/mock-claude"
MOCK_CODEX="$TMP_DIR/mock-codex"

cat > "$MOCK_CLAUDE" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
case "${MOCK_MODE:-ok}" in
  ok)
    echo "claude mock ok (cwd=$(pwd), args=$*)"
    cat >/dev/null
    exit 0
    ;;
  quota)
    echo "You've hit your limit · resets 2pm" >&2
    exit 1
    ;;
  auth)
    echo "Please run claude auth login to continue" >&2
    exit 1
    ;;
  exit75_nonquota)
    echo "unexpected internal error without quota" >&2
    exit 75
    ;;
  *)
    echo "unexpected runtime failure" >&2
    exit 1
    ;;
esac
EOF

cat > "$MOCK_CODEX" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
case "${MOCK_MODE:-ok}" in
  ok)
    echo "codex mock ok (args=$*)"
    cat >/dev/null
    exit 0
    ;;
  quota)
    echo "Error 429: insufficient_quota / rate limit exceeded" >&2
    exit 1
    ;;
  fail)
    echo "unexpected runtime failure" >&2
    exit 1
    ;;
  exit75_nonquota)
    echo "non-quota crash with exit 75" >&2
    exit 75
    ;;
  *)
    echo "unexpected mode" >&2
    exit 2
    ;;
esac
EOF

chmod +x "$MOCK_CLAUDE" "$MOCK_CODEX"

PASS_COUNT=0

assert_contains() {
  local haystack="$1"
  local needle="$2"
  local label="$3"
  if [[ "$haystack" != *"$needle"* ]]; then
    echo "FAIL [$label]: expected output to contain '$needle'" >&2
    echo "--- actual output ---" >&2
    echo "$haystack" >&2
    echo "---------------------" >&2
    exit 1
  fi
}

run_case() {
  local label="$1"
  local expected_rc="$2"
  shift 2

  local output=""
  local actual_rc=0
  set +e
  output="$("$@" 2>&1)"
  actual_rc=$?
  set -e

  if [ "$actual_rc" -ne "$expected_rc" ]; then
    echo "FAIL [$label]: expected exit code $expected_rc, got $actual_rc" >&2
    echo "--- actual output ---" >&2
    echo "$output" >&2
    echo "---------------------" >&2
    exit 1
  fi

  LAST_OUTPUT="$output"
  PASS_COUNT=$((PASS_COUNT + 1))
  echo "PASS [$label] (exit=$actual_rc)"
}

export CLAUDE_BIN="$MOCK_CLAUDE"
export CODEX_BIN="$MOCK_CODEX"

# 1. --dry-run for claude and codex
run_case "dry-run claude" 0 "$DISPATCH" --dry-run claude "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "DRY_RUN ENGINE=claude-cli" "dry-run claude"

run_case "dry-run codex" 0 "$DISPATCH" --dry-run codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "DRY_RUN ENGINE=codex-cli" "dry-run codex"

# 2. claude success
MOCK_MODE=ok run_case "claude ok" 0 "$DISPATCH" claude "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=OK ENGINE=claude-cli" "claude ok"

# 3. codex success
MOCK_MODE=ok run_case "codex ok" 0 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=OK ENGINE=codex-cli" "codex ok"

# 4. claude quota exhaustion
MOCK_MODE=quota run_case "claude quota" 75 "$DISPATCH" claude "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=QUOTA_EXHAUSTED" "claude quota"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=subagent" "claude quota"

# 5. codex quota exhaustion
MOCK_MODE=quota run_case "codex quota" 75 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=QUOTA_EXHAUSTED" "codex quota"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=subagent" "codex quota"

# 6. claude auth failure
MOCK_MODE=auth run_case "claude auth" 76 "$DISPATCH" claude "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=AUTH_REQUIRED" "claude auth"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "claude auth"

# 7. codex generic error
MOCK_MODE=fail run_case "codex generic fail" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex generic fail"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex generic fail"

# 8. non-quota error returning 75 remapped to 1
MOCK_MODE=exit75_nonquota run_case "claude remap exit 75" 1 "$DISPATCH" claude "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "claude remap exit 75"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "claude remap exit 75"

MOCK_MODE=exit75_nonquota run_case "codex remap exit 75" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex remap exit 75"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex remap exit 75"

echo "All $PASS_COUNT dispatch-agent tests passed."
