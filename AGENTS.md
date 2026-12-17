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
   - **Honest Execution Attribution**: Every PR description and review comment must accurately record `Execution Engine` (`antigravity | claude-cli | codex-cli | antigravity-subagent (fallback: quota_exhausted) | claude-subagent (fallback: coordinator_failover) | zcode-cli`; `claude-subagent` is only valid for ZCode QA under Rule 8). Never attribute an Antigravity subagent execution as `claude-cli` or `codex-cli`.
   - Note: `agent:zcode` uses an Antigravity QA Subagent in `../wapro-slot-zcode` unless the Repository Owner re-enables `zcode-cli`.

8. **Coordinator Failover (Backup Coordinator)**
   - Antigravity is the Primary Coordinator; Claude Code is the Backup Coordinator. Failover applies only when Antigravity is out of, or about to run out of, quota/rate limit, or is otherwise unavailable (outage).
   - **Lease**: the current coordinator is whoever holds the `coordinator:<agent>` label on the pinned `🧭 Coordinator Lease & Handoff Log` Issue. Only the lease holder performs coordinator actions.
   - **Who may transfer the lease**: on take-over, a transfer is authorized by (a) Antigravity's Handoff Note or (b) the Repository Owner's explicit `Claude 接管`. On hand-back, it is authorized only by Claude Code's Hand-Back Note; the owner's `交还` (or Antigravity asking for the lease) obliges Claude Code to post that note promptly, and Antigravity waits for it. The receiving agent then moves the label as its first act (sole exception: on hand-back, Antigravity posts a Claim comment first); moving the label is how it accepts the lease, and authority transfers only at that move.
   - **No gap, no overlap**: authority moves only at the label move. On a graceful take-over, between Antigravity's Handoff Note and the label move, Antigravity remains lease holder but starts no new coordinator actions. During a pending hand-back, Claude Code keeps full coordinator authority until Antigravity moves the label, and posts every further decision as a Hand-Back Addendum on the lease Issue before acting on it. Antigravity posts a Claim before moving the label; from the Claim, Claude Code makes no new decisions. Antigravity's first Ack (posted after the label move) must cover the note and every addendum posted before that Ack; any addendum posted after the first Ack is treated as reversed until a follow-up Ack covers it (see `docs/COORDINATION_FAILOVER.md` §4).
   - **Hand-back is two-phase**: Claude Code posts a Hand-Back Note but keeps the lease until Antigravity moves the label itself. If Antigravity is still unavailable, Claude Code stays lease holder (`hand-back pending`). Antigravity's ratification of failover decisions and the resumption of frozen branches take effect only from its first Ack, which it posts after the label is on `coordinator:antigravity`.
   - **Limits while Claude Code holds the lease**: no `contract-change` approval, no governance changes, no taking over Antigravity's in-flight `extension/` / `desktop/` branches. Owner approval rules (Rule 2) are unchanged.
   - **Independent review**: no agent reviews its own PR. During failover, Claude Code-authored PRs are reviewed by Codex, and Codex-authored PRs by Claude Code. Antigravity-authored PRs wait for hand-back. If no independent reviewer is available, review is deferred; it is never self-approved.
   - **Dispatch under Rule 7**: Claude Code, as Coordinator, dispatches Codex via `./scripts/dispatch-agent.sh codex`. For as long as Claude Code holds the lease, if Codex returns `75` (or `76` / any failure) there is no subagent substitute for Codex work: Claude Code stops that task, records it as blocked on the lease Issue and reports to the Repository Owner.
   - **ZCode QA**: if the owner has enabled `zcode-cli`, ZCode keeps its QA role and is dispatched by the lease holder. Otherwise ZCode (an Antigravity subagent) is unavailable during failover, and QA is paused, or run by a Claude Code subagent recorded as `Execution Engine: claude-subagent (fallback: coordinator_failover)`. That subagent is limited to ZCode QA scope (`e2e/`, cross-PR verification) and never reviews a PR authored by Claude Code.
   - Full procedure and templates: `docs/COORDINATION_FAILOVER.md`.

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
