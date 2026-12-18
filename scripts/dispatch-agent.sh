#!/usr/bin/env bash
set -euo pipefail

# CLI-first external agent dispatcher for WAPro multi-agent orchestration.
# Inspect the final CLI envelope, never task output, before allowing handoff.
# A quota result is evidence for the coordinator. It never starts another writer.
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PARENT_DIR="$(dirname "$ROOT_DIR")"
DISPATCH_FIFO_DIR=""
DISPATCH_TMP_OUT=""
DISPATCH_TMP_ERR=""

usage() {
  cat <<'EOF'
Usage:
  ./scripts/dispatch-agent.sh --check
  ./scripts/dispatch-agent.sh [--dry-run] --write <agy|claude|codex|codex-2|codex-3|zcode> <issue-number> <prompt-file>
  ./scripts/dispatch-agent.sh [--dry-run] <agy|claude|codex|zcode> <prompt-file> [workdir]

Use --write for implementation on a clean Issue branch. The slot selects the
CLI. Use the original form for review (ZCode plan mode) and diagnostics.

Exit codes:
  0   CLI succeeded (STATUS=OK)
  75  Quota / rate-limit exhausted; check task handoff prerequisites (STATUS=QUOTA_EXHAUSTED)
  76  Authentication / login required; fallback NOT allowed (STATUS=AUTH_REQUIRED)
  *   Other non-quota failure; fallback NOT allowed (STATUS=FAILED)

stdout carries the CLI output; on success the final agent
message is printed after it, followed by the STATUS=OK line.
EOF
}

resolve_claude_bin() {
  if [ -n "${CLAUDE_BIN:-}" ]; then
    if [ -x "$CLAUDE_BIN" ]; then
      echo "$CLAUDE_BIN"
      return 0
    fi
    return 1
  fi

  if command -v claude >/dev/null 2>&1; then
    command -v claude
    return 0
  fi

  local candidate
  for candidate in \
    "$HOME/.local/bin/claude" \
    "/opt/homebrew/bin/claude" \
    "/usr/local/bin/claude"; do
    if [ -x "$candidate" ]; then
      echo "$candidate"
      return 0
    fi
  done

  return 1
}

resolve_codex_bin() {
  if [ -n "${CODEX_BIN:-}" ]; then
    if [ -x "$CODEX_BIN" ]; then
      echo "$CODEX_BIN"
      return 0
    fi
    return 1
  fi

  if command -v codex >/dev/null 2>&1; then
    command -v codex
    return 0
  fi

  local nvm_matches=()
  shopt -s nullglob
  for candidate in "$HOME"/.nvm/versions/node/*/bin/codex; do
    if [ -x "$candidate" ]; then
      nvm_matches+=("$candidate")
    fi
  done
  shopt -u nullglob

  if [ "${#nvm_matches[@]}" -gt 0 ]; then
    local newest
    newest="$(printf '%s\n' "${nvm_matches[@]}" | sort -V | tail -n 1)"
    if [ -x "$newest" ]; then
      echo "$newest"
      return 0
    fi
  fi

  local candidate
  for candidate in \
    "/opt/homebrew/bin/codex" \
    "/usr/local/bin/codex"; do
    if [ -x "$candidate" ]; then
      echo "$candidate"
      return 0
    fi
  done

  return 1
}

resolve_extra_bin() {
  local agent="$1" path
  case "$agent" in
    agy) path="${AGY_BIN:-$(command -v agy || true)}" ;;
    zcode) path="${ZCODE_BIN:-$(command -v zcode || true)}" ;;
    *) return 1 ;;
  esac
  [ -f "$path" ] && [ -x "$path" ] || return 1
  printf '%s/%s\n' "$(cd "$(dirname "$path")" && pwd)" "$(basename "$path")"
}

cmd_check() {
  local missing=0
  local claude_path codex_path python_path agent path
  for agent in agy zcode; do
    if path="$(resolve_extra_bin "$agent")"; then
      echo "$agent: $path"
    else
      echo "$agent: MISSING" >&2
      missing=1
    fi
  done

  if claude_path="$(resolve_claude_bin)"; then
    echo "claude: $claude_path"
  else
    echo "claude: MISSING" >&2
    missing=1
  fi

  if codex_path="$(resolve_codex_bin)"; then
    echo "codex: $codex_path"
  else
    echo "codex: MISSING" >&2
    missing=1
  fi

  if python_path="$(resolve_python_bin)"; then
    echo "python3: $python_path"
  else
    echo "python3: MISSING (required to classify CLI events)" >&2
    missing=1
  fi

  return "$missing"
}

resolve_python_bin() {
  if [ -n "${DISPATCH_PYTHON:-}" ]; then
    if [ -x "$DISPATCH_PYTHON" ]; then
      echo "$DISPATCH_PYTHON"
      return 0
    fi
    return 1
  fi
  if command -v python3 >/dev/null 2>&1 && python3 -c 'import json' >/dev/null 2>&1; then
    command -v python3
    return 0
  fi
  return 1
}

# The classifier reads ONLY the selected CLI's own structured events, never
# free text that a task or a command it ran printed:
#   claude (--output-format stream-json): the final "result" event
#     (is_error, subtype, api_error_status, errors/result) and the top-level
#     "error" category of main-thread assistant events.
#   codex (exec --json): the final "turn.failed" event, else the last
#     top-level "error" event. Command output lives inside "item.*" events
#     and is ignored.
# When the CLI produced no such event (it failed before the session started),
# stderr belongs to the CLI itself; it can still mean AUTH_REQUIRED, but it
# never authorizes task handoff.
# Prints "<STATUS> <reason>" on line 1; on OK, the final message follows.
# shellcheck disable=SC2016
DISPATCH_CLASSIFIER_PY='
import json, re, sys

engine, rc, out_path, err_path = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4]

# Only explicit status codes, error codes, and the fixed quota or
# login diagnostics of the CLI itself count. Incidental words or numbers in an error message
# (a model named "quota-probe", "Requested 429 tokens") do not.
APOS = "(\x27|\u2019)"
QUOTA_DIAG_RE = re.compile(
    r"^\s*(error:\s*)?((you" + APOS + r"ve|you have) hit your (\w+ )?limit|"
    r"claude ai usage limit reached|"
    r"(5-hour|weekly|session|usage|opus|sonnet) limit reached|"
    r"credit balance is too low|"
    r"quota exceeded\. check your plan and billing details|"
    r"your api( \w+)* has reached its spend limit)",
    re.I)
AUTH_DIAG_RE = re.compile(
    r"^\s*(api error:\s*|error:\s*)?(not logged in\b|invalid api key\b|401 unauthorized\b|"
    r"access token could not be refreshed\b)|"
    r"\b(run|use) .?(claude auth login|claude /login|codex login)\b|please run /login\b",
    re.I)
# The outer HTTP status of a CLI diagnostic, read from its head only, so a
# response body that quotes a downstream error cannot change the verdict.
OUTER_STATUS_RE = re.compile(
    r"^\s*(?:api error:\s*([1-5][0-9][0-9])\b|"
    r"(?:stream error:\s*)?(?:exceeded retry limit, )?(?:unexpected status|last status:?)\s+([1-5][0-9][0-9])\b|"
    r"(?:http(?:/[0-9.]+)?\s+)?([1-5][0-9][0-9])\s+(?:too many requests|unauthorized|forbidden|bad request|"
    r"not found|internal server error|bad gateway|service unavailable|gateway timeout)\b)",
    re.I)
OUTER_QUOTA_CODES = ("insufficient_quota", "rate_limit_exceeded", "rate_limit_error", "usage_limit_reached")
OUTER_AUTH_CODES = ("authentication_error", "invalid_api_key")
# A terminal failure in the same diagnostic vetoes a text-based quota verdict.
TERMINAL_RE = re.compile(
    r"sandbox denied|permission denied|operation not permitted|enoent|"
    r"no such file or directory|command not found|segmentation fault|timed out",
    re.I)
# Log lines (e.g. "WARN codex_mcp_startup ... authentication required") and
# anything about MCP servers are not the login state of the CLI.
LOG_LINE_RE = re.compile(r"^\S*\s*(TRACE|DEBUG|INFO|WARN|WARNING)\b|\bmcp\b", re.I)
CLAUDE_AUTH_ERRORS = ("authentication_failed", "oauth_org_not_allowed", "cloud_credential_error")
CLAUDE_QUOTA_ERRORS = ("rate_limit", "billing_error")


def events(path):
    found = []
    try:
        handle = open(path, "r", encoding="utf-8", errors="replace")
    except OSError:
        return found
    with handle:
        for line in handle:
            line = line.strip()
            if not line.startswith("{"):
                continue
            try:
                event = json.loads(line)
            except ValueError:
                continue
            if isinstance(event, dict):
                found.append(event)
    return found


def text_of(value):
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        return "\n".join(v for v in value if isinstance(v, str))
    return ""


def stderr_auth():
    try:
        with open(err_path, "r", encoding="utf-8", errors="replace") as handle:
            lines = handle.read().splitlines()
    except OSError:
        return False
    return any(AUTH_DIAG_RE.search(l) for l in lines if not LOG_LINE_RE.search(l))


def done(status, reason, final_message=None):
    print("%s %s" % (status, reason))
    if final_message:
        print(final_message)
    sys.exit(0)


def by_status(status, where):
    if status in (401, 403):
        done("AUTH_REQUIRED", "%s status=%s" % (where, status))
    if status == 429:
        done("QUOTA_EXHAUSTED", "%s status=429" % where)
    done("FAILED", "%s status=%s" % (where, status))


def classify_text(text, where):
    """Classify one terminal CLI diagnostic. Returns only when it is neither
    quota nor auth. The outer status or outer error object decides first;
    nested text is never interpreted once an outer status is known."""
    head = text.lstrip()
    if head.startswith("{"):
        try:
            outer = json.loads(head)
        except ValueError:
            outer = None
        if isinstance(outer, dict):
            status = outer.get("status")
            if isinstance(status, int):
                by_status(status, where)
            error = outer.get("error")
            codes = [outer.get("type"), outer.get("code")]
            if isinstance(error, dict):
                codes += [error.get("type"), error.get("code")]
            if any(c in OUTER_AUTH_CODES for c in codes):
                done("AUTH_REQUIRED", "%s error code" % where)
            if any(c in OUTER_QUOTA_CODES for c in codes):
                done("QUOTA_EXHAUSTED", "%s error code" % where)
            done("FAILED", "%s error object" % where)
    match = OUTER_STATUS_RE.match(text)
    if match:
        by_status(int([g for g in match.groups() if g][0]), where)
    if AUTH_DIAG_RE.search(text):
        done("AUTH_REQUIRED", where)
    if QUOTA_DIAG_RE.search(text) and not TERMINAL_RE.search(text):
        done("QUOTA_EXHAUSTED", where)


# These engines emit a single JSON object, possibly spanning many lines.
if engine in ("agy", "zcode"):
    try:
        with open(out_path, encoding="utf-8") as f:
            result = json.load(f)
        if not isinstance(result, dict):
            raise ValueError()
    except (OSError, ValueError):
        done("FAILED", "missing or invalid CLI envelope")
    response = result.get("response")
    error = result.get("error")
    status = result.get("status")
    if engine == "agy" and status == "ERROR" and result.get("finished_reason") == "error":
        if isinstance(error, str) and error.startswith("Individual quota reached."):
            done("QUOTA_EXHAUSTED", "agy individual quota")
        if isinstance(error, str) and AUTH_DIAG_RE.match(error):
            done("AUTH_REQUIRED", "agy login required")
        done("FAILED", "agy terminal error")
    if rc or error or not isinstance(response, str) or not response.strip():
        done("FAILED", "unsuccessful or empty CLI result")
    if engine == "agy" and status in ("SUCCESS", "COMPLETED"):
        done("OK", "agy completed", response)
    projection = result.get("projection")
    if (engine == "zcode" and status in (None, "success") and result.get("turnId")
            and isinstance(projection, dict) and projection.get("status") == "idle"):
        done("OK", "zcode idle", response)
    done("FAILED", "unknown CLI result")

all_events = events(out_path)

if engine == "claude":
    results = [e for e in all_events if e.get("type") == "result"]
    if not results:
        if rc == 0:
            done("FAILED", "claude exited 0 without a result event")
        if stderr_auth():
            done("AUTH_REQUIRED", "claude stderr before session start")
        done("FAILED", "no claude result event")
    result = results[-1]
    subtype = result.get("subtype")
    is_error = result.get("is_error") is True or subtype != "success"
    if rc == 0 and not is_error:
        done("OK", "claude result success", text_of(result.get("result")))
    if not is_error:
        done("FAILED", "claude exited %d after a successful result" % rc)
    # The final result is authoritative. An explicit API status decides
    # alone; a runtime failure (error_* subtype) is classified from its own
    # errors and is never overridden by an earlier assistant event.
    status = result.get("api_error_status")
    if isinstance(status, int):
        by_status(status, "claude result api_error_status")
    if subtype != "success":
        classify_text(text_of(result.get("errors")), "claude %s" % subtype)
        done("FAILED", "claude result subtype=%s" % subtype)
    # An API-error result without a status: use the category Claude Code put
    # on the final main-thread assistant message, else the result text.
    main_assistant = [
        e for e in all_events
        if e.get("type") == "assistant" and e.get("parent_tool_use_id") is None
    ]
    category = main_assistant[-1].get("error") if main_assistant else None
    if isinstance(category, str):
        if category in CLAUDE_AUTH_ERRORS:
            done("AUTH_REQUIRED", "claude assistant error=%s" % category)
        if category in CLAUDE_QUOTA_ERRORS:
            done("QUOTA_EXHAUSTED", "claude assistant error=%s" % category)
        done("FAILED", "claude assistant error=%s" % category)
    classify_text(text_of(result.get("result")), "claude error result")
    done("FAILED", "claude error result")

# codex
failed = [e for e in all_events if e.get("type") == "turn.failed"]
if rc == 0 and not failed:
    messages = [
        e["item"].get("text") for e in all_events
        if e.get("type") == "item.completed" and isinstance(e.get("item"), dict)
        and e["item"].get("type") == "agent_message"
    ]
    done("OK", "codex exited 0", text_of(messages[-1]) if messages else None)
message = None
if failed:
    error = failed[-1].get("error")
    message = text_of(error.get("message")) if isinstance(error, dict) else ""
    where = "codex turn.failed"
else:
    top_errors = [e for e in all_events if e.get("type") == "error"]
    if top_errors:
        message = text_of(top_errors[-1].get("message"))
        where = "codex error event"
if message is None:
    if stderr_auth():
        done("AUTH_REQUIRED", "codex stderr before session start")
    done("FAILED", "no codex turn.failed/error event")
classify_text(message, where)
done("FAILED", where)
'

classify_failure() {
  local engine="$1"
  local orig_rc="$2"
  local out_file="$3"
  local err_file="$4"
  local agent="${engine%-cli}"

  local python_bin verdict=""
  if python_bin="$(resolve_python_bin)"; then
    verdict="$("$python_bin" -I -c "$DISPATCH_CLASSIFIER_PY" "$agent" "$orig_rc" "$out_file" "$err_file")" || verdict=""
  fi
  if [ -z "$verdict" ]; then
    verdict="FAILED cannot parse CLI events (python3 unavailable or classifier error)"
  fi

  local first_line status reason
  first_line="$(printf '%s\n' "$verdict" | sed -n '1p')"
  status="${first_line%% *}"
  reason="${first_line#* }"

  local final_rc="$orig_rc"
  if [ "$final_rc" -eq 0 ] || [ "$final_rc" -eq 75 ] || [ "$final_rc" -eq 76 ]; then
    final_rc=1
  fi

  case "$status" in
    OK)
      if [ "$orig_rc" -eq 0 ]; then
        printf '%s\n' "$verdict" | sed '1d'
        echo "[dispatch-agent] STATUS=OK ENGINE=$engine EXIT=0"
        return 0
      fi
      ;;
    AUTH_REQUIRED)
      echo "[dispatch-agent] STATUS=AUTH_REQUIRED ENGINE=$engine EXIT=$orig_rc FALLBACK_ALLOWED=false ($reason)" >&2
      return 76
      ;;
    QUOTA_EXHAUSTED)
      echo "[dispatch-agent] STATUS=QUOTA_EXHAUSTED ENGINE=$engine EXIT=$orig_rc HANDOFF_ELIGIBLE=true ($reason)" >&2
      return 75
      ;;
  esac

  echo "[dispatch-agent] STATUS=FAILED ENGINE=$engine EXIT=$final_rc FALLBACK_ALLOWED=false ($reason)" >&2
  return "$final_rc"
}

main() {
  local dry_run=0

  if [ "$#" -eq 0 ]; then
    usage >&2
    exit 1
  fi

  if [ "$1" = "--check" ]; then
    cmd_check
    exit $?
  fi

  if [ "$1" = "--help" ] || [ "$1" = "-h" ]; then
    usage
    exit 0
  fi

  if [ "$1" = "--dry-run" ]; then
    dry_run=1
    shift
  fi

  local agent prompt_file workdir slot issue branch zcode_mode=plan
  if [[ "${1:-}" == --write ]]; then
    if [[ $# != 4 || ! "$3" =~ ^[1-9][0-9]*$ ]]; then
      usage >&2
      exit 1
    fi
    slot="$2"
    issue="$3"
    prompt_file="$4"
    # shellcheck source=scripts/worktree-pool.sh
    source "$ROOT_DIR/scripts/worktree-pool.sh"
    workdir="$(slot_dir "$slot")"
    case "$slot" in
      codex|codex-1|codex-2|codex-3) agent=codex ;;
      agy|antigravity|main) agent=agy ;;
      claude) agent=claude ;;
      zcode) agent=zcode; zcode_mode=edit ;;
      *) usage >&2; exit 1 ;;
    esac
    require_clean_slot "$workdir"
    claim_issue "$workdir" "$issue"
    branch="$(git -C "$workdir" symbolic-ref -q --short HEAD || true)"
    if [[ ! "$branch" =~ ^(feat|fix|chore|docs|test)/issue-${issue}-[a-z0-9-]+$ ]]; then
      echo "Error: $slot must be on the assigned Issue #$issue branch." >&2
      exit 1
    fi
  else
    if [[ $# -lt 2 || $# -gt 3 ]]; then
      usage >&2
      exit 1
    fi
    agent="$1"
    prompt_file="$2"
    workdir="${3:-}"
  fi

  local engine bin_path
  local cmd=()

  case "$agent" in
    agy|zcode)
      engine="$agent-cli"
      if [ -z "$workdir" ]; then
        if [ "$agent" = agy ]; then
          workdir="$PARENT_DIR/wapro-commercial"
        else
          workdir="$PARENT_DIR/wapro-slot-zcode"
        fi
      fi
      if ! bin_path="$(resolve_extra_bin "$agent")"; then
        echo "[dispatch-agent] STATUS=FAILED ENGINE=$engine EXIT=127 FALLBACK_ALLOWED=false (binary not found)" >&2
        exit 127
      fi
      ;;
    claude)
      engine="claude-cli"
      if [ -z "$workdir" ]; then
        workdir="$PARENT_DIR/wapro-slot-claude"
      fi
      if ! bin_path="$(resolve_claude_bin)"; then
        echo "[dispatch-agent] STATUS=FAILED ENGINE=$engine EXIT=127 FALLBACK_ALLOWED=false (claude binary not found)" >&2
        exit 127
      fi
      ;;
    codex)
      engine="codex-cli"
      if [ -z "$workdir" ]; then
        workdir="$PARENT_DIR/wapro-slot-codex"
      fi
      if ! bin_path="$(resolve_codex_bin)"; then
        echo "[dispatch-agent] STATUS=FAILED ENGINE=$engine EXIT=127 FALLBACK_ALLOWED=false (codex binary not found)" >&2
        exit 127
      fi
      ;;
    *)
      echo "Error: unknown agent '$agent' (expected 'claude' or 'codex')" >&2
      usage >&2
      exit 1
      ;;
  esac

  if [ ! -f "$prompt_file" ]; then
    echo "Error: prompt file not found: $prompt_file" >&2
    exit 1
  fi

  if [ ! -d "$workdir" ]; then
    echo "Error: workdir does not exist: $workdir" >&2
    exit 1
  fi

  prompt_file="$(cd "$(dirname "$prompt_file")" && pwd)/$(basename "$prompt_file")"
  workdir="$(cd "$workdir" && pwd)"

  if [ "$agent" = agy ]; then
    # Use a path so prompt contents never appear in argv or dry-run output.
    cmd=("$bin_path" --mode accept-edits --output-format json
      "--print=Follow the task supplied on stdin. If absent, read the task file at $prompt_file.")
  elif [ "$agent" = zcode ]; then
    cmd=("$bin_path" --mode "$zcode_mode" --json -p "Follow the attached task only." --attach "$prompt_file")
  elif [ "$agent" = "claude" ]; then
    cmd=("$bin_path" "-p" "--output-format" "stream-json" "--verbose" "--permission-mode" "bypassPermissions")
    if [ -n "${AGENT_MODEL:-}" ]; then
      cmd+=("--model" "$AGENT_MODEL")
    fi
  else
    cmd=("$bin_path" "exec" "--json" "-C" "$workdir" "--dangerously-bypass-approvals-and-sandbox")
    if [ -n "${AGENT_MODEL:-}" ]; then
      cmd+=("-m" "$AGENT_MODEL")
    fi
    cmd+=("-")
  fi

  if [ "$dry_run" -eq 1 ]; then
    echo "[dispatch-agent] DRY_RUN ENGINE=$engine BIN=$bin_path WORKDIR=$workdir PROMPT=$prompt_file"
    if [ "$agent" != codex ]; then
      printf 'cd %q &&' "$workdir"
      printf ' %q' "${cmd[@]}"
      printf ' < %q\n' "$prompt_file"
    else
      printf '%q' "${cmd[0]}"
      printf ' %q' "${cmd[@]:1}"
      printf ' < %q\n' "$prompt_file"
    fi
    exit 0
  fi

  # Install cleanup before the first allocation so a failed mktemp cannot leak
  # the directories/files created before it.
  trap 'exec 3<&- 4>&- 5>&- 2>/dev/null; rm -rf "${DISPATCH_FIFO_DIR:-}" "${DISPATCH_TMP_OUT:-}" "${DISPATCH_TMP_ERR:-}"; if [[ -n "${POOL_LOCK:-}" ]]; then release_slot; fi' EXIT

  # Open the prompt before any FIFO reader starts: if it is unreadable we fail
  # here, instead of leaving tee readers blocked on pipes no writer will open.
  if ! { exec 3< "$prompt_file"; } 2>/dev/null; then
    echo "[dispatch-agent] STATUS=FAILED ENGINE=$engine EXIT=1 FALLBACK_ALLOWED=false (prompt file not readable: $prompt_file)" >&2
    exit 1
  fi

  DISPATCH_FIFO_DIR="$(mktemp -d "${TMPDIR:-/tmp}/dispatch-agent-fifo.XXXXXX")"
  DISPATCH_TMP_OUT="$(mktemp "${TMPDIR:-/tmp}/dispatch-agent-out.XXXXXX")"
  DISPATCH_TMP_ERR="$(mktemp "${TMPDIR:-/tmp}/dispatch-agent-err.XXXXXX")"

  mkfifo "$DISPATCH_FIFO_DIR/out.pipe" "$DISPATCH_FIFO_DIR/err.pipe"
  tee "$DISPATCH_TMP_OUT" < "$DISPATCH_FIFO_DIR/out.pipe" &
  local tee_out_pid=$!
  tee "$DISPATCH_TMP_ERR" < "$DISPATCH_FIFO_DIR/err.pipe" >&2 &
  local tee_err_pid=$!

  # The dispatcher itself holds the write ends. Each reader therefore always
  # sees EOF once these are closed, even if launching the child fails.
  exec 4> "$DISPATCH_FIFO_DIR/out.pipe"
  exec 5> "$DISPATCH_FIFO_DIR/err.pipe"

  local orig_rc=0
  set +e
  if [ "$agent" != codex ]; then
    (
      cd "$workdir" || exit 1
      exec "${cmd[@]}"
    ) <&3 >&4 2>&5 3<&- 4>&- 5>&-
    orig_rc=$?
  else
    "${cmd[@]}" <&3 >&4 2>&5 3<&- 4>&- 5>&-
    orig_rc=$?
  fi
  exec 3<&- 4>&- 5>&-

  local tee_out_rc=0 tee_err_rc=0
  wait "$tee_out_pid"
  tee_out_rc=$?
  wait "$tee_err_pid"
  tee_err_rc=$?
  set -e

  if [ "$tee_out_rc" -ne 0 ] || [ "$tee_err_rc" -ne 0 ]; then
    # Captured logs may be incomplete: never classify them as quota/auth and
    # never report STATUS=OK when output delivery failed.
    local capture_rc="$orig_rc"
    if [ "$capture_rc" -eq 0 ] || [ "$capture_rc" -eq 75 ] || [ "$capture_rc" -eq 76 ]; then
      capture_rc=1
    fi
    echo "[dispatch-agent] STATUS=FAILED ENGINE=$engine EXIT=$capture_rc FALLBACK_ALLOWED=false (output capture failed: stdout_tee=$tee_out_rc stderr_tee=$tee_err_rc)" >&2
    exit "$capture_rc"
  fi

  # Exit 0 alone is not success: Claude can report an API error with exit 0,
  # so every run is classified from the CLI's own structured events.
  classify_failure "$engine" "$orig_rc" "$DISPATCH_TMP_OUT" "$DISPATCH_TMP_ERR"
}

main "$@"
