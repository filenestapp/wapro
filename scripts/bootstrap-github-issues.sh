#!/usr/bin/env bash
set -euo pipefail

# Bootstraps GitHub labels and Sprint 1 Issues from docs/ISSUE_BACKLOG.md.
# Defaults to --dry-run; pass --apply to actually execute gh commands.

MODE="dry-run"
if [ "${1:-}" = "--apply" ]; then
  MODE="apply"
elif [ "${1:-}" != "" ] && [ "${1:-}" != "--dry-run" ]; then
  echo "Usage: $0 [--dry-run|--apply]" >&2
  exit 1
fi

run_gh() {
  if [ "$MODE" = "dry-run" ]; then
    printf '[dry-run] gh'
    printf ' %q' "$@"
    printf '\n'
  else
    gh "$@"
  fi
}

if [ "$MODE" = "apply" ]; then
  gh auth status >/dev/null
fi

create_label() {
  local name="$1" color="$2" desc="$3"
  run_gh label create "$name" --color "$color" --description "$desc" --force
}

create_label "agent:antigravity" "5319E7" "Owned by Antigravity (Coordinator & Clients)"
create_label "agent:claude-code" "0E8A16" "Owned by Claude Code (Admin Portal & Website)"
create_label "agent:codex"       "1D76DB" "Owned by Codex (CI/CD, Ops & Backend Scaling)"
create_label "agent:zcode"       "D93F0B" "Owned by ZCode (E2E QA & Wapro App)"
create_label "phase:1"           "B60205" "Phase 1: Security & Compliance"
create_label "phase:2"           "FBCA04" "Phase 2: Billing & Entitlements"
create_label "phase:3"           "0075CA" "Phase 3: Client Paywall, Web & Admin"
create_label "phase:4"           "006B75" "Phase 4: Scalability, CI/CD & QA"
create_label "needs-review"      "EDEDED" "Requires cross-agent review before merge"
create_label "contract-change"   "B60205" "Modifies docs/COMMERCIAL_CONTRACT.md (Coordinator only)"

create_issue() {
  local title="$1" labels="$2" body="$3"
  run_gh issue create --title "$title" --label "$labels" --body "$body"
}

create_issue \
  "[Phase 3] Extension & Desktop Fail-Closed Entitlements, Auth & Stripe Upgrade Paywall" \
  "phase:3,agent:antigravity,needs-review" \
  "### Goal
Implement Fail-Closed Free defaults, Email+Password self-serve login/register, WhatsApp seat binding, 24h signed entitlementToken lease, AI Credits meter, global 402/429 UpgradeModal (Stripe Checkout/Portal), and high-churn UX fixes across Extension & Desktop while preserving Claude Code's Stage 2 redesigned Settings UI.

### Allowed Directories / Scope
- \`extension/\`
- \`desktop/\`

### Out of Scope
- \`server/\`, \`admin-portal/\`, \`website/\`, \`wapro-app/\`, \`.github/\`, \`deployment/\`

### Contract & Design Reference
- \`docs/COMMERCIAL_CONTRACT.md\` (Sections 1, 2, 3, 4)
- \`docs/EXTENSION_DESIGN_SPEC.md\`

### Designated Reviewer
- \`agent:claude-code\`

### Verification
- \`cd extension && npm test && npm run build:prod\`
- \`cd desktop && npm test\`"

create_issue \
  "[Phase 3] Admin Portal Self-Serve Registration, Billing Page & Bug Fixes" \
  "phase:3,agent:claude-code,needs-review" \
  "### Goal
Add public \`/register\` (supporting \`?plan=&interval=\`), add tenant \`BillingManagement\` page (seat/AI progress, Stripe Checkout & Portal), replace mocked \`SettingsManagement.tsx\`, fix \`WhatsAppUserManagement.tsx\` tenant-scope/role overwrite bug, and unify branding to WAPro.

### Allowed Directories / Scope
- \`admin-portal/\`

### Out of Scope
- \`server/\`, \`extension/\`, \`desktop/\`, \`website/\`, \`docs/COMMERCIAL_CONTRACT.md\`

### Contract Reference
- \`docs/COMMERCIAL_CONTRACT.md\` (Sections 1, 2, 5, 6)

### Designated Reviewer
- \`agent:antigravity\`

### Verification
- \`cd admin-portal && npm run build\`"

create_issue \
  "[Phase 3] Website Pricing Checkout Funnel, Font/Legal Localization & SEO Polish" \
  "phase:3,agent:claude-code,needs-review" \
  "### Goal
Add Monthly/Yearly (20% off) toggle and explicit seat/AI Credits limits on Pricing across en/zh/es/pt; split CTAs (Free -> store/download, Pro/Business -> admin-portal register); add Sign In & Download links to Header; change root redirects from 302 to 301; replace blocked Google Fonts with self-hosted/local fonts; localize Privacy & Terms pages.

### Allowed Directories / Scope
- \`website/\`

### Out of Scope
- \`server/\`, \`extension/\`, \`desktop/\`, \`admin-portal/\`, \`docs/COMMERCIAL_CONTRACT.md\`

### Contract Reference
- \`docs/COMMERCIAL_CONTRACT.md\` (Sections 1, 2, 6)

### Designated Reviewer
- \`agent:zcode\`

### Verification
- \`cd website && npm run build\`"

create_issue \
  "[Phase 4] GitHub Actions CI Pipeline & Deployment Safety Fixes" \
  "phase:4,agent:codex,needs-review" \
  "### Goal
Add PR CI workflow (\`.github/workflows/ci.yml\`) for all packages; fix backup/cleanup directory mismatch and missing staging roots in \`deployment/\`; add off-host MySQL backup script and post-deploy health check.

### Allowed Directories / Scope
- \`.github/workflows/ci.yml\`
- \`deployment/\`

### Out of Scope
- \`server/\`, \`extension/\`, \`desktop/\`, \`admin-portal/\`, \`website/\`, \`docs/COMMERCIAL_CONTRACT.md\`

### Designated Reviewer
- \`agent:antigravity\`

### Verification
- \`bash -n deployment/deploy.sh deployment/scripts/*.sh\`"

create_issue \
  "[Phase 4] Multi-Instance WebSocket Hub via Redis Pub/Sub & Non-Blocking Chat List" \
  "phase:4,agent:codex,needs-review" \
  "### Goal
Fix concurrency races in \`websocket/hub.go\`, add Redis Pub/Sub cross-instance routing for multi-pod WebSocket delivery, and replace blocking Redis \`KEYS\` calls in \`cloud_chat_message_service.go\` with \`SCAN\`/index sets.

### Allowed Directories / Scope
- \`server/internal/websocket/hub.go\`
- \`server/internal/websocket/hub_test.go\`
- \`server/internal/services/cloud_chat_message_service.go\`
- \`server/internal/services/cloud_chat_message_service_test.go\`

### Out of Scope
- \`server/internal/services/auth_service.go\`, \`server/internal/services/billing_service.go\`, \`server/internal/api/\`, \`extension/\`, \`desktop/\`

### Designated Reviewer
- \`agent:antigravity\`

### Verification
- \`cd server && go test -race ./internal/websocket ./internal/services\`"

create_issue \
  "[Phase 4] Commercial E2E Verification Suite & Wapro-App Cleanup" \
  "phase:4,agent:zcode,needs-review" \
  "### Goal
Build E2E verification suite in \`e2e/\` covering the commercial auth, AI quota, Stripe webhook upgrade/cancel, and web UI smoke flows; resolve \`wapro-app/\` duplicate config drift and i18n gaps.

### Allowed Directories / Scope
- \`e2e/\`
- \`wapro-app/\`

### Out of Scope
- \`server/\`, \`extension/\`, \`desktop/\`, \`admin-portal/\`, \`website/\`, \`docs/COMMERCIAL_CONTRACT.md\`

### Contract Reference
- \`docs/COMMERCIAL_CONTRACT.md\`

### Designated Reviewer
- \`agent:codex\`

### Verification
- \`cd wapro-app && npm run build\`"

create_issue \
  "[Phase 3] Extension Stage 3 UI Finish, Purple Injected Buttons & Dead Code Cleanup" \
  "phase:3,agent:claude-code,needs-review" \
  "### Goal
Wave 2 (start ONLY after Wave 1 extension commercial PR merges to main): Redesign remaining 5 pages (MessageForwarding, StatsHistory, TodoList, CallLogs, AIAnalysis header) per docs/EXTENSION_DESIGN_SPEC.md; recolor WhatsApp-injected buttons from green to Grape Purple #5B3BEA; unify Credentials page naming; fix BulkMessage contact card jump; remove verified-unused dead files; complete es/pt locale parity.

### Allowed Directories / Scope
- \`extension/\`

### Out of Scope
- \`server/\`, \`desktop/\`, \`admin-portal/\`, \`website/\`, \`docs/COMMERCIAL_CONTRACT.md\`

### Contract & Design Reference
- \`docs/EXTENSION_DESIGN_SPEC.md\`
- \`docs/COMMERCIAL_CONTRACT.md\`

### Designated Reviewer
- \`agent:antigravity\`

### Verification
- \`cd extension && npx vitest run && npm run build:prod\`"
