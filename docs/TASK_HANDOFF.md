# Preserving work during task transfer

A task has one writer. A coordinator change by itself never changes the task writer. Use the GitHub Issue for the durable record and keep private snapshots on the owner's machine.

## Before dispatch

1. Verify #61, the open task, permitted paths, exclusions, reviewer, required contract approvals and fixed slot. Check branch, base SHA, staged/unstaged/untracked status, running sessions and overlapping assignments. Stop on an occupied slot or unresolved dispatch.
2. Post a unique dispatch ID with period, Issue, writer, engine, slot, scope, base, expected results and start time **before** launch. Re-read the lease. Run the assigned CLI once or record direct coordinator execution. Record the process/session reference locally and link the outcome on the Issue. Do not publish tokens, raw prompts, credentials or private logs.
3. On interruption, match that ID with live sessions, branches, commits, open PRs and local changes. A missing completion record means uncertain. Verify whether any action already happened before retrying.

## Fixed worktree routing

Run `./scripts/worktree-pool.sh init` to provision missing permanent checkouts from the current upstream. Existing worktrees stay in place. The pool refuses unexpected registrations or foreign directories. Check `status` and the actual upstream SHA before allocating. Each concurrent writer needs a distinct Issue, branch, checkout and file scope. A review slot is occupied while reviewing.

| Slot | Checkout | CLI |
| --- | --- | --- |
| codex or codex-1 | wapro-slot-codex | codex |
| codex-2 | wapro-slot-codex-2 | codex |
| codex-3 | wapro-slot-codex-3 | codex |
| agy | wapro-commercial | agy |
| claude | wapro-slot-claude | claude |
| zcode | wapro-slot-zcode | zcode |

After verifying release, use `./scripts/worktree-pool.sh start <slot> <N> <slug> [type]`. Check the resulting head because an existing branch retains its history. After the dispatch record and lease check, launch delegated implementation with `./scripts/dispatch-agent.sh --write <slot> <N> <prompt-file>`. The wrapper selects the engine from the slot. The writer path requires a clean matching branch. After interruption reconcile any local changes before retrying. Use plan mode for ZCode reviews. Do not allow any contributor to review their own work.

The pool and writer wrapper share a per-checkout lock during start, reset or CLI execution. Start and writer dispatch also reserve the Issue across checkouts, including branches with different slugs. A lock can outlive an interrupted process. Check the Issue, process tree and pending work before releasing a stale lock. Direct desktop sessions still require manual occupancy checks. Preserve a busy checkout and record the blocker. Do not switch another writer's branch to free capacity.

## Exhaustion and recovery

- A genuine dispatcher exit 75 and terminal QUOTA_EXHAUSTED qualify. For an existing desktop session require a first-party terminal quota diagnostic from that exact task and proof the session stopped. A usage warning, pasted text, stderr alone, raw child exit 75, login failure, timeout or execution error cannot trigger takeover.
- When Codex holds #61 it may take over Antigravity, Claude Code or both on confirmed exhaustion without a new owner decision. Complete these checks **per task**. Queue by owner priority and dependencies. Assign each disjoint recovery to one released Codex slot (codex, codex-2 or codex-3). Queue overlaps and excess work. Record the exact slot for each writer. Never displace an active task. If Codex itself is unavailable, use the coordinator procedure.
- Verify the old writer, child processes and pending external actions are quiescent. Record the task frozen with the last known good result. If the source can still write, maintain the freeze. Never terminate, reset, clean, stash or switch the original slot as part of transfer.
- Capture base and head SHAs, branch, upstream, local-only commits, status including untracked files, staged and unstaged binary diffs, deletions and the contents and modes of in-scope untracked files. Use an owner-private directory outside the checkout. Preserve unrelated files in place. Exclude credentials and ignored local configuration. Check paths, symlinks and sensitive contents before copying. Block if a required file cannot be safely recovered.
- Generate a manifest with relative paths, modes and SHA-256 hashes. Verify it against the source twice and recheck head, index and status. Reject a moving source. Record only the snapshot ID and manifest digest on GitHub. Preserve the original branch and slot for recovery.
- Recheck #61, record the frozen source and proposed successor on the Issue, replace only the writer label while preserving unrelated labels and verify one writer. Recheck the scope and reviewer. For ambiguous writes reconcile first. A partially transferred task stays frozen.
- Start a distinct Issue branch in the assigned, released Codex slot through the pool. For a new, clean branch use the recorded source head as the recovery base before applying changes. Preserve local-only commits. Check each diff before applying staged changes to index and working tree, then unstaged changes to the working tree. Restore validated untracked files without overwriting existing paths. Compare the recovered manifest, staged/unstaged state and base to the snapshot. On conflict or mismatch stop and keep both copies. Never discard the original to resolve a conflict.
- Record recovery verification and activate the new writer. Preserve original authorship. Rerun builds, tests and affected workflows. Require independent current-head review by an agent who contributed no code. A recovered agent waits for explicit reassignment. All Git and production approvals remain separate.

## Task log

```markdown
- Period / operation ID / Issue / UTC:
- State: planned | running | uncertain | frozen | recovering | active | review | blocked | done
- Source and successor / engines / evidence of stop:
- Slot / branch / base / head / permitted paths / exclusions:
- Snapshot ID / manifest digest / recovery verification:
- Completed work / checks / unverified claims / blockers:
- Reviewer / current head / approval links / next action:
```
