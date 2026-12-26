#!/usr/bin/env bash
# Read changed paths on stdin, one per line, and print which CI jobs they affect
# as key=value lines for GITHUB_OUTPUT. "--all" selects every job.
# An unknown path or an empty list selects every job, so a mistake costs time, not coverage.
set -euo pipefail

server=false extension=false desktop=false admin=false website=false app=false e2e=false

select_all() {
  server=true extension=true desktop=true admin=true website=true app=true e2e=true
}

if [[ "${1:-}" == "--all" ]]; then
  select_all
else
  seen=false
  while IFS= read -r path || [[ -n "$path" ]]; do
    [[ -n "$path" ]] || continue
    seen=true
    case "$path" in
      .github/workflows/ci.yml | scripts/ci-affected*) select_all ;;
      # An extension test also reads the plan definitions in this file.
      server/internal/services/billing_service.go) server=true extension=true admin=true ;;
      server/internal/*_test.go) server=true ;;
      # Admin portal tests read the routes and the error texts in the server code.
      server/internal/*.go) server=true admin=true ;;
      # A server test reads the nginx templates.
      server/* | deployment/*) server=true ;;
      # Admin portal tests read these two files.
      extension/src/services/sendCampaignMessage.ts | extension/src/pages/Workflows/components/FlowEditor.jsx)
        extension=true desktop=true admin=true ;;
      # The desktop app bundles the extension, and a desktop test reads its content script.
      extension/*) extension=true desktop=true ;;
      scripts/wa-js-updates.py) extension=true ;;
      # A desktop test reads the desktop build workflow.
      desktop/* | .github/workflows/desktop-*.yml) desktop=true ;;
      # A server test reads the permission list in this file.
      admin-portal/src/config/extensionPermissionCatalog.ts) admin=true server=true ;;
      admin-portal/*) admin=true ;;
      website/*) website=true ;;
      wapro-app/*) app=true ;;
      e2e/*) e2e=true ;;
      docs/* | scripts/* | .github/ISSUE_TEMPLATE/* | .github/*.md) ;;
      .gitignore | AGENTS.md | CLAUDE.md | README.md) ;;
      *) select_all ;;
    esac
  done
  [[ "$seen" == true ]] || select_all
fi

modules=()
[[ "$admin" == true ]] && modules+=('"admin-portal"')
[[ "$website" == true ]] && modules+=('"website"')
[[ "$app" == true ]] && modules+=('"wapro-app"')

echo "server=$server"
echo "extension=$extension"
echo "desktop=$desktop"
echo "e2e=$e2e"
(IFS=,; echo "frontend=[${modules[*]:-}]")
