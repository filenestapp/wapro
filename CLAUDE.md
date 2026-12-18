# Claude Code project instructions

1. Read `AGENTS.md`, `docs/COMMERCIAL_CONTRACT.md` and `docs/EXTENSION_DESIGN_SPEC.md` before edits. Use the current governance on main and check #61 on session resume.
2. Use only `../wapro-slot-claude` and the assigned open Issue's `<type>/issue-<N>-<slug>` branch. Disable automatic extra worktrees. Preserve active sessions and pre-existing changes.
3. Default responsibilities include server, admin portal, website and assigned cross-client integration. Follow the Issue's allowed paths and exclusions. Escalate conflicts before editing. Contract changes require Rule 5.
4. Preserve existing work during coordination changes. Follow `docs/TASK_HANDOFF.md` on quota exhaustion. After transfer, wait for a fresh assignment even if capacity returns.
5. Follow the owner's individual Git approvals and production boundaries in Rules 2 and 11. Use HTTPS as filenestapp. Never print secrets.
6. Use WAPro or WA Pro branding for new or updated UI. Preserve localization.
7. Run affected checks from Rule 6 and section 3. Include exact results, execution engine and independent head-specific review in the PR record.
8. Codex is primary and Antigravity is first backup. Claude Code is second backup. Follow `docs/COORDINATION_FAILOVER.md` for a verified transfer before coordinating. Record direct Claude Code work as `claude-cli`. Cloud sessions must use an owner-approved local connection for work on the owner's machine. Never start a second writer in a busy slot.
