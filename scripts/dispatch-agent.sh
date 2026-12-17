#!/usr/bin/env bash
set -euo pipefail

# CLI-first external agent dispatcher for WAPro multi-agent orchestration.
# Dispatches tasks assigned to agent:claude-code / agent:codex via local CLIs
# and classifies failures so subagent fallback is permitted ONLY on exit 75
# (quota / rate-limit exhaustion).

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PARENT_DIR="$(dirname "$ROOT_DIR")"
DISPATCH_TMP_LOG=""
DISPATCH_CLEAN_LOG=""

usage() {
  cat <<'EOF'
Usage:
  ./scripts/dispatch-agent.sh --check
  ./scripts/dispatch-agent.sh [--dry-run] <claude|codex> <prompt-file> [workdir]

Exit codes:
  0   CLI succeeded (STATUS=OK)
  75  Quota / rate-limit exhausted; subagent fallback allowed (STATUS=QUOTA_EXHAUSTED)
  76  Authentication / login required; fallback NOT allowed (STATUS=AUTH_REQUIRED)
  *   Other non-quota failure; fallback NOT allowed (STATUS=FAILED)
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

cmd_check() {
  local missing=0
  local claude_path codex_path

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

  return "$missing"
}

classify_failure() {
  local engine="$1"
  local orig_rc="$2"
  local log_file="$3"
  local prompt_file="${4:-}"

  DISPATCH_CLEAN_LOG="$(mktemp "${TMPDIR:-/tmp}/dispatch-agent-clean.XXXXXX")"
  if [ -n "$prompt_file" ] && [ -s "$prompt_file" ]; then
    awk '
      NR == FNR {
        prompt = (FNR == 1 ? $0 : prompt "\n" $0)
        next
      }
      {
        logtxt = (FNR == 1 ? $0 : logtxt "\n" $0)
      }
      END {
        if (length(prompt) > 0) {
          idx = index(logtxt, prompt)
          if (idx > 0) {
            logtxt = substr(logtxt, 1, idx - 1) substr(logtxt, idx + length(prompt))
          }
        }
        printf "%s\n", logtxt
      }
    ' "$prompt_file" "$log_file" > "$DISPATCH_CLEAN_LOG"
  else
    cp "$log_file" "$DISPATCH_CLEAN_LOG"
  fi

  local auth_pattern='claude auth login|codex login|not logged in|authentication required|authentication_error|invalid_api_key|401 unauthorized|sign-?in.*expired|please log in|re-authenticate|token expired|oauth.*expired'
  local quota_pattern='hit (your|the) (usage |rate |session |weekly |5-hour )?limit|(usage|quota|spend(ing)?|credit|plan|session|weekly|5-hour|hourly|daily|monthly|token)[ -]+limit[ -]+(reached|exceeded)|rate[_ -]?limit[_ -]+(exceeded|reached|error|hit)|exceeded (your|the) (current )?(quota|usage|rate|spend(ing)?|billing)|quota[_ -]?exceeded|insufficient_quota|resource_exhausted|too many requests|((http|status([[:space:]]+code)?|error|code)[[:space:]:=]+429([^[:digit:]]|$)|(^|[^[:digit:]])429[[:space:]:-]+too[[:space:]]+many[[:space:]]+requests)|credit balance is too low|billing hard limit|spending cap|out of (extra )?usage|limit reached.*resets'

  if grep -Eiq "$auth_pattern" "$DISPATCH_CLEAN_LOG"; then
    echo "[dispatch-agent] STATUS=AUTH_REQUIRED ENGINE=$engine EXIT=$orig_rc FALLBACK_ALLOWED=false" >&2
    return 76
  fi

  if grep -Eiq "$quota_pattern" "$DISPATCH_CLEAN_LOG"; then
    echo "[dispatch-agent] STATUS=QUOTA_EXHAUSTED ENGINE=$engine EXIT=$orig_rc FALLBACK_ALLOWED=subagent" >&2
    return 75
  fi

  local final_rc="$orig_rc"
  if [ "$final_rc" -eq 75 ] || [ "$final_rc" -eq 76 ]; then
    final_rc=1
  fi

  echo "[dispatch-agent] STATUS=FAILED ENGINE=$engine EXIT=$final_rc FALLBACK_ALLOWED=false" >&2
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

  if [ "$#" -lt 2 ] || [ "$#" -gt 3 ]; then
    usage >&2
    exit 1
  fi

  local agent="$1"
  local prompt_file="$2"
  local workdir="${3:-}"

  local engine bin_path
  local cmd=()

  case "$agent" in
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

  if [ "$agent" = "claude" ]; then
    cmd=("$bin_path" "-p" "--permission-mode" "bypassPermissions")
    if [ -n "${AGENT_MODEL:-}" ]; then
      cmd+=("--model" "$AGENT_MODEL")
    fi
  else
    cmd=("$bin_path" "exec" "-C" "$workdir" "--dangerously-bypass-approvals-and-sandbox")
    if [ -n "${AGENT_MODEL:-}" ]; then
      cmd+=("-m" "$AGENT_MODEL")
    fi
    cmd+=("-")
  fi

  if [ "$dry_run" -eq 1 ]; then
    echo "[dispatch-agent] DRY_RUN ENGINE=$engine BIN=$bin_path WORKDIR=$workdir PROMPT=$prompt_file"
    if [ "$agent" = "claude" ]; then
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

  DISPATCH_TMP_LOG="$(mktemp "${TMPDIR:-/tmp}/dispatch-agent.XXXXXX")"
  trap 'rm -f "${DISPATCH_TMP_LOG:-}" "${DISPATCH_CLEAN_LOG:-}"' EXIT

  local orig_rc=0
  set +e
  if [ "$agent" = "claude" ]; then
    (
      cd "$workdir"
      "${cmd[@]}" < "$prompt_file"
    ) 2>&1 | tee "$DISPATCH_TMP_LOG"
    orig_rc="${PIPESTATUS[0]}"
  else
    "${cmd[@]}" < "$prompt_file" 2>&1 | tee "$DISPATCH_TMP_LOG"
    orig_rc="${PIPESTATUS[0]}"
  fi
  set -e

  if [ "$orig_rc" -eq 0 ]; then
    echo "[dispatch-agent] STATUS=OK ENGINE=$engine EXIT=0"
    exit 0
  fi

  classify_failure "$engine" "$orig_rc" "$DISPATCH_TMP_LOG" "$prompt_file"
}

main "$@"
