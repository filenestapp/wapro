# Coordinator Failover & Hand-Back Procedure

Antigravity is the **Primary Coordinator**. Claude Code is the **Backup Coordinator**: it takes over when Antigravity is out of, or about to run out of, quota/rate limit, or is unavailable (outage), and hands coordination back once Antigravity recovers.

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
- **Who may transfer the lease**: on take-over, only (a) Antigravity's Handoff Note or (b) the Repository Owner's explicit `Claude 接管`. On hand-back, only Claude Code's Hand-Back Note; the owner's `交还` (or Antigravity asking for the lease) obliges Claude Code to post it promptly, and Antigravity waits for it (§4). The receiving agent moves the label as its first act; that move is its acceptance of the lease and the only point at which authority transfers. Sole exception: on hand-back, Antigravity posts a **Claim** comment before moving the label (§4); the Claim does not transfer authority. No agent takes the lease on its own judgment.

Updating the lease Issue (label, body, comments) is not a code change and needs no PR.

---

## 2. Take-Over (Antigravity → Claude Code)

Failover applies only when Antigravity is out of, or about to run out of, quota/rate limit, or is otherwise unavailable (outage).

| Type | When | What authorizes the transfer |
| --- | --- | --- |
| **Graceful** | Antigravity sees quota running low and can still write | Antigravity posts a **Handoff Note** that explicitly releases the lease to `agent:claude-code`, then stops coordinating |
| **Hard** | Antigravity is out of quota or unavailable (outage) and could not write a note | Repository Owner tells Claude Code: `Claude 接管` |

**Between release and acceptance** (graceful path): Antigravity stays lease holder but starts no new coordinator actions; agents continue only work already assigned. Claude Code accepts promptly, so the gap is short.

Once one of these authorizes the transfer, Claude Code:

1. Accepts the lease first: moves the label from `coordinator:antigravity` to `coordinator:claude-code`. Authority transfers at this label move.
2. Reads the latest Handoff Note (if any) and rebuilds state from GitHub: open Issues by `agent:*` label, open PRs (review status, CI status, mergeability), the merge-train order in `docs/ISSUE_BACKLOG.md`, and `./scripts/worktree-pool.sh status` when run on the owner's machine.
3. Rewrites the Issue body and posts a **Take-Over Note** comment citing what authorized the transfer (the Handoff Note or the owner's instruction).
4. Tells the Repository Owner what is in flight and what needs their approval next.

---

## 3. Backup Coordinator Powers

**Allowed while holding the lease**

- Ordering the merge train and proposing the next merge to the owner.
- Creating, splitting and assigning Issues (`agent:*` labels, scope, reviewer).
- Assigning reviewers, always to an agent other than the author:
  | PR author | Reviewer during failover |
  | --- | --- |
  | Claude Code | Codex |
  | Codex | Claude Code |
  | ZCode / Claude QA subagent | Codex |
  | Antigravity | Deferred until hand-back |

  If no independent reviewer is available, review is deferred; nothing is self-approved.
- Following CI and asking authoring agents for fixes.
- Dispatching Codex tasks via `./scripts/dispatch-agent.sh codex` on the owner's machine (Rule 7). For as long as Claude Code holds the lease, if Codex returns `75` (quota exhausted), `76` or any other failure, there is no subagent substitute for Codex work: the task stops, is listed as blocked in the lease Issue, and is reported to the owner.

**Not allowed (wait for Antigravity or the owner)**

- Approving `contract-change` Issues or editing `docs/COMMERCIAL_CONTRACT.md`.
- Changing governance rules (`AGENTS.md`, this file, PR/Issue templates) beyond keeping the lease Issue current.
- Taking over Antigravity's in-flight branches in `extension/` / `desktop/`. They are **frozen** until Antigravity's first Ack (§4) unless the owner opens a new Issue assigning the work elsewhere.
- Reviewing or approving its own PRs.

**ZCode during failover**: if the owner has enabled `zcode-cli`, ZCode keeps its QA role and the lease holder dispatches it. Otherwise ZCode runs as an Antigravity subagent and is unavailable too; QA is either paused or done by a Claude Code subagent, recorded honestly as `Execution Engine: claude-subagent (fallback: coordinator_failover)`. That subagent is limited to ZCode's QA scope (`e2e/`, cross-PR verification) and never reviews a PR authored by Claude Code.

**Unchanged**: every commit, push, PR, merge and branch deletion still needs explicit Repository Owner approval.

---

## 4. Hand-Back (Claude Code → Antigravity)

Triggers: the Repository Owner says `交还`, or Antigravity resumes and asks for the lease in a comment. Either way, Claude Code answers by posting the Hand-Back Note, which is the release that authorizes the transfer (§1).

Hand-back is two-phase, so there is never a moment with no coordinator:

1. Claude Code posts a **Hand-Back Note**: decisions made during failover (each marked *pending ratification*), in-flight Issues/PRs, frozen branches, open risks. **Claude Code still holds the lease** and marks the Issue body `hand-back pending`.
2. Whatever the trigger, and however long Antigravity takes to return, Claude Code keeps coordinating. It posts **every** decision made after the Hand-Back Note as a **Hand-Back Addendum** comment on the lease Issue, marked *pending ratification*, **before** acting on it. A decision with no posted addendum is not made.
3. When Antigravity is ready, it posts a **Claim** comment (the one pre-transfer exception to "label move first"; the Claim itself transfers no authority). From the Claim on, Claude Code makes no new decisions and posts a final addendum: either `no further decisions` or the last ones it made.
4. Antigravity moves the label to `coordinator:antigravity` and updates the Issue body. Authority transfers at that label move.
5. Only after the label move succeeds, Antigravity posts its first **Ack**, which ratifies or reverses every item in the Hand-Back Note and in every addendum posted before that Ack (including any posted after the label move). Ratifications, reversals and the resumption of frozen `extension/` / `desktop/` branches take effect from that Ack.

**Reconciliation**: the first Ack is the cutoff. If any addendum appears after the first Ack, Antigravity posts a follow-up Ack covering it. Until that follow-up Ack, the decision is treated as reversed.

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

**Hand-Back Addendum** (Claude Code, after the Hand-Back Note, before acting)

```markdown
### Hand-Back Addendum <n>: agent:claude-code
- **Time**: <YYYY-MM-DD HH:MM UTC>
- **Decision (pending ratification)**: …   <!-- or: no further decisions (final addendum after Claim) -->
```

**Claim** (Antigravity, before moving the label; transfers no authority)

```markdown
### Claim: agent:antigravity ready to resume
- **Time**: <YYYY-MM-DD HH:MM UTC>
```

**Ack** (Antigravity, after the label move; the first Ack is the cutoff)

```markdown
### Ack: agent:antigravity resumes coordination
- Covers: Hand-Back Note + Addenda 1…<n>   <!-- follow-up Ack: Addenda <n+1>… -->
- Ratified: …
- Reversed (follow-up Issue): …
```
