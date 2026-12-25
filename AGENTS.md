# WAPro multi-agent engineering governance

GitHub Issues and PRs are the durable project record. Check [the lease](https://github.com/filenestapp/wapro/issues/61) and the assigned Issue before acting. The coordinator is the verified lease holder under Rule 8.

## 1. Roles and default routing

| Agent | Fixed working directory | Default work | Independent reviewer in order of availability |
| --- | --- | --- | --- |
| Codex | `../wapro-slot-codex`, `../wapro-slot-codex-2`, `../wapro-slot-codex-3` | Architecture, governance, CI, deployment and cross-module delivery | Antigravity, Claude Code, independent ZCode |
| Antigravity | `../wapro-slot-agy` | Extension, desktop and commercial clients | Codex, Claude Code |
| Claude Code | `../wapro-slot-claude` | Server, admin portal, website and cross-client integration | Codex, Antigravity |
| ZCode | `../wapro-slot-zcode` | Independent QA, E2E, regression, cross-PR verification and explicitly assigned development | Codex, Antigravity |

The Repository Owner decides product direction, commercial terms, priorities and approvals. The lease holder coordinates work, contracts, review and merge order. Module defaults guide assignment. The open Issue determines the actual write scope. Codex can implement in any module within that scope.

## 2. Rules

1. **No Issue, No Branch, No Code.** Work on an open GitHub Issue with a named writer, allowed paths, exclusions and acceptance checks. Use `<feat|fix|chore|docs|test>/issue-<N>-<slug>`. Never develop or commit on main. Include `Closes #<N>` in the PR title and body. Split partial work into scoped child Issues so unfinished parent work stays open.

2. **Individual approvals.** Obtain explicit owner approval separately for each commit, push, PR creation, squash merge, branch deletion and worktree removal. One approval covers one action. **Standing exception:** the assigned writer may make local checkpoint commits, prefixed `wip:`, on its own Issue branch after checking the diff for secrets, local configuration and unrelated files. It covers no push, PR, merge, branch deletion or commit on main. Push via HTTPS to `https://github.com/filenestapp/wapro` as `filenestapp` with `gh auth git-credential`. Never switch to SSH, import legacy repository history, or expose secrets. Builds change no tracked files. Preserve pre-existing changes.

3. **Six fixed slots.** Check `./scripts/worktree-pool.sh status` and verify the slot is released, clean, free of live processes and based on the intended upstream before starting. Use `./scripts/worktree-pool.sh start <slot> <N> <slug> [type]`. Never create per-task worktrees. After squash merge, fetch with `git fetch --prune origin` and use `./scripts/worktree-pool.sh reset <slot>` only on the released slot. The coordinator also releases a source slot this way in a handoff under Rule 9. Reset retains branches. Delete each local or remote branch only with specific owner approval. Inventory existing extra trees without disturbing active sessions.

   - Use `codex` (alias `codex-1`), `codex-2` and `codex-3` for up to three concurrent Codex tasks. The coordinator routes work without a seventh slot. Keep `agy` (alias `antigravity`), `claude` and `zcode` available to their respective agents.
   - The primary checkout `wapro-commercial` is not a slot. It stays on `main` and runs the owner's local services. No agent develops, switches branches or resets there. Update it only with owner approval and by fast-forward. `git config core.hooksPath .githooks` makes Git refuse commits on `main` and in this checkout. The hook does not cover `git am` or a checked-out branch without `.githooks`. After a refused merge, run `git merge --abort`.
   - All six may run concurrently on distinct Issues, branches and disjoint files. Give each task its own build output, ports and test data. Record the slot, branch, base and writer in GitHub before dispatch. Queue conflicting tasks or tasks without a free slot. A second Codex session cannot independently approve a Codex contribution.

4. **Scope isolation.** One writer per task and overlapping file set. Respect Issue exclusions. Coordinate scope changes or split an Issue before editing another module. Preserve current assignments through a lease change. A takeover requires Rule 9.

5. **Contract and design.** Read `docs/COMMERCIAL_CONTRACT.md` before implementing API calls, error handlers or cross-app links. Changes require an explicit Issue scope, a `contract-change` label and documented approval from the lease holder. If the lease holder authors that change, obtain independent contract review and owner approval. Read `docs/EXTENSION_DESIGN_SPEC.md` before changing extension UI or injected content.

6. **Build, CI and independent review.** Run affected checks locally before opening a PR. Record exact commands and results in the PR template. For docs-only work select “docs-only: no product build affected” with validation evidence. CI runs only the jobs a change affects (`scripts/ci-affected.sh`) and all jobs once a day on main. Require every selected GitHub Actions job green on the current head. A job that the selection skipped counts as passed. A failed or cancelled run does not. The coordinator opens an Issue for a failed daily run before the next merge. The only alternative to green CI is an explicit owner CI waiver linked in the template. A CI waiver covers CI only. Require the designated independent reviewer's latest formal PR comment on the current head to say `Reviewer Agent: agent:<name>`, `Execution Engine: <engine>`, `Head: <SHA>`, `Verdict: APPROVE | REQUEST_CHANGES` and give results for all four checks below. Only APPROVE permits merge. New pushes require new review. No contributor, takeover author, or subagent of an author may approve their own work. Defer merge if no independent reviewer is available.
   1. Scope compliance against the Issue.
   2. Commercial contract and extension design alignment.
   3. Build and test evidence for the affected code.
   4. No hardcoded secrets, private IPs, mock stubs in product code or legacy WA Plus branding.

7. **Execution and attribution.** The current coordinator may execute their own assigned work directly in their fixed slot. Never recursively dispatch the same task. For delegated implementation use `./scripts/dispatch-agent.sh --write <slot> <issue-number> <prompt-file>` after the Rule 10 record. The dispatcher checks the slot and Issue branch and holds a writer lock until exit. Use the original `./scripts/dispatch-agent.sh <agy|claude|codex|zcode> <prompt-file> [workdir]` form only for read-only review or diagnostics. Direct sessions and older scripts do not hold this lock. Always check live sessions and the Issue record. Preserve active desktop sessions. Record real engine and agent for each contribution and review, including `codex-session`, `codex-cli`, `antigravity`, `agy-cli`, `claude-cli` or `zcode-cli`. Explicitly identify any separately authorized subagent and parent. Never pass off an author-controlled subagent as independent QA.
   - Require Python 3. Read the wrapper exit and final status together. Exit 75 requires the CLI's own structured failure (Claude final result or main assistant error, Codex turn.failed or top-level error, AGY terminal individual quota). Command output and task text cannot authorize takeover.
   - Exit 76 indicates authentication failure, including a recognized Claude/Codex pre-session login diagnostic on stderr. Stderr never authorizes quota recovery. Report auth, permission, transport, execution and unclassified failures without silent substitution. Verify partial effects before retrying. ZCode runs in plan mode for independent review. Only an explicit ZCode writer assignment uses edit mode. Schedule its review work separately and name another independent reviewer for its own code. Unknown results block that check.

8. **Single coordinator.** [The transfer procedure](docs/COORDINATION_FAILOVER.md) governs #61. Recheck the single lease label and active period before every coordination write. Only the verified holder coordinates, with the same authority whichever agent it is. The owner names the holder among Codex, Antigravity and Claude Code and may move the role at any time. There is no primary, backup order or automatic hand-back. The only transfer without a new owner decision is the low-quota transfer in section 2 of that procedure. Never infer authority from quota exhaustion, an idle window, a message or an outdated checkout.

9. **Quota handoff and takeover.** Follow [the handoff procedure](docs/TASK_HANDOFF.md). In a planned handoff the current writer passes its task on before its quota runs out. An unplanned takeover requires confirmed exhaustion. The successor must meet that procedure's eligibility rules. The coordinator records the new writer and an independent reviewer on the Issue before the successor edits. Every past or current writer counts as a contributor and cannot review, and any earlier approval by a successor is void. Queue overlapping tasks or work without an eligible successor. No automatic transfer back.

10. **Durable task tracking.** The coordinator records dispatch intent on the Issue before launching anything, then records outcome, branch, scope, writer, reviewer, checks, blockers, approvals and next step. Track the queue and uncertain actions in #61. Reconcile interrupted operations before repeating them.

11. **Release boundary.** Distinguish local, CI, merged, deployed and end-to-end verified results. Obtain separate explicit owner authorization for production deployment, database changes, billing settings and feature activation. Preserve live processes and credentials through handoffs.

## 3. Standard verification commands

| Module | Verification command |
| --- | --- |
| server | `cd server && go build ./... && go test ./...` |
| extension | `cd extension && npm test && npm run build:prod` |
| desktop | `cd desktop && npm test` |
| admin-portal | `cd admin-portal && npm run build` |
| website | `cd website && npm run build` |
| wapro-app | `cd wapro-app && npm run build` |
| e2e | `cd e2e && npm run test:unit && npm run test:lifecycle:dry-run` |
| Governance scripts | `bash scripts/dispatch-agent.test.sh && bash scripts/worktree-pool.test.sh && bash scripts/ci-affected.test.sh && bash scripts/commit-guard.test.sh` |
