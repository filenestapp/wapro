# WAPro Multi-Agent Engineering Governance

This repository is developed in parallel by **4 AI coding agents** coordinated around **GitHub Issues & Pull Requests** as the single source of truth.

---

## 1. Roles & Ownership

| Role / Agent | Fixed Directory Slot | Primary Ownership (Exclusive Scope) | Primary Reviewer |
| --- | --- | --- | --- |
| **Repository Owner (Human)** | — | Approves priorities & merges PRs to `main` | — |
| **Antigravity (Primary Coordinator + Clients)** | `wapro-commercial/` (main checkout) | Governance, `docs/COMMERCIAL_CONTRACT.md`, `extension/` (Wave 1 commercial logic), `desktop/`, Stripe/`server/` billing adjustments | Claude Code / ZCode |
| **Claude Code (Backup Coordinator)** | `../wapro-slot-claude` | Wave 1: `admin-portal/`, `website/`; Wave 2 (after Issue #A1 merges): `extension/` Stage 3 UI finish | Antigravity / ZCode |
| **Codex** | `../wapro-slot-codex` | `.github/`, `deployment/`, `server/internal/websocket/hub.go`, `server/internal/services/cloud_chat_message_service.go` | Antigravity |
| **ZCode** | `../wapro-slot-zcode` | `e2e/`, `wapro-app/`, cross-PR verification & QA | Codex / Antigravity |

---

## 2. Non-Negotiable Rules

1. **No Issue, No Branch, No Code**
   - Every change must correspond to an open GitHub Issue `#N`.
   - Never commit directly to `main`. Branch naming is strictly `<feat|fix|chore|docs|test>/issue-<N>-<short-slug>`.
   - PR titles and descriptions must reference `Closes #<N>`.

2. **Explicit Human Approval & Git Hygiene**
   - Commit, push, open PR, merge, and branch deletion require explicit owner approval (one approval covers one action).
   - Always push via **HTTPS** (`https://github.com/filenestapp/wapro` using `gh auth git-credential` as `filenestapp`); do **not** switch remote URLs to SSH.
   - Never print secret values in logs, commits, or chat; never import git history from the legacy `wa-plus-extension` repository.
   - Revert unintended version bumps in `extension/version.json` / `manifest*.json` created by local test builds before committing.

3. **Fixed 4-Slot Worktree Pool (Zero Branch/Worktree Sprawl)**
   - **Never** create ad-hoc `git worktree add` directories per task.
   - Always claim and reset work inside your fixed slot using `./scripts/worktree-pool.sh`:
     - Start work: `./scripts/worktree-pool.sh start <slot> <issue-number> <slug> [type]`
     - After PR Squash-Merge: run `git fetch --prune origin` and `./scripts/worktree-pool.sh reset <slot>` so stale remote tracking refs do not accumulate.
     - Check hygiene: `./scripts/worktree-pool.sh status`
   - Maximum allowed local worktrees: `4` (main + 3 slots). Branches must be Squash-Merged and deleted immediately upon merge.

4. **Strict Scope Isolation**
   - Only create/modify/delete files inside the **Allowed Directories (Scope)** declared in your assigned GitHub Issue.
   - Never touch files in **Out of Scope**. If a task genuinely requires a cross-directory change, stop and ask the current Coordinator (the lease holder under Rule 8; normally **Antigravity**) to split or coordinate a follow-up Issue.

5. **Contract & Design Spec First**
   - Read `docs/COMMERCIAL_CONTRACT.md` before coding any API call, error handler, or cross-app link. Treat it as **read-only** unless your Issue carries the `contract-change` label approved by the Coordinator.
   - Read `docs/EXTENSION_DESIGN_SPEC.md` before modifying any `extension/` UI or injected content script.

6. **Mandatory Verification, Green CI & Cross-Review**
   - Run the module's build and test commands locally before opening a PR and paste exact results in the PR body.
   - **Green CI Gate**: All GitHub Actions CI jobs must pass before merging to `main` (never merge while CI is failing or still pending unless explicitly waived by the Repository Owner).
   - **No self-approval & Formal Review Traceability**: The authoring agent must never approve its own PR. The designated Reviewer agent must post a formal GitHub PR comment stating `Reviewer Agent: agent:<name>`, `Verdict: APPROVE | REQUEST_CHANGES`, and the 4-point checklist result:
     1. Scope compliance (no out-of-scope edits)
     2. Contract & design spec alignment (`docs/COMMERCIAL_CONTRACT.md`, `docs/EXTENSION_DESIGN_SPEC.md`)
     3. Build & tests pass cleanly
     4. No hardcoded secrets, private IPs, mock stubs, or legacy `WA Plus` branding

7. **CLI-First External Agent Dispatch & Quota-Only Subagent Fallback**
   - Every task/Issue assigned to `agent:claude-code` or `agent:codex` MUST be executed first via `./scripts/dispatch-agent.sh claude <prompt-file>` or `./scripts/dispatch-agent.sh codex <prompt-file>` (run with `BypassSandbox: true` from the Coordinator).
   - **Quota-Only Fallback**: Falling back to an Antigravity internal subagent (`invoke_subagent`) is **strictly forbidden** unless `./scripts/dispatch-agent.sh` exits with code **`75`** (`STATUS=QUOTA_EXHAUSTED`, `FALLBACK_ALLOWED=subagent`).
   - **Classification Source**: The dispatcher runs the CLIs in structured mode (`claude -p --output-format stream-json --verbose`, `codex exec --json`) and decides `75` / `76` only from the CLI's own final error event (Claude `result` `api_error_status` / assistant `error` category; Codex `turn.failed` / `error`). Task and command output never authorizes fallback. `python3` is required; without it no run is classified as quota exhaustion.
   - **No Silent Fallback on Non-Quota Failures**: If the CLI fails due to missing binary, expired login (`exit 76` / `STATUS=AUTH_REQUIRED`), sandbox denial, or task/runtime error (`FALLBACK_ALLOWED=false`), the Coordinator must stop and report the error to the Repository Owner rather than silently substituting an Antigravity subagent.
   - **Honest Execution Attribution**: Every PR description and review comment must accurately record `Execution Engine` (`antigravity | claude-cli | codex-cli | antigravity-subagent (fallback: quota_exhausted) | antigravity-subagent (zcode-qa) | claude-subagent (fallback: coordinator_failover) | zcode-cli`; `antigravity-subagent (zcode-qa)` is routine ZCode QA, and `claude-subagent` is only valid for ZCode QA during failover under Rule 8). Work by ZCode in any mode is attributed to `agent:zcode` with its actual engine. Never attribute an Antigravity subagent execution as `claude-cli` or `codex-cli`.
   - Note: `agent:zcode` uses an Antigravity QA Subagent in `../wapro-slot-zcode` unless the Repository Owner re-enables `zcode-cli`.

8. **Coordinator Failover (Backup Coordinator)**
   - Antigravity is the Primary Coordinator; Claude Code is the Backup Coordinator. Failover applies only when Antigravity is out of, or about to run out of, quota/rate limit, or is fully or partially unavailable (outage).
   - **Lease**: the coordinator is the agent named by the `coordinator:<agent>` label on the pinned `🧭 Coordinator Lease & Handoff Log` Issue. Only the lease holder performs coordinator writes, and it re-checks the label before each one. Authority transfers only at a verified, atomic label change.
   - **Transfer records** (valid only for the current lease period, consumed by the transfer): take-over is authorized by Antigravity's Handoff Note (when it can still post) or by the Repository Owner's `Claude 接管` recorded on the Lease Issue (when it cannot); hand-back is authorized only by Claude Code's Hand-Back Note, which the owner's `交还` or Antigravity's request obliges Claude Code to post promptly.
   - **Hand-back**: Claude Code keeps full authority until Antigravity, after its Claim and Claude Code's closing addendum, moves the label. Ratification of failover decisions, deferred reviews and unfreezing of branches take effect only from Antigravity's first Ack.
   - **Limits while Claude Code holds the lease**: no `contract-change` approval, no governance changes, and all of Antigravity's in-flight branches and PRs (any directory, typically `extension/` / `desktop/`) are frozen (reassignment only via a new scoped Issue on a new branch in the assignee's own slot). No agent reviews its own PR. Codex failures (`75`, `76` or other) have no substitute and are reported as blocked. As an exception to Rule 7's dispatcher requirement, Claude Code's own tasks may run in its own Claude Code session while it holds the lease (recorded as `claude-cli`). Rules 2 and 4 and Wave restrictions are unchanged.
   - **Anomalies** (invalid label state, disputed records, a participant lost mid-transfer with no defined path): all coordinator writes stop, and the Repository Owner repairs the lease and logs a Repair comment; agents resume only after it.
   - The normative procedure, including failure handling, reviewer reassignment, ZCode QA modes and templates, is `docs/COORDINATION_FAILOVER.md`. Where this summary and that document differ, the document governs.

---

## 3. Standard Verification Commands

| Module | Verification Command |
| --- | --- |
| `server/` | `cd server && go build ./... && go test ./...` |
| `extension/` | `cd extension && npm test && npm run build:prod` |
| `desktop/` | `cd desktop && npm test` |
| `admin-portal/` | `cd admin-portal && npm run build` |
| `website/` | `cd website && npm run build` |
| `wapro-app/` | `cd wapro-app && npm run build` |
