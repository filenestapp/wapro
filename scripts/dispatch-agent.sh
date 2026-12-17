#!/usr/bin/env bash
set -euo pipefail

# CLI-first external agent dispatcher for WAPro multi-agent orchestration.
# Dispatches tasks assigned to agent:claude-code / agent:codex via local CLIs
# and classifies failures so subagent fallback is permitted ONLY on exit 75
# (quota / rate-limit exhaustion).

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PARENT_DIR="$(dirname "$ROOT_DIR")"
DISPATCH_FIFO_DIR=""
DISPATCH_TMP_OUT=""
DISPATCH_TMP_ERR=""
DISPATCH_DIAG_LOG=""
DISPATCH_OUT_DIAG=""
DISPATCH_OUT_RAW=""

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
  local out_file="$3"
  local err_file="$4"
  local prompt_file="${5:-}"

  DISPATCH_DIAG_LOG="$(mktemp "${TMPDIR:-/tmp}/dispatch-agent-diag.XXXXXX")"
  DISPATCH_OUT_DIAG="$(mktemp "${TMPDIR:-/tmp}/dispatch-agent-out-diag.XXXXXX")"

  local source_log=""
  local used_stderr=0
  if grep -q '[^[:space:]]' "$err_file"; then
    source_log="$err_file"
    used_stderr=1
  else
    local out_lines
    out_lines="$(grep -c '[^[:space:]]' "$out_file" || true)"
    if [ "$out_lines" -gt 0 ] && [ "$out_lines" -le 10 ]; then
      source_log="$out_file"
    fi
  fi

  local awk_program='
      function brace_delta(s,   t, u, opens, closes) {
        t = s
        gsub(/\\./, "", t)
        gsub(/"[^"]*"/, "", t)
        u = t
        opens = gsub(/[{[]/, "", t)
        closes = gsub(/[]}]/, "", u)
        return opens - closes
      }
      has_prompt == 1 && NR == FNR {
        prompt = (FNR == 1 ? $0 : prompt "\n" $0)
        next
      }
      {
        raw = (seen_log == 0 ? $0 : raw "\n" $0)
        seen_log = 1
      }
      END {
        if (seen_log == 0) exit
        if (has_prompt == 1 && length(prompt) > 0) {
          while ((idx = index(raw, prompt)) > 0) {
            raw = substr(raw, 1, idx - 1) substr(raw, idx + length(prompt))
          }
        }
        num = split(raw, arr, "\n")
        m = 0
        for (i = 1; i <= num; i++) {
          line = arr[i]
          if (line ~ /^[[:space:]]*user[[:space:]]*$/) {
            close_idx = 0
            for (k = i + 1; k <= num; k++) {
              if (arr[k] ~ /^(codex|thinking|exec|mcp startup:|tokens used|ERROR:|error:|API Error:|Error|fatal:)/) {
                close_idx = k
                break
              }
            }
            if (close_idx > 0) {
              i = close_idx - 1
            }
            continue
          }
          if (line ~ /[^[:space:]]/) {
            m++
            raw_lines[m] = line
          }
        }
        if (m == 0) exit
        if (mode == "full") {
          for (i = 1; i <= m; i++) print raw_lines[i]
          exit
        }
        block_start = 1
        in_fail_block = 0
        suppress_block = 0
        open_json = 0
        for (i = 1; i <= m; i++) {
          line = raw_lines[i]
          lower = tolower(line)
          delta = brace_delta(line)
          if (open_json > 0) {
            # Inside an open multiline JSON/bracket payload
            open_json += delta
            if (open_json < 0) open_json = 0
          } else if (in_fail_block == 1) {
            if (line ~ /^(ERROR|Error|API Error|fatal|error)[[:space:]:]/ ||
                lower ~ /^(http(\/[0-9.]+)?[[:space:]]+429([[:space:]]*$|[[:space:]]*[:,-]|[[:space:]]+too[[:space:]]+many[[:space:]]+requests)|you('\''ve| have)? hit your |5-hour limit|weekly limit)/) {
              block_start = i
              in_fail_block = 0
              suppress_block = 0
              open_json = (delta > 0 ? delta : 0)
            } else {
              open_json = (delta > 0 ? delta : 0)
            }
          } else if (line ~ /^[[:space:]]*(FAIL([[:space:]:]|$)|--- FAIL|AssertionError|Traceback \(most recent call last\))/ ||
                     lower ~ /^[[:space:]]*(tests?|test[[:space:]]+suites?|test[[:space:]]+files?|specs?)[[:space:]:]+[0-9]+[[:space:]]+failed/ ||
                     lower ~ /^[[:space:]]*(npm[[:space:]]+(err!|error([[:space:]:]|$))|pnpm[[:space:]]+err|yarn[[:space:]]+error|elifecycle|make(\[[0-9]+\])?:[[:space:]]+\*\*\*)/) {
            block_start = i
            in_fail_block = 1
            suppress_block = 0
            open_json = 0
          } else if (line ~ /^[[:space:]]*({|\[)[[:space:]]*$/) {
            # Standalone opening brace/bracket: suppress if following a file/fixture parse header,
            # otherwise start a fresh terminal JSON block (superseding any prior HTTP 429)
            if (i > 1 && tolower(raw_lines[block_start]) ~ /(pars(e|ing)|syntax|fixture|file|config|\.json|\.ya?ml|\.toml|read(ing)?|open(ing)?)/) {
              suppress_block = 1
            } else {
              block_start = i
              in_fail_block = 0
              suppress_block = 0
            }
            open_json = (delta > 0 ? delta : 0)
          } else if (line ~ /^[[:space:]]+"[^"]+"[[:space:]]*:/) {
            # Indented JSON key-value belongs to the current block
            open_json += delta
            if (open_json < 0) open_json = 0
          } else if (lower ~ /^[[:space:]]*(resets[[:space:]]|try again|please try|upgrade|run \/upgrade|billing|retry-after|wait )/) {
            # Quota reset/retry hint (indented or not) stays attached to the current block
          } else {
            # Any other line starts a fresh terminal block and supersedes prior lines
            block_start = i
            in_fail_block = 0
            suppress_block = 0
            open_json = (delta > 0 ? delta : 0)
          }
        }
        if (mode == "raw") {
          for (i = block_start; i <= m; i++) {
            print raw_lines[i]
          }
          exit
        }
        if (in_fail_block == 1 || suppress_block == 1) exit
        head_line = raw_lines[block_start]
        lower_head = tolower(head_line)
        allow_continuations = 0
        if (lower_head ~ /^[[:space:]]*(api[[:space:]]+error|http(\/[0-9.]+)?[[:space:]]+429|error[[:space:]:]+429|fatal[[:space:]:]+429|unexpected[[:space:]]+status[[:space:]]+429)/ ||
            head_line ~ /^[[:space:]]*({|\[)[[:space:]]*$/ ||
            (head_line ~ /({|\[)[[:space:]]*$/ && lower_head !~ /(pars(e|ing)|syntax|fixture|file|config|\.json|\.ya?ml|\.toml|read(ing)?|open(ing)?)/)) {
          allow_continuations = 1
        }
        end_idx = (allow_continuations == 1 ? m : block_start)
        # Terminal failures veto quota anywhere in the retained block, including
        # retry-hint continuation lines that are not printed into the diag log.
        for (i = block_start; i <= m; i++) {
          if (tolower(raw_lines[i]) ~ /(sandbox[[:space:]]+denied|permission[[:space:]]+denied|operation[[:space:]]+not[[:space:]]+permitted|command[[:space:]]+not[[:space:]]+found|segmentation[[:space:]]+fault|timed[[:space:]]+out|timeout|command[[:space:]]+failed|test[[:space:]]+command|non-?zero[[:space:]]+exit|while[[:space:]]+(testing|validating|checking|verifying|reproducing)[[:space:]]|(tests?|test[[:space:]]+suites?|test[[:space:]]+files?|specs?)[[:space:]:]+[0-9]+[[:space:]]+failed|(^|[^[:alnum:]_])[0-9]+[[:space:]]+(failed|failing)([[:space:],;).=]|$)|tests?[[:space:]]+failed|npm[[:space:]]+(err!|error([[:space:]:]|$))|pnpm[[:space:]]+err|yarn[[:space:]]+error|elifecycle)/) {
            exit
          }
        }
        for (i = block_start; i <= end_idx; i++) {
          line = raw_lines[i]
          lower = tolower(line)
          if (lower ~ /^[[:space:]]*(expected|received|actual|got|want|diff)[[:space:]:=]/ ||
              lower ~ /(^|[^[:alnum:]_])(expected|want|assert(ed|ion)?)[[:space:]:].*(got|received|actual|!=|==)/ ||
              lower ~ /(^|[^[:alnum:]_])expected[[:space:]]+(http(\/[0-9.]+)?[[:space:]]+)?(status([[:space:]]+code)?[[:space:]]+)?429([^[:digit:]]|$)/ ||
              lower ~ /(^|[^[:alnum:]_])(test|tests|spec|suite)[[:space:]]+failed([[:space:]:.!]|$)/ ||
              lower ~ /(no such file or directory|enoent|eacces|eisdir|not a directory|cannot (open|stat|read|access|parse|load)|file not found)/ ||
              lower ~ /(sandbox[[:space:]]+denied|permission[[:space:]]+denied|operation[[:space:]]+not[[:space:]]+permitted|command[[:space:]]+not[[:space:]]+found|segmentation[[:space:]]+fault|timed[[:space:]]+out|timeout|command[[:space:]]+failed|test[[:space:]]+command|non-?zero[[:space:]]+exit|while[[:space:]]+(testing|validating|checking|verifying|reproducing)[[:space:]]|(tests?|test[[:space:]]+suites?|test[[:space:]]+files?|specs?)[[:space:]:]+[0-9]+[[:space:]]+failed|(^|[^[:alnum:]_])[0-9]+[[:space:]]+(failed|failing)([[:space:],;).=]|$)|tests?[[:space:]]+failed|npm[[:space:]]+(err!|error([[:space:]:]|$))|pnpm[[:space:]]+err|yarn[[:space:]]+error|elifecycle)/ ||
              lower ~ /(failed[[:space:]]+(to[[:space:]]+)?(pars(e|ing)|read(ing)?|open(ing)?|load(ing)?|decod(e|ing))|(parse|parsing|syntax|decode|yaml|toml|json)[[:space:]]*error|error[[:space:]]+(pars(e|ing)|read(ing)?|open(ing)?|load(ing)?|decod(e|ing))|invalid[[:space:]]+(json|yaml|yml|toml|fixture|config|schema)|fixtures\/|[[:alnum:]_\/-]+\.(json|ya?ml|toml|txt|md|log|ts|tsx|js|jsx|go|py|sh)([[:space:]:]|$))/) {
            continue
          }
          print line
        }
      }
    '

  if [ -n "$source_log" ]; then
    if [ -n "$prompt_file" ] && [ -s "$prompt_file" ]; then
      awk -v has_prompt=1 -v mode=diag "$awk_program" "$prompt_file" "$source_log" > "$DISPATCH_DIAG_LOG"
    else
      awk -v has_prompt=0 -v mode=diag "$awk_program" "$source_log" > "$DISPATCH_DIAG_LOG"
    fi
  else
    : > "$DISPATCH_DIAG_LOG"
  fi

  DISPATCH_OUT_RAW="$(mktemp "${TMPDIR:-/tmp}/dispatch-agent-out-raw.XXXXXX")"
  if [ "$used_stderr" -eq 1 ] && grep -q '[^[:space:]]' "$out_file"; then
    if [ -n "$prompt_file" ] && [ -s "$prompt_file" ]; then
      awk -v has_prompt=1 -v mode=raw "$awk_program" "$prompt_file" "$out_file" > "$DISPATCH_OUT_RAW"
      awk -v has_prompt=1 -v mode=diag "$awk_program" "$prompt_file" "$out_file" > "$DISPATCH_OUT_DIAG"
    else
      awk -v has_prompt=0 -v mode=raw "$awk_program" "$out_file" > "$DISPATCH_OUT_RAW"
      awk -v has_prompt=0 -v mode=diag "$awk_program" "$out_file" > "$DISPATCH_OUT_DIAG"
    fi
  else
    : > "$DISPATCH_OUT_RAW"
    : > "$DISPATCH_OUT_DIAG"
  fi

  local err_full="$DISPATCH_OUT_DIAG.err-full"
  if [ "$used_stderr" -eq 1 ]; then
    if [ -n "$prompt_file" ] && [ -s "$prompt_file" ]; then
      awk -v has_prompt=1 -v mode=full "$awk_program" "$prompt_file" "$err_file" > "$err_full"
    else
      awk -v has_prompt=0 -v mode=full "$awk_program" "$err_file" > "$err_full"
    fi
  else
    : > "$err_full"
  fi

  local lb='(^|[^[:alnum:]_./-])'
  local rb='([^[:alnum:]_./-]|$|\.[[:space:]]|\.$)'
  local auth_pattern="${lb}((run|use|try)[[:space:]]+[^[:space:]]?(claude auth login|claude /login|codex login|/login)|not logged in|invalid api key|authentication required|authentication_error|invalid_api_key|401 unauthorized|sign-?in.*expired|please log in|re-authenticate|token expired|oauth.*expired)${rb}"
  # Quota evidence must come from the selected CLI's own diagnostic, never from
  # text the task or a command it ran printed (e.g. "Error: upstream application
  # quota exceeded", "context token limit exceeded", or rate_limit_exceeded
  # inside a command's aggregated_output). Only these forms count:
  #   1. A CLI limit notice at the start of a line ("You've hit your limit",
  #      "5-hour limit reached", "Credit balance is too low", ...).
  #   2. Quota vocabulary inside the selected CLI's own error header, matched
  #      case-sensitively: Claude "API Error: ..." / Codex "ERROR: ...".
  #   3. A 429 status as the head of an error line ("HTTP 429", "Error 429:",
  #      "API Error: 429", "ERROR: unexpected status 429 ...").
  #   4. A Codex JSON turn.failed/error event whose message starts with a notice.
  local quota_phrases='hit (your|the) (usage |rate |session |weekly |5-hour )?limit|(usage|quota|spend(ing)?|credit|plan|session|weekly|5-hour|hourly|daily|monthly)[ -]+limit[ -]+(reached|exceeded)|rate[_ -]?limit[_ -]+(exceeded|reached|error|hit)|exceeded (your|the) (current )?(quota|usage|rate|spend(ing)?|billing)|quota[_ -]?exceeded|insufficient_quota|resource_exhausted|credit balance is too low|billing hard limit|spending cap|out of (extra )?usage|limit reached.*resets'
  local quota_vocab="${lb}(${quota_phrases})${rb}"
  local quota_notice="(you('ve| have) hit your (usage |rate |session |weekly |5-hour )?limit|claude ai usage limit reached|(usage|session|weekly|5-hour|opus|sonnet)[ -]+limit[ -]+reached|credit balance is too low|you('ve| have)? (run|are) out of (extra )?usage)"
  local quota_notice_line="^[[:space:]]*${quota_notice}"
  local quota_json_event="\"type\"[[:space:]]*:[[:space:]]*\"(turn\\.failed|error)\".*\"message\"[[:space:]]*:[[:space:]]*\"${quota_notice}"
  local cli_header
  if [ "$engine" = "claude-cli" ]; then
    cli_header='^[[:space:]]*API Error:'
  else
    cli_header='^[[:space:]]*(\[[^]]*\][[:space:]]*)?ERROR:'
  fi
  local status429_tail='([[:space:]]*$|[[:space:]]*[:,({-]|[[:space:]]+Too Many Requests)'
  local quota_429_pattern="^[[:space:]]*HTTP(/[0-9.]+)?[[:space:]]+429${status429_tail}|^[[:space:]]*(API Error|ERROR|Error|error|fatal)[[:space:]:=]+429${status429_tail}"
  if [ "$engine" = "claude-cli" ]; then
    quota_429_pattern="${quota_429_pattern}|^[[:space:]]*API Error:[[:space:]]*Request rejected \\(429\\)"
  else
    quota_429_pattern="${quota_429_pattern}|^[[:space:]]*(\\[[^]]*\\][[:space:]]*)?ERROR:[[:space:]]*(unexpected status|exceeded retry limit, last status:)[[:space:]]+429${status429_tail}"
  fi

  has_quota_evidence() {
    grep -Eiq "$quota_notice_line" "$1" ||
      grep -Eiq "$quota_json_event" "$1" ||
      grep -Eq "$quota_429_pattern" "$1" ||
      { grep -E "$cli_header" "$1" | grep -Eiq "$quota_vocab"; }
  }

  local stdout_veto_denial='sandbox[[:space:]]+denied|permission[[:space:]]+denied|operation[[:space:]]+not[[:space:]]+permitted|command[[:space:]]+not[[:space:]]+found|segmentation[[:space:]]+fault|timed[[:space:]]+out|timeout|command[[:space:]]+failed|test[[:space:]]+command|non-?zero[[:space:]]+exit|while[[:space:]]+(testing|validating|checking|verifying|reproducing)[[:space:]]|(tests?|test[[:space:]]+suites?|test[[:space:]]+files?|specs?)[[:space:]:]+[0-9]+[[:space:]]+failed|(^|[^[:alnum:]_])[0-9]+[[:space:]]+(failed|failing)([[:space:],;).=]|$)|tests?[[:space:]]+failed|npm[[:space:]]+(err!|error([[:space:]:]|$))|pnpm[[:space:]]+err|yarn[[:space:]]+error|elifecycle'
  local stdout_term_fail='"type"[[:space:]]*:[[:space:]]*"(turn\.failed|error)"|"error"[[:space:]]*:|^[[:space:]]*(FAIL([[:space:]:]|$)|--- FAIL|AssertionError|Traceback \(most recent call last\)|ERROR:|Error:|API Error:|fatal:|error:)'

  # Authentication failures are resolved before any quota path can return 75:
  # an auth diagnostic anywhere in stderr (bare "401 Unauthorized" followed by
  # a help line included), or in the final stdout block, is AUTH_REQUIRED.
  if grep -Eiq "$auth_pattern" "$DISPATCH_DIAG_LOG" ||
     grep -Eiq "$auth_pattern" "$err_full" ||
     { [ -s "$DISPATCH_OUT_DIAG" ] && grep -Eiq "$auth_pattern" "$DISPATCH_OUT_DIAG"; }; then
    echo "[dispatch-agent] STATUS=AUTH_REQUIRED ENGINE=$engine EXIT=$orig_rc FALLBACK_ALLOWED=false" >&2
    return 76
  fi

  if has_quota_evidence "$DISPATCH_DIAG_LOG"; then
    local quota_vetoed=0
    if [ -s "$DISPATCH_OUT_RAW" ]; then
      if grep -Eiq "$stdout_veto_denial" "$DISPATCH_OUT_RAW"; then
        quota_vetoed=1
      elif grep -Eiq "$stdout_term_fail" "$DISPATCH_OUT_RAW" && ! has_quota_evidence "$DISPATCH_OUT_DIAG"; then
        quota_vetoed=1
      fi
    fi
    if [ "$quota_vetoed" -eq 0 ]; then
      echo "[dispatch-agent] STATUS=QUOTA_EXHAUSTED ENGINE=$engine EXIT=$orig_rc FALLBACK_ALLOWED=subagent" >&2
      return 75
    fi
  fi

  # Claude prints its limit notice on stdout. When stderr only carries benign
  # noise (no failure markers at all), a short stdout ending in quota evidence
  # still counts, mirroring the stderr-empty path above.
  if [ "$used_stderr" -eq 1 ] && [ -s "$DISPATCH_OUT_DIAG" ] && has_quota_evidence "$DISPATCH_OUT_DIAG"; then
    local out_lines
    out_lines="$(grep -c '[^[:space:]]' "$out_file" || true)"
    if [ "$out_lines" -le 10 ] &&
       ! grep -Eiq "$stdout_veto_denial" "$err_full" &&
       ! grep -Eiq "$stdout_term_fail" "$err_full" &&
       ! grep -Eiq "$stdout_veto_denial" "$DISPATCH_OUT_RAW"; then
      echo "[dispatch-agent] STATUS=QUOTA_EXHAUSTED ENGINE=$engine EXIT=$orig_rc FALLBACK_ALLOWED=subagent" >&2
      return 75
    fi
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

  # Install cleanup before the first allocation so a failed mktemp cannot leak
  # the directories/files created before it.
  trap 'exec 3<&- 4>&- 5>&- 2>/dev/null; rm -rf "${DISPATCH_FIFO_DIR:-}" "${DISPATCH_TMP_OUT:-}" "${DISPATCH_TMP_ERR:-}" "${DISPATCH_DIAG_LOG:-}" "${DISPATCH_OUT_DIAG:-}" "${DISPATCH_OUT_RAW:-}" "${DISPATCH_OUT_DIAG:+$DISPATCH_OUT_DIAG.err-full}"' EXIT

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
  if [ "$agent" = "claude" ]; then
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

  if [ "$orig_rc" -eq 0 ]; then
    echo "[dispatch-agent] STATUS=OK ENGINE=$engine EXIT=0"
    exit 0
  fi

  classify_failure "$engine" "$orig_rc" "$DISPATCH_TMP_OUT" "$DISPATCH_TMP_ERR" "$prompt_file"
}

main "$@"
