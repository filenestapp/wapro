#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

failures=0
ALL='server extension desktop e2e admin-portal website wapro-app'

# check <name> <expected jobs> <changed path>...
check() {
  local name="$1" expected="$2" output actual
  shift 2
  if [[ "${1:-}" == "--all" ]]; then
    output="$(bash scripts/ci-affected.sh --all </dev/null)"
  else
    output="$(printf '%s\n' "$@" | bash scripts/ci-affected.sh)"
  fi
  actual="$(python3 -c '
import json, sys
values = dict(line.split("=", 1) for line in sys.stdin.read().splitlines())
jobs = [job for job in ("server", "extension", "desktop", "e2e") if values[job] == "true"]
print(" ".join(jobs + json.loads(values["frontend"])))' <<<"$output")"
  if [[ "$actual" == "$expected" ]]; then
    echo "ok: $name"
  else
    echo "FAIL: $name: expected [$expected], got [$actual]"
    failures=$((failures + 1))
  fi
}

check 'all on request' "$ALL" --all
check 'no changed files' "$ALL" ''
check 'unknown top-level path' "$ALL" new-module/index.ts
check 'unknown workflow' "$ALL" .github/workflows/new.yml
check 'CI workflow' "$ALL" .github/workflows/ci.yml
check 'selection script' "$ALL" scripts/ci-affected.sh
check 'server' 'server' server/internal/api/router.go
check 'plan definitions' 'server extension' server/internal/services/billing_service.go
check 'deployment templates' 'server' deployment/templates/nginx-admin-portal.conf
check 'extension' 'extension desktop' extension/src/App.tsx
check 'desktop' 'desktop' desktop/src/main.cjs
check 'desktop build workflow' 'desktop' .github/workflows/desktop-build.yml
check 'admin portal' 'admin-portal' admin-portal/src/main.tsx
check 'website' 'website' website/package.json
check 'customer app' 'wapro-app' wapro-app/package.json
check 'e2e' 'e2e' e2e/contract.test.mjs
check 'docs and governance' '' docs/TASK_HANDOFF.md AGENTS.md CLAUDE.md README.md .github/PULL_REQUEST_TEMPLATE.md scripts/dispatch-agent.sh
check 'several modules' 'server admin-portal wapro-app' server/a.go admin-portal/b.ts wapro-app/c.ts docs/d.md
check 'path with spaces' 'website' 'website/public/a file.png'

# Paths without a rule run every job. That is safe but slow, so name them without failing.
while IFS= read -r path; do
  if [[ "$(printf '%s\n' "$path" | bash scripts/ci-affected.sh)" == "$(bash scripts/ci-affected.sh --all)" ]]; then
    echo "note: no rule for $path, so a change to it runs every job"
  fi
done < <(git ls-files | grep -Ev '^(\.github/workflows/ci\.yml|scripts/ci-affected.*)$' |
  awk -F/ '{ key = ($1 == ".github" ? $0 : $1) } !seen[key]++')

[[ "$failures" == 0 ]] || { echo "$failures failed"; exit 1; }
echo 'All CI selection tests passed.'
