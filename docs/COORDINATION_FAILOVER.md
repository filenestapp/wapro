# Coordinator Failover & Hand-Back Procedure

Antigravity is the **Primary Coordinator**. Claude Code is the **Backup Coordinator**: it takes over when Antigravity cannot work (quota or rate-limit exhaustion, outage) and hands coordination back once Antigravity recovers.

GitHub stays the single source of truth. No coordination state lives only in an agent's local memory.

---

## 1. Coordinator Lease (the marker)

- One **pinned GitHub Issue** titled `🧭 Coordinator Lease & Handoff Log` is the lease.
- Exactly one of these labels is on it at any time:
  - `coordinator:antigravity`: Antigravity is coordinating (default).
  - `coordinator:claude-code`: Claude Code is coordinating (failover).
- The **Issue body** holds the current state only (template in §5). The coordinator keeps it up to date.
- Every take-over and hand-back is a **comment** on that Issue (templates in §5). The comment history is the audit log.
- Before any coordination action, an agent checks the lease label. An agent that does not hold the lease must not perform coordinator actions.

Updating the lease Issue (label, body, comments) is not a code change and needs no PR.

---

## 2. Take-Over (Antigravity → Claude Code)

Triggers:

| Type | When | Who starts it |
| --- | --- | --- |
| **Graceful** | Antigravity sees quota running low | Antigravity posts a **Handoff Note** comment, then stops coordinating |
| **Hard** | Antigravity is already out of quota and could not write a note | Repository Owner tells Claude Code: `Claude 接管` |

Claude Code then:

1. Reads the latest Handoff Note (if any).
2. Rebuilds state from GitHub: open Issues by `agent:*` label, open PRs (review status, CI status, mergeability), the merge-train order in `docs/ISSUE_BACKLOG.md`, and `./scripts/worktree-pool.sh status` when run on the owner's machine.
3. Moves the label from `coordinator:antigravity` to `coordinator:claude-code`, rewrites the Issue body, and posts a **Take-Over Note** comment.
4. Tells the Repository Owner what is in flight and what needs their approval next.

---

## 3. Backup Coordinator Powers

**Allowed while holding the lease**

- Ordering the merge train and proposing the next merge to the owner.
- Creating, splitting and assigning Issues (`agent:*` labels, scope, reviewer).
- Assigning reviewers. PRs normally reviewed by Antigravity are reviewed by **Codex** during failover.
- Following CI and asking authoring agents for fixes.
- Dispatching Codex tasks via `./scripts/dispatch-agent.sh codex` on the owner's machine (Rule 7).

**Not allowed (wait for Antigravity or the owner)**

- Approving `contract-change` Issues or editing `docs/COMMERCIAL_CONTRACT.md`.
- Changing governance rules (`AGENTS.md`, this file, PR/Issue templates) beyond keeping the lease Issue current.
- Taking over Antigravity's in-flight branches in `extension/` / `desktop/`. They are **frozen** until hand-back unless the owner opens a new Issue assigning the work elsewhere.
- Reviewing or approving its own PRs.

**ZCode during failover**: ZCode runs as an Antigravity subagent, so it is unavailable too. QA is either paused or done by a Claude Code subagent, recorded honestly as `Execution Engine: claude-subagent (fallback: coordinator_failover)`.

**Unchanged**: every commit, push, PR, merge and branch deletion still needs explicit Repository Owner approval.

---

## 4. Hand-Back (Claude Code → Antigravity)

Triggers: the Repository Owner says `交还`, or Antigravity resumes and asks for the lease in a comment.

1. Claude Code posts a **Hand-Back Note**: decisions made during failover (each marked *pending ratification*), in-flight Issues/PRs, frozen branches, open risks.
2. Claude Code moves the label back to `coordinator:antigravity` and updates the Issue body.
3. Antigravity reads the note and replies with an **ack** comment, ratifying or reversing each pending decision. The hand-back is complete on that ack.

If a decision is reversed, Antigravity opens a follow-up Issue; nothing is reverted silently.

---

## 5. Templates

**Lease Issue body**

```markdown
**Current coordinator**: agent:<antigravity|claude-code>
**Since**: <YYYY-MM-DD HH:MM UTC>
**Reason**: <normal | quota_exhausted | outage>

### In flight
- #<N> <title>: <state, next step, owner>

### Merge train (next 3)
1. #<N>
### Waiting on Repository Owner
- <approval needed>
### Frozen
- <branch / Issue frozen during failover>
```

**Handoff / Take-Over / Hand-Back comment**

```markdown
### <Handoff Note | Take-Over Note | Hand-Back Note>: agent:<from> → agent:<to>
- **Time**: <YYYY-MM-DD HH:MM UTC>
- **Trigger**: <graceful | hard (owner: "Claude 接管") | owner: "交还" | Antigravity resumed>
- **In flight**: #<N> …
- **Decisions made (pending ratification)**: …
- **Frozen / blocked**: …
- **Risks / open questions**: …
```

**Ack comment**

```markdown
### Ack: agent:antigravity resumes coordination
- Ratified: …
- Reversed (follow-up Issue): …
```
