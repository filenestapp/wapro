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

## Planned handoff

A writer hands its task on before its quota runs out. This path needs no exhaustion evidence, because the writer itself is present, starts the handoff and confirms that it stopped.

**Read quota** before dispatch, after each completed stage (implementation, tests, one review round) and before each large review. Judge by the tightest window.

```bash
codexbar usage --provider <codex|claude|antigravity> --source cli --format json
```

ZCode quota is not readable this way. Give ZCode review work that can be repeated, or short writer tasks. If a reading fails, record it as unknown and never assume free capacity.

| Used | Action |
| --- | --- |
| below 70% | Accept work normally. |
| from 70% | Accept no new large task. Name a successor and, if the successor was the reviewer, a new independent reviewer. |
| from 85% | Finish the current step, then hand off as below. |
| from 95% | Write no more code. Only save the checkpoint and post the record. |

If the tightest window is the 5-hour window and it resets within one hour, save a checkpoint and wait instead.

Prefer successors in this order. Skip an agent that has used 70% or more, has no released slot or whose quota is unknown.

| Work | Order |
| --- | --- |
| server, admin portal, website | Claude Code, Codex, Antigravity |
| extension, desktop, clients | Antigravity, Codex, Claude Code |
| review and QA | ZCode, then the non-contributor with the most quota left |

1. The writer stops its child processes and commits its in-scope changes as a `wip:` checkpoint under the Rule 2 exception. If something cannot be committed, use the snapshot steps in [Exhaustion and recovery](#exhaustion-and-recovery) for it.
2. The writer posts the task log below on the Issue. It includes the branch, checkpoint and base SHA, finished and remaining work, the exact next step, checks run and not run, open review findings, owner approvals given and pending, scope, risks and confirmation that it stopped.
3. The writer releases its clean slot with `./scripts/worktree-pool.sh reset <slot>`. The branch and checkpoint stay in the shared local repository, so no push is needed.
4. The coordinator verifies the lease, the checkpoint and the stopped writer, then replaces the writer label and records the successor and reviewer.
5. The successor runs `./scripts/worktree-pool.sh start <slot> <N> <slug> [type]` with the same slug and type, which checks out the same branch. It verifies the head against the recorded SHA, reruns the affected checks and records the result before editing.

A checkpoint commit is not a reviewed or approved delivery commit. It exists only on the owner's machine until a push is approved.

## Exhaustion and recovery

This section covers an unplanned stop.

- A genuine dispatcher exit 75 and terminal QUOTA_EXHAUSTED qualify. For an existing desktop session require a first-party terminal quota diagnostic from that exact task and proof the session stopped. A usage warning, pasted text, stderr alone, raw child exit 75, login failure, timeout or execution error cannot trigger an unplanned takeover.
- The holder of #61 may assign a successor on confirmed exhaustion without a new owner decision, using the successor order above. Complete these checks **per task**. Queue by owner priority and dependencies. Assign each disjoint recovery to one released slot of the successor. Queue overlaps and excess work. Record the exact slot for each writer. Never displace an active task. If the holder itself is unavailable, use the coordinator procedure.
- Verify the old writer, child processes and pending external actions are quiescent. Record the task frozen with the last known good result. If the source can still write, maintain the freeze. Never terminate, reset, clean, stash or switch the original slot as part of transfer.
- If the last checkpoint commit already holds all work, record its SHA and skip the snapshot. Otherwise capture base and head SHAs, branch, upstream, local-only commits, status including untracked files, staged and unstaged binary diffs, deletions and the contents and modes of in-scope untracked files. Use an owner-private directory outside the checkout. Preserve unrelated files in place. Exclude credentials and ignored local configuration. Check paths, symlinks and sensitive contents before copying. Block if a required file cannot be safely recovered.
- Generate a manifest with relative paths, modes and SHA-256 hashes. Verify it against the source twice and recheck head, index and status. Reject a moving source. Record only the snapshot ID and manifest digest on GitHub. Preserve the original branch and slot for recovery.
- Recheck #61, record the frozen source and proposed successor on the Issue, replace only the writer label while preserving unrelated labels and verify one writer. Recheck the scope and reviewer. For ambiguous writes reconcile first. A partially transferred task stays frozen.
- Start a distinct Issue branch in the successor's released slot through the pool. For a new, clean branch use the recorded source head as the recovery base before applying changes. Preserve local-only commits. Check each diff before applying staged changes to index and working tree, then unstaged changes to the working tree. Restore validated untracked files without overwriting existing paths. Compare the recovered manifest, staged/unstaged state and base to the snapshot. On conflict or mismatch stop and keep both copies. Never discard the original to resolve a conflict.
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
