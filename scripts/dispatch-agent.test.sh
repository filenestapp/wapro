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
    stdin_payload="$(cat)"
    echo "claude mock ok (cwd=$(pwd), args=$*, stdin=$stdin_payload)"
    exit 0
    ;;
  quota)
    echo "You've hit your limit · resets 2pm" >&2
    exit 1
    ;;
  quota_stdout)
    echo "You've hit your limit · resets 2pm"
    exit 1
    ;;
  long_stdout_429)
    for i in $(seq 1 15); do
      echo "line $i: debugging HTTP 429 response in tests"
    done
    exit 1
    ;;
  short_stdout_429_tests_failed)
    echo "HTTP 429 handling tests failed"
    exit 1
    ;;
  quota_usage)
    echo "You've hit your usage limit" >&2
    exit 1
    ;;
  quota_5h)
    echo "5-hour limit reached · resets 3pm" >&2
    exit 1
    ;;
  auth)
    echo "Please run claude auth login to continue" >&2
    exit 1
    ;;
  task_context_token_limit)
    echo "Error: context token limit exceeded" >&2
    exit 1
    ;;
  task_upstream_429)
    echo "Error: upstream application returned status 429" >&2
    exit 1
    ;;
  api_error_429_rate_limit)
    echo 'API Error: 429 {"type":"error","error":{"type":"rate_limit_error","message":"Number of requests has exceeded your rate limit"}}' >&2
    exit 1
    ;;
  api_error_429_bare)
    echo 'API Error: 429' >&2
    exit 1
    ;;
  stdout_quota_stderr_warning)
    echo "You've hit your limit · resets 2pm"
    echo "Warning: settings file uses a deprecated key" >&2
    exit 1
    ;;
  stdout_quota_stderr_denied)
    echo "You've hit your limit · resets 2pm"
    echo "error: sandbox denied" >&2
    exit 1
    ;;
  auth_401_then_help)
    printf 'API Error: 401 Unauthorized\nRun claude --help for usage\n' >&2
    exit 1
    ;;
  task_upstream_quota_exceeded)
    echo "Error: upstream application quota exceeded" >&2
    exit 1
    ;;
  quota_hint_with_denial)
    printf "You've hit your usage limit\nPlease try again after fixing the sandbox denied error.\n" >&2
    exit 1
    ;;
  stdout_quota_stderr_bare_401)
    echo "You've hit your limit · resets 2pm"
    printf '401 Unauthorized\nRun claude --help for usage\n' >&2
    exit 1
    ;;
  exit75_nonquota)
    echo "unexpected internal error without quota" >&2
    exit 75
    ;;
  exit76_nonauth)
    echo "unexpected error with code 76" >&2
    exit 76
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
  quota_http429)
    echo "HTTP 429" >&2
    exit 1
    ;;
  false_429)
    echo "Review issue #429"
    echo "error: sandbox denied" >&2
    exit 1
    ;;
  false_retry_limit)
    echo "tests failed: maximum retry limit reached" >&2
    exit 1
    ;;
  false_rate_limit_ident)
    echo "FAIL: server/middleware/rate_limit_test.go:42" >&2
    exit 1
    ;;
  echo_prompt_then_fail)
    echo "user"
    cat
    echo "codex"
    echo "error: sandbox denied" >&2
    exit 1
    ;;
  repeated_prompt_http429)
    payload="$(cat)"
    printf '%s\n%s\n' "$payload" "$payload" >&2
    echo "error: sandbox denied" >&2
    exit 1
    ;;
  partial_prompt_http429)
    sed -n '2p' >&2
    echo "error: sandbox denied" >&2
    exit 1
    ;;
  false_retry_http429_then_err)
    echo "FAIL retry_test: expected HTTP 429, got 500" >&2
    echo "error: sandbox denied" >&2
    exit 1
    ;;
  false_retry_http429_only)
    echo "FAIL retry_test: expected HTTP 429, got 500" >&2
    exit 1
    ;;
  false_expected_http429)
    echo "error: expected HTTP 429 Too Many Requests, got 500" >&2
    exit 1
    ;;
  false_expected_status429)
    echo "error: expected status 429, got 500" >&2
    exit 1
    ;;
  false_multiline_fail_http429)
    printf 'FAIL retry_spec\n  Expected: HTTP 429 Too Many Requests\n  Received: 500\n' >&2
    exit 1
    ;;
  quota_unexpected_status429)
    echo "ERROR: unexpected status 429 Too Many Requests" >&2
    exit 1
    ;;
  fail_block_then_real_quota)
    printf 'FAIL retry_spec\n  Expected: 200\n  Received: 500\n' >&2
    echo "ERROR: You've hit your usage limit" >&2
    exit 1
    ;;
  stale_429_fail_block_then_err)
    printf 'HTTP 429\nFAIL retry_spec\n  Expected: HTTP 429 Too Many Requests\n  Received: 500\nerror: sandbox denied\n' >&2
    exit 1
    ;;
  stale_429_fail_block_only)
    printf 'HTTP 429\nFAIL retry_spec\n  Expected: 200\n  Received: 500\n' >&2
    exit 1
    ;;
  path_insufficient_quota_enoent)
    echo "error: open tests/insufficient_quota.json: no such file or directory" >&2
    exit 1
    ;;
  path_rate_limit_exceeded_parse)
    echo "error: failed parsing fixtures/rate_limit_exceeded.json" >&2
    exit 1
    ;;
  path_usage_limit_exceeded_parse)
    echo "error: failed parsing fixtures/usage-limit-exceeded.json" >&2
    exit 1
    ;;
  path_quota_limit_reached_parse)
    echo "error: failed parsing fixtures/quota-limit-reached.json" >&2
    exit 1
    ;;
  stale_429_sandbox_denied)
    printf 'HTTP 429\nsandbox denied\n' >&2
    exit 1
    ;;
  stale_429_bash_permission_denied)
    printf 'HTTP 429\nbash: ./run-tests: Permission denied\n' >&2
    exit 1
    ;;
  stale_429_tests_failed_count)
    printf 'HTTP 429\nTests failed: 1\n' >&2
    exit 1
    ;;
  quota_sentence_period)
    echo "You've hit your usage limit. Try again in 2 hours." >&2
    exit 1
    ;;
  echo_denial)
    printf 'HTTP 429\nuser\n' >&2
    cat >&2
    printf 'sandbox denied\n' >&2
    exit 1
    ;;
  echo_quota)
    printf 'user\n' >&2
    cat >&2
    printf 'HTTP 429\n' >&2
    exit 1
    ;;
  fixture_indented_rate_limit)
    printf 'error: failed parsing fixtures/usage-limit-exceeded.json\n  "error": "rate_limit_exceeded"\n' >&2
    exit 1
    ;;
  api_error_multiline_json)
    printf 'API Error: 429 {\n  "error": "rate_limit_exceeded"\n}\n' >&2
    exit 1
    ;;
  fixture_with_braces)
    printf 'error: failed parsing fixtures/usage-limit-exceeded.json\n{\n  "error": "rate_limit_exceeded"\n}\n' >&2
    exit 1
    ;;
  stale_429_indented_sandbox_denied)
    printf 'HTTP 429\n  sandbox denied\n' >&2
    exit 1
    ;;
  quota_indented_reset_hint)
    printf "You've hit your limit\n  resets 2pm\n" >&2
    exit 1
    ;;
  bracket_prefix_denial)
    printf 'HTTP 429\n[ERROR] sandbox denied\n' >&2
    exit 1
    ;;
  indented_bracket_prefix_denial)
    printf 'HTTP 429\n  [ERROR] sandbox denied\n' >&2
    exit 1
    ;;
  fixture_inline_json)
    echo 'error: failed parsing fixtures/usage-limit-exceeded.json: {"error":"rate_limit_exceeded"}' >&2
    exit 1
    ;;
  json_error_sandbox_denied)
    printf 'HTTP 429\n{"error":"sandbox denied"}\n' >&2
    exit 1
    ;;
  json_level_error_sandbox_denied)
    printf 'HTTP 429\n{"level":"error","message":"sandbox denied"}\n' >&2
    exit 1
    ;;
  json_turn_failed_sandbox_denied)
    printf 'HTTP 429\n{"type":"turn.failed","error":{"message":"sandbox denied"}}\n' >&2
    exit 1
    ;;
  sandbox_denied_while_testing_rate_limit)
    echo 'error: sandbox denied while testing rate_limit_exceeded handling' >&2
    exit 1
    ;;
  multiline_json_error_sandbox_denied)
    printf 'HTTP 429\n{\n  "error": "sandbox denied"\n}\n' >&2
    exit 1
    ;;
  multiline_json_level_sandbox_denied)
    printf 'HTTP 429\n{\n  "level": "error",\n  "message": "sandbox denied"\n}\n' >&2
    exit 1
    ;;
  multiline_json_turn_failed_sandbox_denied)
    printf 'HTTP 429\n{\n  "type": "turn.failed",\n  "error": {\n    "message": "sandbox denied"\n  }\n}\n' >&2
    exit 1
    ;;
  api_error_429_quoted_brace_then_denial)
    printf 'API Error: 429 {"message":"unexpected token {"}\nsandbox denied\n' >&2
    exit 1
    ;;
  fail_block_multiline_assertion_json)
    printf 'FAIL retry_spec\nExpected: 200\nReceived:\n{\n  "error": "rate_limit_exceeded"\n}\n' >&2
    exit 1
    ;;
  fail_block_singleline_assertion_json)
    printf 'FAIL retry_spec\nExpected: 200\nReceived:\n{"error": "rate_limit_exceeded"}\n' >&2
    exit 1
    ;;
  stderr_429_stdout_turn_failed_denial)
    echo "HTTP 429" >&2
    echo '{"type":"turn.failed","error":{"message":"sandbox denied"}}'
    exit 1
    ;;
  stderr_429_stdout_turn_failed_quota)
    echo "HTTP 429" >&2
    echo '{"type":"turn.failed","error":{"message":"You'\''ve hit your usage limit"}}'
    exit 1
    ;;
  stderr_429_stdout_fail_multiline_json)
    echo "HTTP 429" >&2
    printf 'FAIL retry_spec\nExpected: 200\nReceived:\n{\n  "error": "rate_limit_exceeded"\n}\n'
    exit 1
    ;;
  stderr_429_stdout_fail_singleline_json)
    echo "HTTP 429" >&2
    printf 'FAIL retry_spec\nExpected: 200\nReceived:\n{"error": "rate_limit_exceeded"}\n'
    exit 1
    ;;
  stderr_429_stdout_turn_failed_timeout)
    echo "HTTP 429" >&2
    echo '{"type":"turn.failed","error":{"message":"test command timed out while validating rate_limit_exceeded"}}'
    exit 1
    ;;
  stderr_429_stdout_fail_json_with_summary)
    echo "HTTP 429" >&2
    printf 'FAIL retry_spec\nExpected: 200\nReceived:\n{\n  "error": "rate_limit_exceeded"\n}\nTests: 1 failed, 1 total\nTime: 1.23 s\n'
    exit 1
    ;;
  stderr_429_stdout_summary_only)
    echo "HTTP 429" >&2
    printf 'Tests: 1 failed, 1 total\nTime: 1.23 s\n'
    exit 1
    ;;
  fail_summary_then_real_quota)
    printf 'FAIL retry_spec\n  Expected: 200\n  Received: 500\nTests: 1 failed, 1 total\n' >&2
    echo "ERROR: You've hit your usage limit" >&2
    exit 1
    ;;
  stderr_429_stdout_fail_npm_error_footer)
    echo "HTTP 429" >&2
    printf 'FAIL retry_spec\nExpected: 200\nReceived:\n{\n  "error": "rate_limit_exceeded"\n}\nTests: 1 failed, 1 total\nTime: 1.23 s\nnpm error Lifecycle script `test` failed with error:\nnpm error code 1\nnpm error command failed\nnpm error command sh -c jest\n'
    exit 1
    ;;
  stderr_429_stdout_npm_error_only)
    echo "HTTP 429" >&2
    printf 'npm error code 1\nnpm error command sh -c jest\n'
    exit 1
    ;;
  task_context_token_limit)
    echo "Error: context token limit exceeded" >&2
    exit 1
    ;;
  task_upstream_429)
    echo "Error: upstream application returned status 429" >&2
    exit 1
    ;;
  quota_retry_limit_429)
    echo "ERROR: exceeded retry limit, last status: 429 Too Many Requests" >&2
    exit 1
    ;;
  quota_unindented_hint)
    printf "ERROR: You've hit your usage limit.\nTry again in 2 hours.\n" >&2
    exit 1
    ;;
  login_mention_init_error)
    echo "Error: failed to initialize local config (codex login succeeded earlier)" >&2
    exit 1
    ;;
  task_upstream_quota_exceeded)
    echo "Error: upstream application quota exceeded" >&2
    exit 1
    ;;
  quota_hint_with_denial)
    printf "You've hit your usage limit\nPlease try again after fixing the sandbox denied error.\n" >&2
    exit 1
    ;;
  cmd_output_rate_limit_benign_warn)
    echo '{"type":"item.completed","item":{"type":"command_execution","command":"npm test","aggregated_output":"error: rate_limit_exceeded","exit_code":1,"status":"failed"}}'
    echo "Warning: config key is deprecated" >&2
    exit 1
    ;;
  quota_exceeded_header)
    echo "ERROR: Quota exceeded. Check your plan and billing details." >&2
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
  exit76_nonauth)
    echo "unexpected error with code 76" >&2
    exit 76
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

# 9. relative prompt and relative workdir for claude (execution + dry-run canonicalization)
CANON_TMP="$(cd "$TMP_DIR" && pwd)"
ORIG_PWD="$(pwd)"
cd "$TMP_DIR"
MOCK_MODE=ok run_case "claude relative paths" 0 "$DISPATCH" claude prompt.txt workdir
assert_contains "$LAST_OUTPUT" "STATUS=OK ENGINE=claude-cli" "claude relative paths"
assert_contains "$LAST_OUTPUT" "stdin=Test prompt payload" "claude relative paths"

run_case "dry-run claude relative paths" 0 "$DISPATCH" --dry-run claude prompt.txt workdir
assert_contains "$LAST_OUTPUT" "WORKDIR=$CANON_TMP/workdir" "dry-run claude relative workdir"
assert_contains "$LAST_OUTPUT" "PROMPT=$CANON_TMP/prompt.txt" "dry-run claude relative prompt"
cd "$ORIG_PWD"

# 10. false-positive quota guards (#429, retry limit reached, rate_limit identifier)
MOCK_MODE=false_429 run_case "codex false-positive issue #429" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex false-positive issue #429"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex false-positive issue #429"

MOCK_MODE=false_retry_limit run_case "codex false-positive retry limit" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex false-positive retry limit"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex false-positive retry limit"

MOCK_MODE=false_rate_limit_ident run_case "codex false-positive rate_limit identifier" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex false-positive rate_limit identifier"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex false-positive rate_limit identifier"

# 11. non-auth exit 76 remapped to 1
MOCK_MODE=exit76_nonauth run_case "claude remap exit 76" 1 "$DISPATCH" claude "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "claude remap exit 76"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "claude remap exit 76"

MOCK_MODE=exit76_nonauth run_case "codex remap exit 76" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex remap exit 76"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex remap exit 76"

# 12. codex echoed prompt containing quota keywords must not trigger fallback on non-quota fail
QUOTA_PROMPT="$TMP_DIR/quota-topic-prompt.txt"
printf 'Investigate HTTP 429 Too Many Requests and insufficient_quota handling\n' > "$QUOTA_PROMPT"
MOCK_MODE=echo_prompt_then_fail run_case "codex echoed prompt with quota terms" 1 "$DISPATCH" codex "$QUOTA_PROMPT" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex echoed prompt with quota terms"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex echoed prompt with quota terms"

# 13. positive quota variants still map to exit 75
MOCK_MODE=quota_http429 run_case "codex positive HTTP 429" 75 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=QUOTA_EXHAUSTED" "codex positive HTTP 429"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=subagent" "codex positive HTTP 429"

MOCK_MODE=quota_5h run_case "claude positive 5-hour limit" 75 "$DISPATCH" claude "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=QUOTA_EXHAUSTED" "claude positive 5-hour limit"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=subagent" "claude positive 5-hour limit"

MOCK_MODE=quota_usage run_case "claude positive usage limit" 75 "$DISPATCH" claude "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=QUOTA_EXHAUSTED" "claude positive usage limit"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=subagent" "claude positive usage limit"

# 14. repeated/partial prompt echoes with HTTP 429 + test output HTTP 429 must NOT trigger fallback
HTTP429_SINGLE_PROMPT="$TMP_DIR/http429-single.txt"
printf 'Check HTTP 429 handling\n' > "$HTTP429_SINGLE_PROMPT"
MOCK_MODE=repeated_prompt_http429 run_case "codex repeated prompt HTTP 429" 1 "$DISPATCH" codex "$HTTP429_SINGLE_PROMPT" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex repeated prompt HTTP 429"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex repeated prompt HTTP 429"

HTTP429_MULTI_PROMPT="$TMP_DIR/http429-multi.txt"
printf 'Line 1 context\nInvestigate HTTP 429 backoff\nLine 3 end\n' > "$HTTP429_MULTI_PROMPT"
MOCK_MODE=partial_prompt_http429 run_case "codex partial multiline prompt HTTP 429" 1 "$DISPATCH" codex "$HTTP429_MULTI_PROMPT" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex partial multiline prompt HTTP 429"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex partial multiline prompt HTTP 429"

MOCK_MODE=false_retry_http429_then_err run_case "codex test fail HTTP 429 then sandbox denied" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex test fail HTTP 429 then sandbox denied"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex test fail HTTP 429 then sandbox denied"

MOCK_MODE=false_retry_http429_only run_case "codex test fail HTTP 429 alone" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex test fail HTTP 429 alone"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex test fail HTTP 429 alone"

# 15. claude stdout-only short quota vs long stdout non-quota
MOCK_MODE=quota_stdout run_case "claude stdout-only quota" 75 "$DISPATCH" claude "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=QUOTA_EXHAUSTED" "claude stdout-only quota"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=subagent" "claude stdout-only quota"

MOCK_MODE=long_stdout_429 run_case "claude long stdout 429 non-quota" 1 "$DISPATCH" claude "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "claude long stdout 429 non-quota"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "claude long stdout 429 non-quota"

# 16. round-3 regression cases: assertion/test phrasing around 429 vs genuine CLI quota errors
MOCK_MODE=false_expected_http429 run_case "codex expected HTTP 429 Too Many Requests got 500" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex expected HTTP 429 Too Many Requests got 500"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex expected HTTP 429 Too Many Requests got 500"

MOCK_MODE=false_expected_status429 run_case "codex expected status 429 got 500" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex expected status 429 got 500"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex expected status 429 got 500"

MOCK_MODE=false_multiline_fail_http429 run_case "codex multiline FAIL Expected HTTP 429" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex multiline FAIL Expected HTTP 429"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex multiline FAIL Expected HTTP 429"

MOCK_MODE=short_stdout_429_tests_failed run_case "claude short stdout HTTP 429 handling tests failed" 1 "$DISPATCH" claude "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "claude short stdout HTTP 429 handling tests failed"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "claude short stdout HTTP 429 handling tests failed"

MOCK_MODE=quota_unexpected_status429 run_case "codex ERROR unexpected status 429 Too Many Requests" 75 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=QUOTA_EXHAUSTED" "codex ERROR unexpected status 429 Too Many Requests"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=subagent" "codex ERROR unexpected status 429 Too Many Requests"

MOCK_MODE=fail_block_then_real_quota run_case "codex FAIL block then real ERROR usage limit" 75 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=QUOTA_EXHAUSTED" "codex FAIL block then real ERROR usage limit"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=subagent" "codex FAIL block then real ERROR usage limit"

# 17. round-4 regression cases: stale 429 before FAIL block + quota keywords inside file paths
MOCK_MODE=stale_429_fail_block_then_err run_case "codex stale 429 + FAIL block + error: sandbox denied" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stale 429 + FAIL block + error: sandbox denied"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stale 429 + FAIL block + error: sandbox denied"

MOCK_MODE=stale_429_fail_block_only run_case "codex stale 429 + trailing FAIL block" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stale 429 + trailing FAIL block"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stale 429 + trailing FAIL block"

MOCK_MODE=path_insufficient_quota_enoent run_case "codex filename tests/insufficient_quota.json" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex filename tests/insufficient_quota.json"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex filename tests/insufficient_quota.json"

MOCK_MODE=path_rate_limit_exceeded_parse run_case "codex filename fixtures/rate_limit_exceeded.json" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex filename fixtures/rate_limit_exceeded.json"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex filename fixtures/rate_limit_exceeded.json"

# 18. round-5 regression cases: dashed fixture filenames + stale 429 followed by unindented non-quota lines
MOCK_MODE=path_usage_limit_exceeded_parse run_case "codex filename fixtures/usage-limit-exceeded.json" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex filename fixtures/usage-limit-exceeded.json"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex filename fixtures/usage-limit-exceeded.json"

MOCK_MODE=path_quota_limit_reached_parse run_case "codex filename fixtures/quota-limit-reached.json" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex filename fixtures/quota-limit-reached.json"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex filename fixtures/quota-limit-reached.json"

MOCK_MODE=stale_429_sandbox_denied run_case "codex stale 429 then sandbox denied" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stale 429 then sandbox denied"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stale 429 then sandbox denied"

MOCK_MODE=stale_429_bash_permission_denied run_case "codex stale 429 then bash Permission denied" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stale 429 then bash Permission denied"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stale 429 then bash Permission denied"

MOCK_MODE=stale_429_tests_failed_count run_case "codex stale 429 then Tests failed: 1" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stale 429 then Tests failed: 1"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stale 429 then Tests failed: 1"

MOCK_MODE=quota_sentence_period run_case "codex positive quota followed by period" 75 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=QUOTA_EXHAUSTED" "codex positive quota followed by period"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=subagent" "codex positive quota followed by period"

# 19. round-6 regression cases: orphaned user marker after prompt strip + indented fixture continuations
MOCK_MODE=echo_denial run_case "codex stale 429 + user + exact prompt + sandbox denied" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stale 429 + user + exact prompt + sandbox denied"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stale 429 + user + exact prompt + sandbox denied"

MOCK_MODE=echo_quota run_case "codex user + exact prompt + HTTP 429" 75 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=QUOTA_EXHAUSTED" "codex user + exact prompt + HTTP 429"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=subagent" "codex user + exact prompt + HTTP 429"

MOCK_MODE=fixture_indented_rate_limit run_case "codex indented fixture rate_limit_exceeded snippet" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex indented fixture rate_limit_exceeded snippet"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex indented fixture rate_limit_exceeded snippet"

MOCK_MODE=api_error_multiline_json run_case "codex multiline JSON API Error 429" 75 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=QUOTA_EXHAUSTED" "codex multiline JSON API Error 429"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=subagent" "codex multiline JSON API Error 429"

# 20. round-7 regression cases: standalone JSON brace fixture + indented non-quota denial vs quota hint
MOCK_MODE=fixture_with_braces run_case "codex fixture parse with standalone opening brace" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex fixture parse with standalone opening brace"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex fixture parse with standalone opening brace"

MOCK_MODE=stale_429_indented_sandbox_denied run_case "codex stale 429 then indented sandbox denied" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stale 429 then indented sandbox denied"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stale 429 then indented sandbox denied"

MOCK_MODE=quota_indented_reset_hint run_case "codex positive quota with indented reset hint" 75 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=QUOTA_EXHAUSTED" "codex positive quota with indented reset hint"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=subagent" "codex positive quota with indented reset hint"

# 21. round-8 regression cases: bracket-prefixed denials + inline fixture JSON parse error
MOCK_MODE=bracket_prefix_denial run_case "codex stale 429 then [ERROR] sandbox denied" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stale 429 then [ERROR] sandbox denied"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stale 429 then [ERROR] sandbox denied"

MOCK_MODE=indented_bracket_prefix_denial run_case "codex stale 429 then indented [ERROR] sandbox denied" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stale 429 then indented [ERROR] sandbox denied"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stale 429 then indented [ERROR] sandbox denied"

MOCK_MODE=fixture_inline_json run_case "codex inline fixture JSON rate_limit_exceeded" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex inline fixture JSON rate_limit_exceeded"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex inline fixture JSON rate_limit_exceeded"

# 22. round-9 regression cases: complete single-line JSON error events + sandbox denial prose
MOCK_MODE=json_error_sandbox_denied run_case "codex stale 429 then single-line JSON error sandbox denied" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stale 429 then single-line JSON error sandbox denied"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stale 429 then single-line JSON error sandbox denied"

MOCK_MODE=json_level_error_sandbox_denied run_case "codex stale 429 then JSON level/message sandbox denied" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stale 429 then JSON level/message sandbox denied"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stale 429 then JSON level/message sandbox denied"

MOCK_MODE=json_turn_failed_sandbox_denied run_case "codex stale 429 then turn.failed JSON sandbox denied" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stale 429 then turn.failed JSON sandbox denied"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stale 429 then turn.failed JSON sandbox denied"

MOCK_MODE=sandbox_denied_while_testing_rate_limit run_case "codex sandbox denied while testing rate_limit_exceeded" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex sandbox denied while testing rate_limit_exceeded"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex sandbox denied while testing rate_limit_exceeded"

# 23. round-10 regression cases: multiline standalone JSON denials + quoted brace in JSON string
MOCK_MODE=multiline_json_error_sandbox_denied run_case "codex stale 429 then multiline JSON error sandbox denied" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stale 429 then multiline JSON error sandbox denied"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stale 429 then multiline JSON error sandbox denied"

MOCK_MODE=multiline_json_level_sandbox_denied run_case "codex stale 429 then multiline JSON level sandbox denied" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stale 429 then multiline JSON level sandbox denied"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stale 429 then multiline JSON level sandbox denied"

MOCK_MODE=multiline_json_turn_failed_sandbox_denied run_case "codex stale 429 then multiline JSON turn.failed sandbox denied" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stale 429 then multiline JSON turn.failed sandbox denied"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stale 429 then multiline JSON turn.failed sandbox denied"

MOCK_MODE=api_error_429_quoted_brace_then_denial run_case "codex API Error 429 with quoted brace then sandbox denied" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex API Error 429 with quoted brace then sandbox denied"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex API Error 429 with quoted brace then sandbox denied"

# 24. round-11 regression cases: FAIL block with JSON assertion payload + stderr 429 vs stdout turn.failed
MOCK_MODE=fail_block_multiline_assertion_json run_case "codex FAIL block with multiline Received JSON rate_limit_exceeded" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex FAIL block with multiline Received JSON rate_limit_exceeded"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex FAIL block with multiline Received JSON rate_limit_exceeded"

MOCK_MODE=fail_block_singleline_assertion_json run_case "codex FAIL block with single-line Received JSON rate_limit_exceeded" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex FAIL block with single-line Received JSON rate_limit_exceeded"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex FAIL block with single-line Received JSON rate_limit_exceeded"

MOCK_MODE=stderr_429_stdout_turn_failed_denial run_case "codex stderr 429 masked by stdout turn.failed sandbox denied" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stderr 429 masked by stdout turn.failed sandbox denied"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stderr 429 masked by stdout turn.failed sandbox denied"

MOCK_MODE=stderr_429_stdout_turn_failed_quota run_case "codex stderr 429 with stdout turn.failed usage limit" 75 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=QUOTA_EXHAUSTED" "codex stderr 429 with stdout turn.failed usage limit"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=subagent" "codex stderr 429 with stdout turn.failed usage limit"

# 25. round-12 regression cases: stdout FAIL assertion JSON + stdout turn.failed timeout prose
MOCK_MODE=stderr_429_stdout_fail_multiline_json run_case "codex stderr 429 masked by stdout FAIL multiline JSON" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stderr 429 masked by stdout FAIL multiline JSON"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stderr 429 masked by stdout FAIL multiline JSON"

MOCK_MODE=stderr_429_stdout_fail_singleline_json run_case "codex stderr 429 masked by stdout FAIL single-line JSON" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stderr 429 masked by stdout FAIL single-line JSON"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stderr 429 masked by stdout FAIL single-line JSON"

MOCK_MODE=stderr_429_stdout_turn_failed_timeout run_case "codex stderr 429 masked by stdout turn.failed timeout" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stderr 429 masked by stdout turn.failed timeout"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stderr 429 masked by stdout turn.failed timeout"

# 26. round-13 regression cases: trailing test runner summaries after FAIL block
MOCK_MODE=stderr_429_stdout_fail_json_with_summary run_case "codex stderr 429 with stdout FAIL JSON + runner summary" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stderr 429 with stdout FAIL JSON + runner summary"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stderr 429 with stdout FAIL JSON + runner summary"

MOCK_MODE=stderr_429_stdout_summary_only run_case "codex stderr 429 with stdout summary only" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stderr 429 with stdout summary only"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stderr 429 with stdout summary only"

MOCK_MODE=fail_summary_then_real_quota run_case "codex FAIL + summary then real ERROR usage limit" 75 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=QUOTA_EXHAUSTED" "codex FAIL + summary then real ERROR usage limit"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=subagent" "codex FAIL + summary then real ERROR usage limit"

# 27. round-14 regression cases: npm v10+ `npm error` footers
MOCK_MODE=stderr_429_stdout_fail_npm_error_footer run_case "codex stderr 429 with stdout FAIL + npm error footer" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stderr 429 with stdout FAIL + npm error footer"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stderr 429 with stdout FAIL + npm error footer"

MOCK_MODE=stderr_429_stdout_npm_error_only run_case "codex stderr 429 with standalone npm error footer" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex stderr 429 with standalone npm error footer"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex stderr 429 with standalone npm error footer"

# 28. PR #40 review: task output must not be classified as CLI quota exhaustion
for engine in claude codex; do
  MOCK_MODE=task_context_token_limit run_case "$engine task context token limit is not quota" 1 "$DISPATCH" "$engine" "$PROMPT_FILE" "$WORKDIR"
  assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "$engine task context token limit"
  assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "$engine task context token limit"

  MOCK_MODE=task_upstream_429 run_case "$engine task upstream 429 is not quota" 1 "$DISPATCH" "$engine" "$PROMPT_FILE" "$WORKDIR"
  assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "$engine task upstream 429"
  assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "$engine task upstream 429"
done

# 29. CLI-attributable 429 headers still map to exit 75
MOCK_MODE=api_error_429_rate_limit run_case "claude API Error 429 rate_limit_error" 75 "$DISPATCH" claude "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=QUOTA_EXHAUSTED" "claude API Error 429 rate_limit_error"

MOCK_MODE=api_error_429_bare run_case "claude bare API Error 429" 75 "$DISPATCH" claude "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=QUOTA_EXHAUSTED" "claude bare API Error 429"

MOCK_MODE=quota_retry_limit_429 run_case "codex ERROR exceeded retry limit last status 429" 75 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=QUOTA_EXHAUSTED" "codex ERROR exceeded retry limit last status 429"

# 30. PR #40 review: an unreadable prompt must fail fast, never hang on the FIFOs.
# run_with_deadline <seconds> <cmd...>: runs cmd; kills it and returns 124 on
# timeout (portable to macOS Bash 3.2, which ships no `timeout`).
run_with_deadline() {
  local deadline="$1"
  shift
  "$@" &
  local pid=$!
  local waited=0
  while kill -0 "$pid" 2>/dev/null; do
    if [ "$waited" -ge $((deadline * 10)) ]; then
      pkill -P "$pid" 2>/dev/null || true
      kill "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
      echo "[test] command exceeded ${deadline}s deadline" >&2
      return 124
    fi
    sleep 0.1
    waited=$((waited + 1))
  done
  wait "$pid"
}

UNREADABLE_PROMPT="$TMP_DIR/unreadable-prompt.txt"
printf 'secret prompt\n' > "$UNREADABLE_PROMPT"
chmod 000 "$UNREADABLE_PROMPT"
if [ -r "$UNREADABLE_PROMPT" ]; then
  echo "SKIP [unreadable prompt]: this user can read mode-000 files (e.g. root)"
else
  for engine in claude codex; do
    run_case "$engine unreadable prompt fails fast" 1 run_with_deadline 10 "$DISPATCH" "$engine" "$UNREADABLE_PROMPT" "$WORKDIR"
    assert_contains "$LAST_OUTPUT" "prompt file not readable" "$engine unreadable prompt"
    assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "$engine unreadable prompt"
  done
fi
chmod 600 "$UNREADABLE_PROMPT"

# 31. PR #40 review: the cleanup trap is installed before the first temp allocation
SHIM_DIR="$TMP_DIR/shim"
LEAK_TMP="$TMP_DIR/leak-tmp"
mkdir -p "$SHIM_DIR" "$LEAK_TMP"
REAL_MKTEMP="$(command -v mktemp)"
{
  echo '#!/usr/bin/env bash'
  echo "count_file='$TMP_DIR/mktemp-count'"
  echo 'n=$(( $(cat "$count_file" 2>/dev/null || echo 0) + 1 ))'
  echo 'echo "$n" > "$count_file"'
  echo 'if [ "$n" -eq 2 ]; then echo "mktemp: simulated failure" >&2; exit 1; fi'
  echo "exec '$REAL_MKTEMP' \"\$@\""
} > "$SHIM_DIR/mktemp"
chmod +x "$SHIM_DIR/mktemp"
MOCK_MODE=ok run_case "claude mktemp failure leaves no temp files" 1 env PATH="$SHIM_DIR:$PATH" TMPDIR="$LEAK_TMP" "$DISPATCH" claude "$PROMPT_FILE" "$WORKDIR"
LEFTOVER="$(ls -A "$LEAK_TMP")"
if [ -n "$LEFTOVER" ]; then
  echo "FAIL [mktemp failure cleanup]: leftover temp entries: $LEFTOVER" >&2
  exit 1
fi
rm -f "$TMP_DIR/mktemp-count" "$SHIM_DIR/mktemp"

# 32. PR #40 review: a failed output capture is never reported as OK or quota
{
  echo '#!/usr/bin/env bash'
  echo 'cat >/dev/null'
  echo 'echo "tee: simulated write failure" >&2'
  echo 'exit 1'
} > "$SHIM_DIR/tee"
chmod +x "$SHIM_DIR/tee"
MOCK_MODE=ok run_case "claude success with failed capture is FAILED" 1 env PATH="$SHIM_DIR:$PATH" "$DISPATCH" claude "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "output capture failed" "claude success with failed capture"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "claude success with failed capture"

MOCK_MODE=quota run_case "codex quota with failed capture is not fallback" 1 env PATH="$SHIM_DIR:$PATH" "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "output capture failed" "codex quota with failed capture"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex quota with failed capture"
rm -f "$SHIM_DIR/tee"

# 33. PR #40 review: mixed streams and multiline diagnostics
MOCK_MODE=stdout_quota_stderr_warning run_case "claude stdout quota + benign stderr warning" 75 "$DISPATCH" claude "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=QUOTA_EXHAUSTED" "claude stdout quota + benign stderr warning"

MOCK_MODE=stdout_quota_stderr_denied run_case "claude stdout quota + stderr sandbox denied" 1 "$DISPATCH" claude "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "claude stdout quota + stderr sandbox denied"

MOCK_MODE=quota_unindented_hint run_case "codex quota + unindented retry hint" 75 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=QUOTA_EXHAUSTED" "codex quota + unindented retry hint"

MOCK_MODE=auth_401_then_help run_case "claude 401 Unauthorized + help line" 76 "$DISPATCH" claude "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=AUTH_REQUIRED" "claude 401 Unauthorized + help line"

MOCK_MODE=login_mention_init_error run_case "codex incidental login mention is not auth" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=FAILED" "codex incidental login mention is not auth"

# 34. PR #40 re-review (0a96772): quota needs the selected CLI's own diagnostic
for engine in claude codex; do
  MOCK_MODE=task_upstream_quota_exceeded run_case "$engine task upstream quota exceeded is not quota" 1 "$DISPATCH" "$engine" "$PROMPT_FILE" "$WORKDIR"
  assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "$engine task upstream quota exceeded"

  MOCK_MODE=quota_hint_with_denial run_case "$engine denial inside retry hint vetoes quota" 1 "$DISPATCH" "$engine" "$PROMPT_FILE" "$WORKDIR"
  assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "$engine denial inside retry hint"
done

MOCK_MODE=cmd_output_rate_limit_benign_warn run_case "codex rate_limit_exceeded in command output is not quota" 1 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex rate_limit_exceeded in command output"

MOCK_MODE=quota_exceeded_header run_case "codex ERROR Quota exceeded header" 75 "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=QUOTA_EXHAUSTED" "codex ERROR Quota exceeded header"

# 35. PR #40 re-review (0a96772): auth is resolved before any quota path
MOCK_MODE=stdout_quota_stderr_bare_401 run_case "claude stdout quota + bare 401 on stderr is auth" 76 "$DISPATCH" claude "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "STATUS=AUTH_REQUIRED" "claude stdout quota + bare 401 on stderr"

echo "All $PASS_COUNT dispatch-agent tests passed."
