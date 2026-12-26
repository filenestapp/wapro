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
check 'server code' 'server admin-portal' server/internal/api/router.go
check 'server tests' 'server' server/internal/api/nginx_routes_test.go
check 'server outside internal' 'server' server/go.mod server/migrations/a.sql server/cmd/migrate/main.go
check 'plan definitions' 'server extension admin-portal' server/internal/services/billing_service.go
check 'deployment templates' 'server' deployment/templates/nginx-admin-portal.conf
check 'extension' 'extension desktop' extension/src/App.tsx
check 'WA-JS update script' 'extension' scripts/wa-js-updates.py
check 'campaign sending' 'extension desktop admin-portal' extension/src/services/sendCampaignMessage.ts
check 'flow editor' 'extension desktop admin-portal' extension/src/pages/Workflows/components/FlowEditor.jsx
check 'desktop' 'desktop' desktop/src/main.cjs
check 'desktop build workflow' 'desktop' .github/workflows/desktop-build.yml
check 'admin portal' 'admin-portal' admin-portal/src/main.tsx
check 'permission list' 'server admin-portal' admin-portal/src/config/extensionPermissionCatalog.ts
check 'website' 'website' website/package.json
check 'customer app' 'wapro-app' wapro-app/package.json
check 'e2e' 'e2e' e2e/contract.test.mjs
check 'docs and governance' '' docs/TASK_HANDOFF.md AGENTS.md CLAUDE.md README.md .github/PULL_REQUEST_TEMPLATE.md scripts/dispatch-agent.sh
check 'several modules' 'server admin-portal wapro-app' server/a.go admin-portal/b.ts wapro-app/c.ts docs/d.md
check 'path with spaces' 'website' 'website/public/a file.png'

# Admin portal tests read files of other modules. A change to such a file must run those tests.
# This finds paths written as one text, such as '../../server/internal/'. It does not find a path that
# is built from parts, so write the path in one piece.
reads="$(grep -rohE "(\.\./){2,}(server|extension)(/[^'\"\`]*)?['\"\`]" admin-portal/tests |
  sed -E "s/^(\.\.\/)+//; s/.$//" | sort -u || true)"
if [[ -z "$reads" ]]; then
  echo 'FAIL: found no file of another module in admin-portal/tests, so this check no longer works'
  failures=$((failures + 1))
fi
while IFS= read -r path; do
  [[ -n "$path" ]] || continue
  # A folder stands for the Go files in it.
  [[ ! -d "$path" ]] || path="${path%/}/any.go"
  if printf '%s\n' "$path" | bash scripts/ci-affected.sh | grep -q '^frontend=.*"admin-portal"'; then
    echo "ok: an admin portal test reads $path"
  else
    echo "FAIL: an admin portal test reads $path, but a change to it does not run the admin-portal job"
    failures=$((failures + 1))
  fi
done <<<"$reads"

# Paths without a rule run every job. That is safe but slow, so name them without failing.
while IFS= read -r path; do
  if [[ "$(printf '%s\n' "$path" | bash scripts/ci-affected.sh)" == "$(bash scripts/ci-affected.sh --all)" ]]; then
    echo "note: no rule for $path, so a change to it runs every job"
  fi
done < <(git ls-files | grep -Ev '^(\.github/workflows/ci\.yml|scripts/ci-affected.*)$' |
  awk -F/ '{ key = ($1 == ".github" ? $0 : $1) } !seen[key]++')

[[ "$failures" == 0 ]] || { echo "$failures failed"; exit 1; }
echo 'All CI selection tests passed.'
