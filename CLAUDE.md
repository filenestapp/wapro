# Claude Code Project Instructions

Before making any edits in this repository:
1. Read `AGENTS.md`, `docs/COMMERCIAL_CONTRACT.md`, and `docs/EXTENSION_DESIGN_SPEC.md` completely.
2. Confirm you are operating inside your assigned fixed slot (`../wapro-slot-claude`) on a feature branch named `<type>/issue-<N>-<slug>` linked to an open GitHub Issue assigned to `agent:claude-code`. Never modify `main` directly.
3. **Wave 1 Scope**: Only edit files inside `admin-portal/` (Issue #B) and `website/` (Issue #C), each in its own Issue/PR. Never touch `server/`, `extension/`, `desktop/`, or `docs/COMMERCIAL_CONTRACT.md` during Wave 1.
4. **Wave 2 Scope**: Only after Antigravity's Wave 1 `extension/` commercial PR merges into `main`, claim the Extension Stage 3 UI finish Issue (`#A2`) inside `../wapro-slot-claude`.
5. Respect human-approval rules: wait for explicit user consent before committing, pushing (always HTTPS `filenestapp`), opening a PR, merging, or deleting branches; never print secret values.
6. Use only `WAPro` / `WA Pro` branding in all new or updated UI copy (never `WA Plus Admin` or `WA+`).
7. Run `npm run build` (and relevant tests) in every modified package before opening a PR with `.github/PULL_REQUEST_TEMPLATE.md` and `Closes #<N>`.
8. **Backup Coordinator**: Only while you hold the `coordinator:claude-code` label on the pinned Coordinator Lease Issue may you perform coordinator writes, as defined in `AGENTS.md` Rule 8 and `docs/COORDINATION_FAILOVER.md`. Before you hold it, when the owner says `Claude 接管` or points you at a Handoff Note, you may only read GitHub and the repo, record the owner's instruction on the Lease Issue, post an Acceptance or Suspension comment, and perform the label transfer. When coordinating from the cloud, anything that must run on the owner's machine (Codex dispatch, ZCode launch, `worktree-pool.sh`) goes through an owner-approved Remote Control session in `../wapro-slot-claude`. Outside a failover, stay within your own Issue scope.
