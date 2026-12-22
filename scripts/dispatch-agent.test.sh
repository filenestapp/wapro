#!/usr/bin/env bash
set -euo pipefail

# Tests for scripts/dispatch-agent.sh. The mock CLIs emit the same structured
# event streams as the real ones (claude --output-format stream-json,
# codex exec --json), so every case checks that only the CLI's own final error
# event can establish handoff eligibility (exit 75).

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
init='{"type":"system","subtype":"init","session_id":"s1","model":"mock"}'
ev() { printf '%s\n' "$@"; }
# A tool call whose output is task text that merely mentions limits/errors.
task_tool() {
  ev '{"type":"assistant","parent_tool_use_id":null,"message":{"content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"npm test"}}]}}'
  ev "{\"type\":\"user\",\"parent_tool_use_id\":null,\"message\":{\"content\":[{\"type\":\"tool_result\",\"tool_use_id\":\"t1\",\"content\":\"$1\"}]}}"
}
case "${MOCK_MODE:-ok}" in
  ok)
    stdin_payload="$(cat)"
    ev "$init"
    ev "{\"type\":\"result\",\"subtype\":\"success\",\"is_error\":false,\"result\":\"claude mock ok (cwd=$(pwd), args=$*, stdin=$stdin_payload)\"}"
    exit 0 ;;
  ok_text_mentions_quota)
    ev "$init"
    ev '{"type":"result","subtype":"success","is_error":false,"result":"API Error: 429. You have hit your limit. Fixed the retry handler for rate_limit_exceeded."}'
    exit 0 ;;
  exit0_is_error_429)
    ev "$init"
    ev '{"type":"result","subtype":"success","is_error":true,"api_error_status":429,"result":"API Error: 429 rate_limit_error"}'
    exit 0 ;;
  exit0_no_result)
    ev "$init"
    exit 0 ;;
  quota_api_429)
    ev "$init"
    ev '{"type":"result","subtype":"success","is_error":true,"api_error_status":429,"result":"API Error: 429 {\"type\":\"error\",\"error\":{\"type\":\"rate_limit_error\"}}"}'
    exit 1 ;;
  quota_api_429_stderr_warning)
    ev "$init"
    echo "Warning: settings file uses a deprecated key" >&2
    ev '{"type":"result","subtype":"success","is_error":true,"api_error_status":429,"result":"API Error: 429"}'
    exit 1 ;;
  quota_category)
    ev "$init"
    ev '{"type":"assistant","parent_tool_use_id":null,"error":"rate_limit","message":{"content":[{"type":"text","text":"API Error"}]}}'
    ev '{"type":"result","subtype":"success","is_error":true,"result":"API Error"}'
    exit 1 ;;
  quota_billing_category)
    ev "$init"
    ev '{"type":"assistant","parent_tool_use_id":null,"error":"billing_error","message":{"content":[{"type":"text","text":"Credit balance is too low"}]}}'
    ev '{"type":"result","subtype":"success","is_error":true,"result":"Credit balance is too low"}'
    exit 1 ;;
  quota_limit_notice)
    ev "$init"
    ev '{"type":"result","subtype":"success","is_error":true,"result":"You'"'"'ve hit your limit · resets 2pm"}'
    exit 1 ;;
  quota_notice_with_retry_hint)
    ev "$init"
    ev '{"type":"result","subtype":"success","is_error":true,"result":"You'"'"'ve hit your usage limit.\nTry again in 2 hours."}'
    exit 1 ;;
  task_output_quota_words)
    ev "$init"
    task_tool 'Error: context token limit exceeded\nError: upstream application returned status 429\nError: upstream application quota exceeded\nError: 429 Too Many Requests from the upstream application\n{\"error\":\"rate_limit_exceeded\"}'
    ev '{"type":"result","subtype":"success","is_error":false,"result":"Tests failed; see output."}'
    exit 1 ;;
  task_output_quota_then_crash)
    ev "$init"
    task_tool 'You have hit your limit · resets 2pm\nHTTP 429\nrate_limit_exceeded'
    echo "unexpected runtime failure" >&2
    exit 1 ;;
  subagent_rate_limit_text)
    ev "$init"
    ev '{"type":"assistant","parent_tool_use_id":"t9","error":"rate_limit","message":{"content":[]}}'
    ev '{"type":"result","subtype":"error_during_execution","is_error":true,"errors":["tool crashed"]}'
    exit 1 ;;
  nested_tool_input_status)
    ev "$init"
    ev '{"type":"result","subtype":"error_during_execution","is_error":true,"errors":["sandbox denied"],"permission_denials":[{"tool_name":"Bash","tool_use_id":"t1","tool_input":{"api_error_status":429,"error":"rate_limit"}}]}'
    exit 1 ;;
  server_error_529)
    ev "$init"
    ev '{"type":"result","subtype":"success","is_error":true,"api_error_status":529,"result":"API Error: 529 Overloaded"}'
    exit 1 ;;
  max_turns)
    ev "$init"
    ev '{"type":"result","subtype":"error_max_turns","is_error":true,"errors":["Reached maximum number of turns"]}'
    exit 1 ;;
  auth_api_401)
    ev "$init"
    ev '{"type":"result","subtype":"success","is_error":true,"api_error_status":401,"result":"API Error: 401 Unauthorized"}'
    exit 1 ;;
  auth_not_logged_in)
    ev '{"type":"result","subtype":"success","is_error":true,"result":"Not logged in · Please run /login"}'
    exit 1 ;;
  auth_category)
    ev "$init"
    ev '{"type":"assistant","parent_tool_use_id":null,"error":"authentication_failed","message":{"content":[]}}'
    ev '{"type":"result","subtype":"success","is_error":true,"result":"Invalid API key"}'
    exit 1 ;;
  auth_stderr_401_help)
    printf '401 Unauthorized\nRun claude --help for usage\n' >&2
    exit 1 ;;
  quota_result_stderr_401)
    ev "$init"
    printf '401 Unauthorized\nRun claude --help for usage\n' >&2
    ev '{"type":"result","subtype":"success","is_error":true,"api_error_status":429,"result":"API Error: 429"}'
    exit 1 ;;
  model_name_quota_probe)
    ev "$init"
    ev '{"type":"result","subtype":"success","is_error":true,"result":"API Error: 400 {\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"message\":\"model: quota-probe not found\"}}"}'
    exit 1 ;;
  requested_429_tokens)
    ev "$init"
    ev '{"type":"result","subtype":"success","is_error":true,"api_error_status":400,"result":"API Error: 400 prompt is too long: Requested 429 tokens over the limit"}'
    exit 1 ;;
  requested_429_tokens_no_status)
    ev "$init"
    ev '{"type":"result","subtype":"success","is_error":true,"result":"API Error: 400 prompt is too long: Requested 429 tokens over the limit"}'
    exit 1 ;;
  notice_with_sandbox_denied)
    ev "$init"
    ev '{"type":"result","subtype":"success","is_error":true,"result":"You'"'"'ve hit your usage limit.\nPlease try again after fixing the sandbox denied error."}'
    exit 1 ;;
  notice_with_enoent)
    ev "$init"
    ev '{"type":"result","subtype":"success","is_error":true,"result":"You'"'"'ve hit your usage limit.\nENOENT: no such file or directory"}'
    exit 1 ;;
  rate_limit_event_then_enoent)
    ev "$init"
    ev '{"type":"assistant","parent_tool_use_id":null,"error":"rate_limit","message":{"content":[]}}'
    ev '{"type":"result","subtype":"error_during_execution","is_error":true,"errors":["ENOENT: no such file or directory, open /tmp/x"]}'
    exit 1 ;;
  api_400_quotes_429)
    ev "$init"
    ev '{"type":"result","subtype":"success","is_error":true,"result":"API Error: 400 {\"error\":{\"message\":\"downstream unexpected status 429 Too Many Requests\",\"code\":\"rate_limit_exceeded\"}}"}'
    exit 1 ;;
  runtime_errors_limit_notice)
    ev "$init"
    ev '{"type":"result","subtype":"error_during_execution","is_error":true,"errors":["You'"'"'ve hit your limit · resets 2pm"]}'
    exit 1 ;;
  api_error_401_help_no_events)
    printf 'API Error: 401 Unauthorized\nRun claude --help for usage\n' >&2
    exit 1 ;;
  stderr_quota_only)
    echo "You've hit your limit · resets 2pm" >&2
    exit 1 ;;
  exit75_nonquota)
    echo "unexpected internal error without quota" >&2
    exit 75 ;;
  exit76_nonauth)
    echo "unexpected error with code 76" >&2
    exit 76 ;;
  *)
    echo "unexpected runtime failure" >&2
    exit 1 ;;
esac
EOF

cat > "$MOCK_CODEX" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
ev() { printf '%s\n' "$@"; }
start() { ev '{"type":"thread.started","thread_id":"th1"}' '{"type":"turn.started"}'; }
# A command whose aggregated_output is task text.
cmd() {
  ev "{\"type\":\"item.completed\",\"item\":{\"id\":\"i1\",\"type\":\"command_execution\",\"command\":\"npm test\",\"aggregated_output\":\"$1\",\"exit_code\":1,\"status\":\"failed\"}}"
}
failed() { ev "{\"type\":\"turn.failed\",\"error\":{\"message\":\"$1\"}}"; }
case "${MOCK_MODE:-ok}" in
  ok)
    cat >/dev/null
    start
    ev "{\"type\":\"item.completed\",\"item\":{\"id\":\"i2\",\"type\":\"agent_message\",\"text\":\"codex mock ok (args=$*)\"}}"
    ev '{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}'
    exit 0 ;;
  ok_message_mentions_quota)
    start
    cmd 'ERROR: You have hit your usage limit\nHTTP 429'
    ev '{"type":"item.completed","item":{"id":"i2","type":"agent_message","text":"Rate limit exceeded handling is fixed."}}'
    ev '{"type":"turn.completed","usage":{}}'
    exit 0 ;;
  quota_usage_limit)
    start
    failed "You've hit your usage limit. Upgrade to Pro or try again in 2 hours."
    exit 1 ;;
  quota_usage_limit_multiline)
    start
    failed "You've hit your usage limit.\\nTry again in 2 hours."
    exit 1 ;;
  quota_retry_429)
    start
    failed 'exceeded retry limit, last status: 429 Too Many Requests'
    exit 1 ;;
  quota_unexpected_status_429)
    start
    failed 'unexpected status 429 Too Many Requests: {\"error\":{\"type\":\"insufficient_quota\"}}'
    exit 1 ;;
  quota_error_event_only)
    start
    ev '{"type":"error","message":"Quota exceeded. Check your plan and billing details."}'
    exit 1 ;;
  quota_after_reconnects)
    start
    ev '{"type":"error","message":"Reconnecting... 1/5 (stream disconnected before completion)"}'
    failed 'exceeded retry limit, last status: 429 Too Many Requests'
    exit 1 ;;
  quota_stderr_warning)
    start
    echo "WARN codex_core: config key is deprecated" >&2
    failed "You've hit your usage limit."
    exit 1 ;;
  cmd_401_then_cli_429)
    start
    cmd '401 Unauthorized\nintegration check failed'
    failed 'exceeded retry limit, last status: 429 Too Many Requests'
    exit 1 ;;
  cmd_quota_words_then_nonquota_failure)
    start
    cmd 'Error: context token limit exceeded\nError: upstream application returned status 429\nError: upstream application quota exceeded\nError: 429 Too Many Requests from the upstream application\n{\"error\":\"rate_limit_exceeded\"}'
    failed 'stream disconnected before completion: connection reset'
    exit 1 ;;
  cmd_rate_limit_benign_warn)
    start
    cmd 'error: rate_limit_exceeded'
    echo "Warning: config key is deprecated" >&2
    exit 1 ;;
  turn_failed_sandbox_denied)
    start
    cmd 'ENOENT: no such file or directory'
    failed 'sandbox denied: please try again after fixing the sandbox configuration'
    exit 1 ;;
  quota_with_enoent_stderr)
    start
    echo "ENOENT: no such file or directory" >&2
    failed "You've hit your usage limit."
    exit 1 ;;
  auth_401)
    start
    failed 'unexpected status 401 Unauthorized: Missing bearer or basic authentication in header'
    exit 1 ;;
  auth_stderr_not_logged_in)
    echo 'Not logged in. Run `codex login` to continue.' >&2
    exit 1 ;;
  login_mention_init_error)
    echo "Error: failed to initialize local config (codex login succeeded earlier)" >&2
    exit 1 ;;
  stderr_quota_only)
    echo "ERROR: You've hit your usage limit" >&2
    exit 1 ;;
  real_fail_quota_probe_model)
    ev '{"type":"item.completed","item":{"id":"item_0","type":"error","severity":"warning","message":"Model metadata for quota-probe not found; defaulting to fallback metadata."}}'
    start
    ev '{"type":"error","message":"{\"type\":\"error\",\"status\":400,\"error\":{\"type\":\"invalid_request_error\",\"message\":\"The quota-probe model is not supported when using Codex with a ChatGPT account.\"}}"}'
    failed '{\"type\":\"error\",\"status\":400,\"error\":{\"type\":\"invalid_request_error\",\"message\":\"The quota-probe model is not supported when using Codex with a ChatGPT account.\"}}'
    exit 1 ;;
  requested_429_tokens)
    start
    failed 'unexpected status 400 Bad Request: Requested 429 tokens exceeds the context window'
    exit 1 ;;
  quota_with_sandbox_denied)
    start
    failed "You've hit your usage limit.\\nPlease try again after fixing the sandbox denied error."
    exit 1 ;;
  quota_with_enoent)
    start
    failed "You've hit your usage limit.\\nENOENT: no such file or directory"
    exit 1 ;;
  mcp_auth_warn_then_429)
    echo "2026-12-17T06:20:00.000Z  WARN codex_mcp_startup: MCP client for openseo failed to start: authentication required" >&2
    ev '{"type":"item.completed","item":{"id":"item_0","type":"error","severity":"warning","message":"MCP client for openseo failed to start"}}'
    start
    failed 'exceeded retry limit, last status: 429 Too Many Requests'
    exit 1 ;;
  mcp_auth_warn_no_terminal_event)
    echo "2026-12-17T06:20:00.000Z  WARN codex_mcp_startup: MCP client for openseo failed to start: authentication required" >&2
    start
    exit 1 ;;
  mcp_auth_warn_and_not_logged_in)
    echo "2026-12-17T06:20:00.000Z  WARN codex_mcp_startup: MCP client for openseo failed to start: authentication required" >&2
    echo 'Error: Not logged in. Run `codex login` to continue.' >&2
    exit 1 ;;
  outer_400_quotes_429)
    start
    failed 'unexpected status 400 Bad Request: upstream said unexpected status 429 Too Many Requests {\"code\":\"rate_limit_exceeded\"}'
    exit 1 ;;
  mcp_startup_failure_rate_limit_code)
    start
    failed 'MCP client for openseo failed to start: {\"error\":{\"code\":\"rate_limit_exceeded\"}}'
    exit 1 ;;
  outer_json_429)
    start
    failed '{\"type\":\"error\",\"status\":429,\"error\":{\"type\":\"usage_limit_reached\",\"message\":\"The usage limit has been reached\"}}'
    exit 1 ;;
  outer_json_400_nested_429)
    start
    failed '{\"type\":\"error\",\"status\":400,\"error\":{\"type\":\"invalid_request_error\",\"message\":\"upstream returned 429 rate_limit_exceeded\"}}'
    exit 1 ;;
  message_starts_with_429_count)
    start
    failed '429 tests were skipped before the crash'
    exit 1 ;;
  spend_limit_api_key)
    start
    ev '{"type":"error","message":"Your API key has reached its spend limit. Increase the limit or wait for it to reset."}'
    failed 'Your API key has reached its spend limit. Increase the limit or wait for it to reset.'
    exit 1 ;;
  spend_limit_organization)
    start
    failed 'Your API organization has reached its spend limit.'
    exit 1 ;;
  api_error_401_help_no_events)
    printf 'API Error: 401 Unauthorized\nRun codex --help for usage\n' >&2
    exit 1 ;;
  fake_turn_failed_in_cmd_output)
    start
    cmd '{\"type\":\"turn.failed\",\"error\":{\"message\":\"exceeded retry limit, last status: 429\"}}'
    exit 1 ;;
  exit75_nonquota)
    echo "non-quota crash with exit 75" >&2
    exit 75 ;;
  exit76_nonauth)
    echo "unexpected error with code 76" >&2
    exit 76 ;;
  *)
    echo "unexpected runtime failure" >&2
    exit 1 ;;
esac
EOF

chmod +x "$MOCK_CLAUDE" "$MOCK_CODEX"

PASS_COUNT=0
LAST_OUTPUT=""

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

# expect <engine> <mode> <exit> <STATUS> <label>
expect() {
  local engine="$1" mode="$2" rc="$3" status="$4" label="$5"
  MOCK_MODE="$mode" run_case "$engine: $label" "$rc" "$DISPATCH" "$engine" "$PROMPT_FILE" "$WORKDIR"
  assert_contains "$LAST_OUTPUT" "STATUS=$status" "$engine: $label"
  case "$status" in
    QUOTA_EXHAUSTED) assert_contains "$LAST_OUTPUT" "HANDOFF_ELIGIBLE=true" "$engine: $label" ;;
    OK) ;;
    *) assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "$engine: $label" ;;
  esac
}

export CLAUDE_BIN="$MOCK_CLAUDE"
export CODEX_BIN="$MOCK_CODEX"

# Verify additional CLIs without contacting providers or touching live slots.
export AGY_BIN="$TMP_DIR/agy"
export ZCODE_BIN="$TMP_DIR/zcode"
cat > "$AGY_BIN" <<'MOCK'
#!/usr/bin/env bash
set -eu
[[ "$*" == *"--output-format json --print="* && "$(cat)" == "Test prompt payload" ]]
case "$MOCK_MODE" in
  ok) echo '{"status":"SUCCESS","response":"Individual quota reached."}' ;;
  quota) echo '{"status":"ERROR","finished_reason":"error","error":"Individual quota reached. Please upgrade your subscription to increase your limits."}'; exit 3 ;;
  auth) echo '{"status":"ERROR","finished_reason":"error","error":"Not logged in"}'; exit 1 ;;
  crash) echo 'Individual quota reached.' >&2; exit 75 ;;
  *) echo '{"status":"ERROR","finished_reason":"error","error":"provider mentioned Individual quota reached."}'; exit 1 ;;
esac
MOCK
cat > "$ZCODE_BIN" <<'MOCK'
#!/usr/bin/env bash
set -eu
[[ "$*" == *"--mode plan --json"* && "$6" == "--attach" && "$(cat "$7")" == "Test prompt payload" ]]
case "$MOCK_MODE" in
  ok) printf '{\n"turnId":"test","projection":{"status":"idle"},"response":"429 quota exceeded"\n}\n' ;;
  error) echo '{"status":"ERROR","error":"quota exceeded","response":"partial"}'; exit 76 ;;
  *) echo '{}' ;;
esac
MOCK
chmod +x "$AGY_BIN" "$ZCODE_BIN"
expect agy ok 0 OK "quota text in response ignored"
expect agy quota 75 QUOTA_EXHAUSTED "individual quota exhausted"
expect agy auth 76 AUTH_REQUIRED "login failure"
expect agy crash 1 FAILED "raw 75 cannot authorize takeover"
expect agy other 1 FAILED "embedded quota text ignored"
expect zcode ok 0 OK "multiline JSON success"
expect zcode error 1 FAILED "opaque error with reserved exit"
expect zcode empty 1 FAILED "empty completion rejected"

# 1. --dry-run shows the structured-output command lines
run_case "dry-run claude" 0 "$DISPATCH" --dry-run claude "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "DRY_RUN ENGINE=claude-cli" "dry-run claude"
assert_contains "$LAST_OUTPUT" "--output-format stream-json --verbose" "dry-run claude"

run_case "dry-run codex" 0 "$DISPATCH" --dry-run codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "DRY_RUN ENGINE=codex-cli" "dry-run codex"
assert_contains "$LAST_OUTPUT" "exec --json" "dry-run codex"

# 2. success
expect claude ok 0 OK "success"
assert_contains "$LAST_OUTPUT" "stdin=Test prompt payload" "claude success final message"
expect codex ok 0 OK "success"
assert_contains "$LAST_OUTPUT" "codex mock ok" "codex success final message"
expect claude ok_text_mentions_quota 0 OK "final answer mentioning 429/limits is still success"
expect codex ok_message_mentions_quota 0 OK "agent message and command output mentioning quota is still success"

# 3. relative prompt and workdir are canonicalized
CANON_TMP="$(cd "$TMP_DIR" && pwd)"
ORIG_PWD="$(pwd)"
cd "$TMP_DIR"
MOCK_MODE=ok run_case "claude relative paths" 0 "$DISPATCH" claude prompt.txt workdir
assert_contains "$LAST_OUTPUT" "STATUS=OK ENGINE=claude-cli" "claude relative paths"
assert_contains "$LAST_OUTPUT" "cwd=$CANON_TMP/workdir" "claude relative paths"
run_case "dry-run claude relative paths" 0 "$DISPATCH" --dry-run claude prompt.txt workdir
assert_contains "$LAST_OUTPUT" "WORKDIR=$CANON_TMP/workdir" "dry-run claude relative workdir"
assert_contains "$LAST_OUTPUT" "PROMPT=$CANON_TMP/prompt.txt" "dry-run claude relative prompt"
cd "$ORIG_PWD"

# 4. genuine quota exhaustion reported by the CLI itself -> 75
expect claude quota_api_429 75 QUOTA_EXHAUSTED "result api_error_status=429"
expect claude exit0_is_error_429 75 QUOTA_EXHAUSTED "exit 0 with is_error result and status 429"
expect claude quota_api_429_stderr_warning 75 QUOTA_EXHAUSTED "status 429 plus benign stderr warning"
expect claude quota_category 75 QUOTA_EXHAUSTED "assistant error=rate_limit"
expect claude quota_billing_category 75 QUOTA_EXHAUSTED "assistant error=billing_error"
expect claude quota_limit_notice 75 QUOTA_EXHAUSTED "error result with limit notice"
expect claude quota_notice_with_retry_hint 75 QUOTA_EXHAUSTED "limit notice followed by retry hint"
expect codex quota_usage_limit 75 QUOTA_EXHAUSTED "turn.failed usage limit"
expect codex quota_usage_limit_multiline 75 QUOTA_EXHAUSTED "turn.failed usage limit with retry hint line"
expect codex quota_retry_429 75 QUOTA_EXHAUSTED "turn.failed retry limit 429"
expect codex quota_unexpected_status_429 75 QUOTA_EXHAUSTED "turn.failed unexpected status 429"
expect codex quota_error_event_only 75 QUOTA_EXHAUSTED "top-level error event quota exceeded"
expect codex quota_after_reconnects 75 QUOTA_EXHAUSTED "reconnect errors then turn.failed 429"
expect codex quota_stderr_warning 75 QUOTA_EXHAUSTED "turn.failed quota plus benign stderr warning"
expect codex quota_with_enoent_stderr 75 QUOTA_EXHAUSTED "turn.failed quota is authoritative over stderr noise"

# 5. task / command output never authorizes fallback (all three review rounds)
expect claude task_output_quota_words 1 FAILED "tool output with context/upstream 429/quota text"
expect claude task_output_quota_then_crash 1 FAILED "tool output with limit notice, then crash without result"
expect claude ok_text_mentions_quota 0 OK "model text mentioning limits"
expect claude nested_tool_input_status 1 FAILED "status/error keys nested in permission_denials tool_input"
expect claude subagent_rate_limit_text 1 FAILED "subagent rate_limit does not override main error result"
expect codex cmd_quota_words_then_nonquota_failure 1 FAILED "command output with context/upstream 429/quota text"
expect codex cmd_rate_limit_benign_warn 1 FAILED "rate_limit_exceeded in aggregated_output plus benign warning"
expect codex turn_failed_sandbox_denied 1 FAILED "turn.failed sandbox denied with try-again wording"
expect codex fake_turn_failed_in_cmd_output 1 FAILED "turn.failed JSON printed inside command output"

# 6. CLI stderr before any session event can mean auth, never quota
expect claude stderr_quota_only 1 FAILED "stderr limit notice without result event"
expect codex stderr_quota_only 1 FAILED "stderr usage limit without events"

# 7. authentication failures -> 76, resolved before quota
expect claude auth_api_401 76 AUTH_REQUIRED "result api_error_status=401"
expect claude auth_not_logged_in 76 AUTH_REQUIRED "error result Not logged in"
expect claude auth_category 76 AUTH_REQUIRED "assistant error=authentication_failed"
expect claude auth_stderr_401_help 76 AUTH_REQUIRED "bare 401 Unauthorized + help line on stderr"
expect claude quota_result_stderr_401 75 QUOTA_EXHAUSTED "structured provider 429 is authoritative over stderr text"
expect codex auth_401 76 AUTH_REQUIRED "turn.failed 401 Unauthorized"
expect codex auth_stderr_not_logged_in 76 AUTH_REQUIRED "stderr Not logged in before session"
expect codex cmd_401_then_cli_429 75 QUOTA_EXHAUSTED "command output 401 does not override CLI 429"
expect codex login_mention_init_error 1 FAILED "incidental 'codex login succeeded' is not auth"

# 8. other failures, and exit 75/76 from the child are remapped to 1
expect claude exit0_no_result 1 FAILED "exit 0 without a result event"
expect claude server_error_529 1 FAILED "status 529 is not quota"
expect claude max_turns 1 FAILED "error_max_turns"
expect claude fail 1 FAILED "crash without events"
expect codex fail 1 FAILED "crash without events"
expect claude exit75_nonquota 1 FAILED "non-quota exit 75 remapped"
expect codex exit75_nonquota 1 FAILED "non-quota exit 75 remapped"
expect claude exit76_nonauth 1 FAILED "non-auth exit 76 remapped"
expect codex exit76_nonauth 1 FAILED "non-auth exit 76 remapped"

# 13. Codex review round 4: only explicit codes / fixed CLI diagnostics count
expect claude model_name_quota_probe 1 FAILED "model named quota-probe in an error result"
expect claude requested_429_tokens 1 FAILED "status 400 with Requested 429 tokens"
expect claude requested_429_tokens_no_status 1 FAILED "Requested 429 tokens without a status"
expect claude notice_with_sandbox_denied 1 FAILED "limit notice plus sandbox denied in the same error"
expect claude notice_with_enoent 1 FAILED "limit notice plus ENOENT in the same error"
expect codex real_fail_quota_probe_model 1 FAILED "real failure shape (warning item, error, turn.failed) with quota-probe model"
expect codex requested_429_tokens 1 FAILED "status 400 with Requested 429 tokens"
expect codex quota_with_sandbox_denied 1 FAILED "usage limit plus sandbox denied in turn.failed"
expect codex quota_with_enoent 1 FAILED "usage limit plus ENOENT in turn.failed"

# 14. Codex review round 4: MCP startup warnings are not the CLI login state
expect codex mcp_auth_warn_then_429 75 QUOTA_EXHAUSTED "MCP auth WARN does not mask provider 429"
expect codex mcp_auth_warn_no_terminal_event 1 FAILED "MCP auth WARN alone is not AUTH_REQUIRED"
expect codex mcp_auth_warn_and_not_logged_in 76 AUTH_REQUIRED "real Not logged in still detected next to MCP WARN"

# 15. Codex review round 5: the outer status and the final result decide
expect codex outer_400_quotes_429 1 FAILED "outer 400 quoting a downstream 429"
expect codex mcp_startup_failure_rate_limit_code 1 FAILED "MCP startup failure quoting rate_limit_exceeded"
expect codex outer_json_429 75 QUOTA_EXHAUSTED "outer JSON error status 429"
expect codex outer_json_400_nested_429 1 FAILED "outer JSON status 400 with nested 429 text"
expect codex message_starts_with_429_count 1 FAILED "message that starts with the number 429"
expect claude rate_limit_event_then_enoent 1 FAILED "earlier rate_limit event, final runtime ENOENT"
expect claude api_400_quotes_429 1 FAILED "API Error 400 quoting a downstream 429"
expect claude runtime_errors_limit_notice 75 QUOTA_EXHAUSTED "runtime errors that are the limit notice"

# 16. Codex review round 6: API spend limit, API-prefixed 401 before any event
expect codex spend_limit_api_key 75 QUOTA_EXHAUSTED "API key spend limit reached"
expect codex spend_limit_organization 75 QUOTA_EXHAUSTED "API organization spend limit reached"
expect claude api_error_401_help_no_events 76 AUTH_REQUIRED "API Error 401 + help on stderr, no events"
expect codex api_error_401_help_no_events 76 AUTH_REQUIRED "API Error 401 + help on stderr, no events"

# 9. without a JSON parser nothing is classified as quota
NO_PY="$TMP_DIR/no-python"
printf '#!/usr/bin/env bash\nexit 1\n' > "$NO_PY"
chmod +x "$NO_PY"
MOCK_MODE=quota_api_429 run_case "claude quota without python3 fails closed" 1 env DISPATCH_PYTHON="$NO_PY" "$DISPATCH" claude "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "claude quota without python3"

# 10. an unreadable prompt fails fast instead of hanging on the FIFOs.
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

# 11. the cleanup trap is installed before the first temp allocation
SHIM_DIR="$TMP_DIR/shim"
LEAK_TMP="$TMP_DIR/leak-tmp"
mkdir -p "$SHIM_DIR" "$LEAK_TMP"
REAL_MKTEMP="$(command -v mktemp)"
# This shim expands its own variables at execution time.
# shellcheck disable=SC2016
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

# 12. a failed output capture is never reported as OK or quota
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
MOCK_MODE=quota_usage_limit run_case "codex quota with failed capture is not fallback" 1 env PATH="$SHIM_DIR:$PATH" "$DISPATCH" codex "$PROMPT_FILE" "$WORKDIR"
assert_contains "$LAST_OUTPUT" "output capture failed" "codex quota with failed capture"
assert_contains "$LAST_OUTPUT" "FALLBACK_ALLOWED=false" "codex quota with failed capture"
rm -f "$SHIM_DIR/tee"

# Six actual wrapper processes, mock providers and an isolated worktree pool.
# Each mock waits at a barrier so a sequential implementation cannot pass.
fixture="$TMP_DIR/pool/wapro-commercial"
mkdir -p "$fixture/scripts" "$TMP_DIR/barrier"
cp "$DISPATCH" "$ROOT_DIR/scripts/worktree-pool.sh" "$fixture/scripts/"
git -C "$fixture" init -q
git -C "$fixture" symbolic-ref HEAD refs/heads/main
git -C "$fixture" config user.name fixture
git -C "$fixture" config user.email fixture@example.invalid
git -C "$fixture" add scripts
tree="$(git -C "$fixture" write-tree)"
base="$(git -C "$fixture" commit-tree "$tree" -m fixture)"
git -C "$fixture" update-ref refs/heads/main "$base"
pool="$fixture/scripts/worktree-pool.sh"
writer="$fixture/scripts/dispatch-agent.sh"
"$pool" init >/dev/null
run_case "refuse primary checkout writes" 1 "$writer" --write main 1 "$PROMPT_FILE"
assert_contains "$LAST_OUTPUT" "unknown slot" "primary checkout is not a slot"
run_case "refuse agy writes without an Issue branch" 1 "$writer" --write agy 1 "$PROMPT_FILE"
run_case "refuse detached writes" 1 "$writer" --write codex-2 1 "$PROMPT_FILE"
run_case "refuse unknown slot" 1 "$writer" --write codex-4 1 "$PROMPT_FILE"
run_case "refuse invalid Issue" 1 "$writer" --write codex-2 '1.*' "$PROMPT_FILE"
slots=(agy claude codex codex-2 codex-3 zcode)
for i in "${!slots[@]}"; do
  "$pool" start "${slots[$i]}" "$((i+1))" independent >/dev/null
done
run_case "refuse unrelated Issue" 1 "$writer" --write codex-1 4 "$PROMPT_FILE"
run_case "explicit ZCode writer" 0 "$writer" --dry-run --write zcode 6 "$PROMPT_FILE"
assert_contains "$LAST_OUTPUT" "--mode edit" "ZCode writer mode"
run_case "default ZCode review" 0 "$writer" --dry-run zcode "$PROMPT_FILE"
assert_contains "$LAST_OUTPUT" "--mode plan" "ZCode review mode"
AGY_BIN=/bin/echo run_case "default agy directory" 0 "$writer" --dry-run agy "$PROMPT_FILE"
assert_contains "$LAST_OUTPUT" "/wapro-slot-agy " "agy runs in its own checkout"
cat > "$TMP_DIR/barrier-cli" <<'MOCK'
#!/usr/bin/env bash
set -eu
case "$1" in
  exec) [[ "$3" == -C ]]; cd "$4"; engine=codex ;;
  --mode)
    case "$2" in
      edit) engine=zcode ;;
      accept-edits) engine=agy ;;
      *) exit 1 ;;
    esac ;;
  -p) engine=claude ;;
  *) exit 1 ;;
esac
[[ "$engine" == "$EXPECTED_ENGINE" && "$(basename "$PWD")" == "$EXPECTED_DIR" ]]
[[ "$(git branch --show-current)" == "feat/issue-$ISSUE-independent" ]]
touch "$BARRIER/ready-$ISSUE"
for ((t=0; t<300; t++)); do
  if [[ -f "$BARRIER/release" ]]; then break; fi
  sleep 0.1
done
test -f "$BARRIER/release"
case "$engine" in
  codex) echo '{"type":"turn.completed"}' ;;
  claude) echo '{"type":"result","subtype":"success","is_error":false,"result":"ok"}' ;;
  agy) echo '{"status":"SUCCESS","response":"ok"}' ;;
  zcode) echo '{"turnId":"1","projection":{"status":"idle"},"response":"ok"}' ;;
esac
MOCK
chmod +x "$TMP_DIR/barrier-cli"
(
  export BARRIER="$TMP_DIR/barrier"
  export AGY_BIN="$TMP_DIR/barrier-cli" CODEX_BIN="$TMP_DIR/barrier-cli"
  export CLAUDE_BIN="$TMP_DIR/barrier-cli" ZCODE_BIN="$TMP_DIR/barrier-cli"
  pids=()
  for i in "${!slots[@]}"; do
    slot="${slots[$i]}"
    dir="wapro-slot-$slot"
    ISSUE=$((i+1)) EXPECTED_DIR="$dir" EXPECTED_ENGINE="${slot%%-*}" \
      "$writer" --write "$slot" "$((i+1))" "$PROMPT_FILE" >"$BARRIER/$i.log" 2>&1 &
    pids+=("$!")
  done
  for ((t=0; t<100; t++)); do
    if [[ "$(find "$BARRIER" -name 'ready-*' | wc -l)" -eq 6 ]]; then break; fi
    sleep 0.1
  done
  test "$(find "$BARRIER" -name 'ready-*' | wc -l)" -eq 6
  run_case "duplicate slot through alias" 1 "$writer" --dry-run --write codex-1 3 "$PROMPT_FILE"
  assert_contains "$LAST_OUTPUT" "writer lock" "duplicate writer"
  run_case "block reset during implementation" 1 "$pool" reset codex-3
  run_case "block start during implementation" 1 "$pool" start codex-2 4 independent
  touch "$BARRIER/release"
  for i in "${!slots[@]}"; do
    wait "${pids[$i]}" || { cat "$BARRIER/$i.log"; exit 1; }
    grep -q 'STATUS=OK' "$BARRIER/$i.log"
    "$pool" reset "${slots[$i]}" >/dev/null
  done
)
test "$(git -C "$fixture" symbolic-ref HEAD)" = refs/heads/main
test "$(git -C "$fixture" rev-parse HEAD)" = "$base"
echo "All six fixed writers ran concurrently and released their locks."

echo "All $PASS_COUNT dispatch-agent tests passed."
