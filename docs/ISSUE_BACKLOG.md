# WAPro Commercialization Issue Backlog & Merge Train

[GitHub Issues](https://github.com/filenestapp/wapro/issues) and [the live coordination log](https://github.com/filenestapp/wapro/issues/61) govern current assignments and queue order.

## Migration inventory (2026-12-18 UTC, #74)

- Keep #64/#72 with Claude Code. PR #73 merged the server gate with enforcement disabled by default. Verify all client paths, hardening and end-to-end checks before requesting activation. No production state is inferred.
- Reconcile #67, #65 and #70 with the authentication roadmap in #47. Keep #46 tracked separately.
- #74 covers overlapping governance work from #57–#60. Check each acceptance list before closure. Avoid duplicate edits.
- The sections below are historical plans. Never bootstrap old tasks or reconstruct a live merge queue from them over later GitHub decisions.

---

## Wave 0 Baseline (Merged / In Baseline PR #6)

- **Merged in `origin/main` (`d57ab7d`..`d9d9b61`)**: Repo split & internal business removal, Website v1 redesign (PR #1–#2), Extension Grape Purple UI Stage 1, Stage 2, and Stage 3 `Workflows` page (PR #3–#5) by Claude Code.
- **Baseline PR #6 (`phase:1`, `phase:2`, `agent:antigravity`)**: P0 Security Hardening, Multi-Tenant Isolation & Store Compliance + Self-Serve Workspace Auth, Stripe Billing, Entitlements & AI Credits Metering Engine + 4-Agent GitHub Governance Scaffold.

---

## Wave 1 Parallel Backlog (Zero-Conflict Scope)

### Issue #A1 — `[Phase 3] Extension & Desktop Fail-Closed Entitlements, Auth & Stripe Upgrade Paywall`
- **Assigned**: `agent:antigravity` (`wapro-commercial/` main slot)
- **Reviewer**: `agent:claude-code`
- **Scope**: `extension/` (commercial auth, billing, permissions, UX bug fixes), `desktop/`
- **Out of Scope**: `server/`, `admin-portal/`, `website/`, `wapro-app/`, `.github/`, `deployment/`
- **Goal**:
  - Switch `extension/src/config/extensionPermissions.ts` from fail-open (`true`) to fail-closed Free defaults and remove `offline-token` full unlock in `authService.ts`.
  - Follow `docs/EXTENSION_DESIGN_SPEC.md` (Grape Purple `#5B3BEA`, `aside` drawer, plain-language copy) to add Email+Password Login/Register UI + WhatsApp seat binding (`POST /api/auth/login`, `/api/auth/register`, `/api/auth/bind-whatsapp`).
  - Support 24h signed `entitlementToken` offline lease and display sidebar Plan + AI Credits meter (`GET /api/billing/subscription`).
  - Intercept `402 UPGRADE_REQUIRED`, `402 SEAT_LIMIT_REACHED`, and `429 AI_QUOTA_EXCEEDED` globally to open `UpgradeModal` launching Stripe Checkout/Portal (tab in Chrome, `shell.openExternal` in Electron).
  - Fix high-churn UX issues (`popup.js`/`popup.html`, `ErrorBoundary.jsx`, `readinessRecovery.ts`), **preserving** Claude Code's Stage 2 redesigned `Settings/index.jsx` layout.
- **Verification**: `cd extension && npm test && npm run build:prod && cd ../desktop && npm test`

### Issue #B — `[Phase 3] Admin Portal Self-Serve Registration, Billing Page & Bug Fixes`
- **Assigned**: `agent:claude-code` (`../wapro-slot-claude`)
- **Reviewer**: `agent:antigravity`
- **Scope**: `admin-portal/`
- **Out of Scope**: `server/`, `extension/`, `desktop/`, `website/`, `docs/COMMERCIAL_CONTRACT.md`
- **Goal**:
  - Add public `/register` (`src/pages/Register.tsx`) accepting `?plan=<pro|business>&interval=<month|year>` from `website/`, and add "Create Workspace" link on `Login.tsx`.
  - Add `src/pages/BillingManagement.tsx` in tenant navigation showing plan status, trial countdown, seat usage, AI Credits progress bar, upgrade CTA (`POST /admin/billing/checkout-session`), and "Manage Billing / Invoices" (`POST /admin/billing/portal-session`).
  - Replace hardcoded mock data & commented save handler in `SettingsManagement.tsx`; fix `WhatsAppUserManagement.tsx` tenant scoping & role state overwrite bug; remove legacy `destiny` catalog leak and `WA Plus Admin` branding.
- **Verification**: `cd admin-portal && npm run build`

### Issue #C — `[Phase 3] Website Pricing Checkout Funnel, Font/Legal Localization & SEO Polish`
- **Assigned**: `agent:claude-code` (`../wapro-slot-claude`, run as separate PR after Issue #B)
- **Reviewer**: `agent:zcode`
- **Scope**: `website/`
- **Out of Scope**: `server/`, `extension/`, `desktop/`, `admin-portal/`, `docs/COMMERCIAL_CONTRACT.md`
- **Goal**:
  - Upgrade `app/[locale]/pricing/page.tsx` and `messages/{en,zh,es,pt}.json` with Monthly / Yearly (`Save 20%`) toggle, explicit seat + AI Credits + storage limits per tier, and split CTAs (Free -> Chrome Web Store / `/download`, Pro & Business -> `https://admin-portal.wapro.ai/register?plan=<plan>&interval=<interval>`).
  - Add "Sign In" (`https://admin-portal.wapro.ai/login`) and "Download" links to `Header.tsx`.
  - Change root redirects in `website/docker/default.conf` from `302` to `301`.
  - Replace blocked Google Fonts with self-hosted/local font stack (mainland China compatibility) and localize Privacy Policy / Terms of Service across supported locales.
- **Verification**: `cd website && npm run build`

### Issue #D — `[Phase 4] GitHub Actions CI Pipeline & Deployment Safety Fixes`
- **Assigned**: `agent:codex` (`../wapro-slot-codex`)
- **Reviewer**: `agent:antigravity`
- **Scope**: `.github/workflows/ci.yml`, `deployment/`
- **Out of Scope**: `server/`, `extension/`, `desktop/`, `admin-portal/`, `website/`, `docs/COMMERCIAL_CONTRACT.md`
- **Goal**:
  - Add `.github/workflows/ci.yml` running on PRs to `main` (Go build + tests, extension tests/build, desktop security/layout tests, admin-portal build, website build).
  - Fix `deployment/scripts/deploy-website.sh` & `deploy-admin-portal.sh` backup/cleanup directory mismatch; add `STAGING_WEBSITE_ROOT` / `STAGING_WAPRO_APP_ROOT` to `deploy.config.example` so staging never overwrites prod; add MySQL off-host backup script (`deployment/scripts/backup-mysql.sh`) and post-deploy `/health` verification.
- **Verification**: `bash -n deployment/deploy.sh deployment/scripts/*.sh`

### Issue #E — `[Phase 4] Multi-Instance WebSocket Hub via Redis Pub/Sub & Non-Blocking Chat List`
- **Assigned**: `agent:codex` (`../wapro-slot-codex`, run as separate PR after Issue #D)
- **Reviewer**: `agent:antigravity`
- **Scope**: `server/internal/websocket/hub.go`, `server/internal/websocket/hub_test.go`, `server/internal/services/cloud_chat_message_service.go`, `server/internal/services/cloud_chat_message_service_test.go`
- **Out of Scope**: `server/internal/services/auth_service.go`, `server/internal/services/billing_service.go`, `server/internal/api/`, `extension/`, `desktop/`
- **Goal**:
  - Fix `Hub.GetClientCount()` data race and slice mutation race in `Hub.SendToUser` (`hub.go`).
  - Add optional Redis Pub/Sub cross-instance message relay in `websocket/hub.go` so multi-replica backend deployments route `SendToUser` commands across pods.
  - Replace blocking `s.redis.Keys(ctx, pattern)` in `cloud_chat_message_service.go` with `SCAN` or user chat-index sets.
- **Verification**: `cd server && go test -race ./internal/websocket ./internal/services`

### Issue #F — `[Phase 4] Commercial E2E Verification Suite & Wapro-App Cleanup`
- **Assigned**: `agent:zcode` (`../wapro-slot-zcode`)
- **Reviewer**: `agent:codex`
- **Scope**: `e2e/`, `wapro-app/`
- **Out of Scope**: `server/`, `extension/`, `desktop/`, `admin-portal/`, `website/`, `docs/COMMERCIAL_CONTRACT.md`
- **Goal**:
  - Create `e2e/` automated verification scripts covering the full Phase 2/3 lifecycle (register -> 14d trial -> bind WhatsApp -> AI credit decrement -> 429 quota block -> Stripe webhook upgrade -> cancellation downgrade) plus Playwright smoke tests for `website/` & `admin-portal/`.
  - Clean up `wapro-app/` duplicate config drift (`next.config.js` vs `.mjs`, `tailwind.config.js` vs `.ts`, untranslated login strings) and verify `npm run build`.
- **Verification**: `cd wapro-app && npm run build` and `e2e/` runner smoke check.

---

## Wave 2 Backlog (Staggered After Wave 1 `#A1` Merges)

### Issue #A2 — `[Phase 3] Extension Stage 3 UI Finish, Purple Injected Buttons & Dead Code Cleanup`
- **Assigned**: `agent:claude-code` (`../wapro-slot-claude`, **start only after `#A1` merges to `main`**)
- **Reviewer**: `agent:antigravity`
- **Scope**: `extension/`
- **Out of Scope**: `server/`, `desktop/`, `admin-portal/`, `website/`, `docs/COMMERCIAL_CONTRACT.md`
- **Goal**:
  - Redesign remaining 5 pages per `docs/EXTENSION_DESIGN_SPEC.md`: `MessageForwarding`, `StatsHistory`, `TodoList`, `CallLogs`, and `AIAnalysis` page header.
  - Recolor WhatsApp-injected buttons from green to Grape Purple `#5B3BEA` (`ModalManager.ts`, `ButtonStyleManager.ts`, `content.css`, etc.).
  - Unify the 3 conflicting titles for Credentials/Connected Accounts/External Systems.
  - Fix BulkMessage contact selector card height/jump on selection; audit & remove unused files (`BulkMessage/components/ContactSelector.jsx`, `BulkMessage/hooks/useCampaignStatsOriginal.js`, `KnowledgeBase/components/KnowledgeEntryForm.jsx`) if unreferenced.
  - Complete missing `es`/`pt` extension locale modules (`messageStats.js`, `plugins.js`).
- **Verification**: `cd extension && npx vitest run && npm run build:prod`

---

## Recommended Merge Train Order

1. **Wave 0 — PR #6** (Phase 1 security + Phase 2 Stripe billing + Governance & Design Spec) -> Squash Merge to `main`
2. **Wave 1 — Issue #D** (`.github/workflows/ci.yml` + `deployment/`) -> Enables PR CI gate
3. **Wave 1 — Issue #E** (`server/` WS Hub + Redis SCAN)
4. **Wave 1 — Issue #B** (`admin-portal/` self-serve `/register` & `/billing`)
5. **Wave 1 — Issue #C** (`website/` Pricing checkout funnel, fonts & legal i18n)
6. **Wave 1 — Issue #A1** (`extension/` + `desktop/` Fail-Closed paywall & Stripe upgrade UX)
7. **Wave 1 — Issue #F** (`e2e/` + `wapro-app/`)
8. **Wave 2 — Issue #A2** (`extension/` Stage 3 UI finish & purple injected buttons by Claude Code)
9. **Wave 2 — Stripe Live/Test Product Setup + Store Submissions** (Antigravity + Human Owner)

---

## Human-Owner Pre-Launch Checklist (Manual Action Required)

- [ ] **URGENT**: Rotate all production secrets ever committed to legacy `wa-plus-extension/deployment/k8s/wapro-server.yaml` (DB, JWT, R2/S3, OpenAI).
- [ ] Confirm CI signing certificates (`Developer ID`, `WIN_CSC_LINK`, notarization) and commercial MySQL/Redis provisioning.
- [ ] Create/verify Stripe Live/Test Products & Price IDs and set `STRIPE_*` environment variables in `server/`.
