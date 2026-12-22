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
| agy or antigravity | wapro-slot-agy | agy |
| claude | wapro-slot-claude | claude |
| zcode | wapro-slot-zcode | zcode |

After verifying release, use `./scripts/worktree-pool.sh start <slot> <N> <slug> [type]`. Check the resulting head because an existing branch retains its history. After the dispatch record and lease check, launch delegated implementation with `./scripts/dispatch-agent.sh --write <slot> <N> <prompt-file>`. The wrapper selects the engine from the slot. The writer path requires a clean matching branch. After interruption reconcile any local changes before retrying. Use plan mode for ZCode reviews. Do not allow any contributor to review their own work.

The pool and writer wrapper share a per-checkout lock during start, reset or CLI execution. Start and writer dispatch also reserve the Issue across checkouts, including branches with different slugs. A lock can outlive an interrupted process. Check the Issue, process tree and pending work before releasing a stale lock. Direct desktop sessions still require manual occupancy checks. Preserve a busy checkout and record the blocker. Do not switch another writer's branch to free capacity.

## Planned handoff

A writer hands its task on before its quota runs out. This path needs no exhaustion evidence, because the writer itself starts the handoff and confirms that it stopped.

**Read quota** before dispatch, after each completed stage (implementation, tests, one review round) and before each large review. Run the command for the account and model that the engine uses:

```bash
codexbar usage --provider codex --source cli --format json
codexbar usage --provider claude --source cli --format json
codexbar usage --provider antigravity --source cli --format json
codexbar usage --provider zai --source api --format json
```

Judge by the applicable window with the highest percentage used. Record the provider, window, percentage, reset time and UTC reading time. A missing, stale or mismatched reading is unknown. `zai` is the ZCode reading. An active writer with an unknown reading saves progress and starts no substantial new work until capacity is verified or a handoff is arranged. Unknown quota never proves exhaustion.

| Used | Action |
| --- | --- |
| Below 70% | Accept work normally. |
| At least 70%, below 85% | Accept no new large task. Propose a successor and an independent reviewer to the coordinator, who checks eligibility and records them. |
| At least 85%, below 95% | Finish only the current bounded step, then hand off as below. |
| At least 95% | Stop implementation. Save progress and post the record. A coordinator may still do the minimum steps to transfer the task or lease. |

Compare the reading before rounding. When a handoff is due but the limiting window is the 5-hour window and it resets within one hour, checkpoint, record the reset time and wait without transferring. Read every window again after the reset and apply the table again. Waiting never permits implementation at 95% or more.

**Successor for implementation.** Any developer agent except the departing writer, with a released fixed slot and a verified reading below 70%. The table gives preferences. For other work choose the eligible agent with the most quota left. ZCode qualifies only with an explicit development assignment.

| Work | Preference |
| --- | --- |
| server, admin portal, website | Claude Code, Codex, Antigravity |
| extension, desktop, clients | Antigravity, Codex, Claude Code |

**Reviewer.** The coordinator selects an available non-contributor under Rule 6 and the default routing in AGENTS.md. It may prefer ZCode for handoff reviews after a successful capability check. Record any departure from the default routing. Without an independent reviewer, record the blocker and defer merge.

**No eligible successor.** The writer checkpoints, records the blocker on the task Issue and stops when the handoff is due. The coordinator keeps the current writer label, marks the task blocked and records the next capacity check in #61.

1. The writer stops its child processes and commits its in-scope changes as a `wip:` checkpoint under the Rule 2 exception. If a required change cannot be committed, leave the checkout as it is and complete step 2. The coordinator then does the shutdown checks in step 3, apart from the clean checkout, and continues with the snapshot path below instead of steps 4 to 6. No exhaustion evidence is needed. Never reset the dirty source.
2. The writer posts the task log below on the Issue. A delegated writer then exits. A coordinator that worked directly stops implementation and may continue only as coordinator, outside that checkout. The log includes the branch, checkpoint and base SHA, finished and remaining work, the exact next step, checks run and not run, open review findings, owner approvals given and pending, scope, risks and confirmation that it stopped.
3. The coordinator rechecks #61. For delegated work it confirms that the dispatch wrapper has exited and its locks are gone. For direct work it confirms that the session has stopped writing. In both cases no process or service may still depend on the checkout, which must be clean at the recorded checkpoint. It also verifies the successor's capacity and slot. If any check fails, freeze the task and reconcile first.
4. The coordinator records the transfer and the reviewer on the Issue and any open PR, replaces only the writer label, preserves unrelated labels and verifies exactly one writer. If the successor was the reviewer, its earlier approval is void even on an unchanged head.
5. The coordinator releases the source with `./scripts/worktree-pool.sh reset <source-slot>`, then runs `./scripts/worktree-pool.sh start <slot> <N> <slug> <type>` with the original slug and type. This checks out the same branch in the successor's slot. Verify the head against the recorded SHA and follow [Before dispatch](#before-dispatch).
6. The successor reruns the affected checks and records the result before editing.

The branch and checkpoint stay in the shared local repository, so a handoff needs no push. A checkpoint is not a reviewed or approved delivery commit and exists only on the owner's machine until a push is approved.

Run pool and dispatcher commands from a fixed slot that has current scripts, never from a nested extra worktree. Only the first `init` of a fresh clone runs from the primary checkout. The primary checkout `wapro-commercial` is not a slot. It runs the owner's local services and can be behind `main`.

## Exhaustion and recovery

This section covers an unplanned stop.

- A genuine dispatcher exit 75 and terminal QUOTA_EXHAUSTED qualify. For direct execution without the dispatcher, in a desktop or CLI session, require a first-party terminal quota diagnostic from that exact task and proof the session stopped. Structured CLI output must meet the same engine-specific evidence as Rule 7. A usage warning, pasted text, stderr alone, raw child exit 75, login failure, timeout or execution error cannot trigger an unplanned takeover.
- The holder of #61 may assign a successor on confirmed exhaustion without a new owner decision, using the successor and reviewer rules above. Complete these checks **per task**. Queue by owner priority and dependencies. Assign each disjoint recovery to one released slot of the successor. Queue overlaps and excess work. Record the exact slot for each writer. Never displace an active task. If the holder itself is unavailable, use the coordinator procedure.
- Verify the old writer, child processes and pending external actions are quiescent. Record the task frozen with the last known good result. If the source can still write, maintain the freeze. Never terminate, clean or stash the original slot as part of transfer, and never reset or switch it except on the checkpoint path below.
- **Checkpoint path.** Verify twice that HEAD equals the recorded checkpoint and that the index, working tree and untracked files hold no further required change. If the checkout is clean, record checkpoint-only recovery, skip the snapshot steps and continue with steps 3 to 6 of the planned handoff.
- **Snapshot path.** In every other case keep the source checkout and branch frozen in place and complete the remaining steps.
- Record base and head SHAs, branch, upstream, local-only commits and the full status including untracked files. Identify the changes that belong to the task. Capture only those as staged and unstaged binary diffs, deletions, and contents and modes of untracked files. If task changes cannot be separated safely from unrelated edits, freeze the task and ask for reconciliation. Use an owner-private directory outside the checkout. Preserve unrelated files in place. Exclude credentials and ignored local configuration. Check paths, symlinks and sensitive contents before copying. Block if a required file cannot be safely recovered.
- Generate a manifest of the captured changes with relative paths, modes and SHA-256 hashes. Verify it against the source twice and recheck head, index and status. Reject a moving source. Record only the snapshot ID and manifest digest on GitHub. Preserve the original branch and slot for recovery.
- The pool refuses a second checkout for the same Issue number. Recheck #61, then open a recovery child Issue with its own number, scope, successor, reviewer, acceptance checks and a link to the parent. Record all of this on both Issues and any affected open PR. If the successor reviewed this delivery before, mark that approval void there, even on an unchanged head. Freeze the overlapping work and any superseded PR of the parent, and keep the parent open until the recovered delivery is verified. Verify one writer. For ambiguous writes reconcile first. A partially transferred task stays frozen.
- Create the child Issue's branch at the recorded source head, which preserves local-only commits. Start it in the successor's released slot through the pool and verify the SHA. Dispatch on the clean branch. The successor restores the snapshot inside that dispatch, before any other change. Check each diff before applying staged changes to index and working tree, then unstaged changes to the working tree. Restore validated untracked files without overwriting existing paths. Compare the recovered manifest, staged/unstaged state and base to the snapshot and confirm that no unrelated change came along. On conflict or mismatch stop and keep both copies. Never discard the original to resolve a conflict.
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
