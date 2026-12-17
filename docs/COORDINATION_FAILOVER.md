# Coordinator Failover & Hand-Back Procedure

Antigravity is the **Primary Coordinator**. Claude Code is the **Backup Coordinator**. Claude Code takes over only when Antigravity is out of quota/rate limit, is about to run out, or is otherwise unavailable (a full or partial outage). It hands coordination back once Antigravity recovers.

This document is the normative procedure behind `AGENTS.md` Rule 8. GitHub stays the single source of truth. No coordination state lives only in an agent's local memory. All Rule 2 owner approvals (commit, push, PR, merge, branch deletion) and all Wave scope restrictions stay in force throughout.

---

## 0. Terms

- **Lease Issue**: the pinned GitHub Issue `🧭 Coordinator Lease & Handoff Log`.
- **Lease label**: exactly one of `coordinator:antigravity` (default) or `coordinator:claude-code`, on the Lease Issue.
- **Lease holder**: the agent named by the lease label. Only the lease holder performs coordinator writes.
- **Lease period `P<k>`**: each successful transfer starts a new period, numbered in sequence (`P1`, `P2`, …). Every Note, Claim, Addendum and Ack names the period it belongs to.
- **Coordinator writes**: external actions that coordinate other agents. These are creating, splitting or assigning Issues, setting or changing a PR's Designated Reviewer, dispatching an agent CLI, ordering the merge train, and editing the Lease Issue. They are distinct from **implementation work**, which an agent does within its own already-assigned Issue scope and which continues normally across transfers.
- **Transfer record**: the record that authorizes a transfer. It is one of:
  - a **Handoff Note**, from Antigravity (graceful take-over);
  - an **Owner Instruction**, `Claude 接管`, recorded on the Lease Issue (hard take-over);
  - a **Hand-Back Note**, from Claude Code (hand-back).

  A transfer record is valid only for the current period `P<k>` and is **consumed** by the transfer it authorizes. Older records are historical context only.

---

## 1. Lease Rules

1. **Fresh lease check**: before **every** coordinator write, the agent re-reads the lease label. If it is not the holder, it does not write.
   - **Exception: transfer-protocol comments and the label transfer.** A non-holder may post these, but only as this procedure allows:
     - the Owner Instruction record (§2.1);
     - a Claim (§4.3);
     - an Acceptance (rule 4a);
     - a Suspension (rule 5);
     - the label transfer itself (rule 2).

     These are protocol steps, not coordination.
2. **Label transfer is one atomic replacement**. Read the Issue's current labels. Then set the full label list in a single call: `PUT /repos/{owner}/{repo}/issues/{n}/labels`, with the source lease label replaced by the target and every unrelated label kept. Never add and remove the lease labels in separate calls.
3. **Verify after every attempt**, including timeouts and errors. Re-read the Issue's labels:

   | Labels observed | Action |
   | --- | --- |
   | Only the target lease label | Transfer succeeded. Continue with the next step. |
   | Only the source lease label | Transfer did not happen. Retry, but only under the same still-valid transfer record. |
   | Both, neither, or the Issue is unreadable | **Transfer suspended**: see rule 5. |

4. **Authority transfers only at a verified label change.** The receiving agent makes the label change its first coordinator write. On hand-back there is one exception: Antigravity first posts a **Claim** (§4), which transfers no authority.

   4a. **Acceptance serializes the transfer against Withdrawal and Claim Expiry.** All transfer races are settled by the order of comments on the Lease Issue.
   - **Receiving agent, immediately before the label replacement:**
     - Re-read the Lease Issue.
     - If a Withdrawal (§2.4) or Claim Expiry (§4.4) has been posted for the record it relies on, abort.
     - Otherwise, post an **Acceptance** comment that links that record, then do the replacement.
   - **Releasing side:**
     - A Withdrawal or Claim Expiry is valid only if no Acceptance for the same record was posted before it.
     - Once an Acceptance exists, the releasing side may not withdraw or expire. It stays paused until the label shows the outcome. An unresolved replacement counts as **in flight**.
     - If the receiver posted an Acceptance but the label has not changed within 30 minutes, apply rule 5.
   - **Ties:** if an Acceptance and a Withdrawal or Claim Expiry both exist, the earlier comment wins. Earlier means lower comment id. The other side aborts. A label state that contradicts the winner is an anomaly under rule 5.
5. **Anomaly rule.** Any of the following puts the lease in **Transfer suspended**: an invalid label state, a dispute over which records are valid, or a required participant becoming unavailable mid-transfer when §2.4 or §4.4 gives no path. While suspended:
   - **Both agents** stop all coordinator writes. Implementation work continues.
   - The agent that noticed posts a **Suspension** comment describing the problem and links the latest valid transfer record. If the Lease Issue cannot be read or written, it reports the same content to the Repository Owner directly, in the owner's chat or project thread, and keeps retrying the Issue.
   - The **Repository Owner** repairs the state. The owner sets the lease label (or has an agent set it on the owner's explicit instruction). The owner then posts a **Repair** comment naming the lease holder and the new period `P<k+1>`. The Repair consumes every pending transfer record, Claim and Acceptance.
   - Agents resume coordinator writes only after reading the Repair comment and verifying that the label matches it. A participant that has disappeared is simply not named as holder. When it returns, it follows the Repair.
6. Editing the Lease Issue (labels, body, comments) is not a code change and needs no PR.

---

## 2. Take-Over (Antigravity → Claude Code)

### 2.1 Which path

| Path | When | Transfer record |
| --- | --- | --- |
| **Graceful** | Any qualifying trigger (quota low or exhausted, full or partial outage) **and** Antigravity can still post on GitHub | Antigravity's **Handoff Note** for `P<k>`, explicitly releasing to `agent:claude-code` |
| **Hard** | Any qualifying trigger **and** Antigravity cannot post a Handoff Note | **Owner Instruction**: the owner tells Claude Code `Claude 接管`. Before acting, Claude Code records it on the Lease Issue as an owner comment, or as a quote with a link to the owner's message. |

### 2.2 Starting the Claude Code session

The Repository Owner starts Claude Code in its fixed slot `../wapro-slot-claude`, or in the project's Claude cloud thread, and says `Claude 接管`. On the graceful path, the owner points Claude Code at the Handoff Note instead.

Before it holds the lease, Claude Code may only:
- read GitHub and the repo;
- record the Owner Instruction on the Lease Issue;
- post an Acceptance or a Suspension (§1 rules 4a and 5);
- perform the label transfer.

**Where Claude Code runs (Rule 7).**
- **Local**: Claude Code runs on the owner's machine in `../wapro-slot-claude`. It runs `./scripts/dispatch-agent.sh codex` itself.
- **Cloud**: the coordinator is the project's Claude cloud thread. It performs coordinator writes on GitHub directly. Anything that must run on the owner's machine goes through a Remote Control session the owner approves on that machine, opened in `../wapro-slot-claude`. That covers Codex dispatch, ZCode launch and `worktree-pool.sh`. If no such session is available, those tasks are listed under *Blocked*.
- **Claude Code's own work in the cloud**: implementation and review use a branch named under Rule 1, with Rule 2 approvals. The PR records `Worktree Slot: cloud (claude-code)` and `Execution Engine: claude-cli`.

### 2.3 Releasing side (graceful path)

Before posting the Handoff Note, Antigravity **drains** its coordinator writes. It either completes or cancels anything in progress. It lists anything whose outcome it cannot confirm under *Uncertain writes* in the note. After the note, Antigravity remains lease holder but makes no new coordinator writes.

### 2.4 Receiving side

1. **Accept**: post an Acceptance and transfer the label to `coordinator:claude-code` (§1 rules 2–4a). The new period `P<k+1>` starts.
2. **Reconcile**: for every *Uncertain write* in the Handoff Note, check GitHub for the actual outcome before issuing any conflicting action. On the hard path, also check Antigravity's recent coordinator writes (assignments, reviewer changes, dispatches) for ones that may have landed late.
3. **Rebuild state** from GitHub:
   - open Issues by `agent:*` label;
   - open PRs, with designated reviewer, review status on the current head, CI and mergeability;
   - the merge-train order in `docs/ISSUE_BACKLOG.md`;
   - `./scripts/worktree-pool.sh status`, when run on the owner's machine.
4. **Reassign reviewers** (§3.3), update the Lease Issue body, and post a **Take-Over Note**. The note links the transfer record it consumed, the reconciliation result and the reviewer changes.
5. Report to the owner what is in flight and what needs their approval next.

**Interrupted release**: if Claude Code has not accepted within **2 hours** of a Handoff Note, Antigravity may post a **Withdrawal**. It first verifies that `coordinator:antigravity` is still the label and that no Acceptance precedes it (§1 rule 4a). The Withdrawal consumes the note, and Antigravity then resumes coordinator writes. If Antigravity cannot withdraw and Claude Code cannot accept, apply §1 rule 5.

**Partially completed acceptance**: the label move succeeded but a later step (body update, Take-Over Note) failed. The new holder finishes the remaining steps; each can be re-run safely. It does not redo the transfer.

---

## 3. Backup Coordinator Powers (Claude Code holding the lease)

### 3.1 Allowed

- Ordering the merge train and proposing the next merge to the owner.
- Creating, splitting and assigning Issues (`agent:*` labels, scope, reviewer). Requests to cross scope (Rule 4) come to the lease holder.
- Following CI and asking authoring agents for fixes.
- **Dispatch (Rule 7)**:
  - Codex tasks go through `./scripts/dispatch-agent.sh codex` on the owner's machine. While Claude Code holds the lease, there is no substitute for Codex work: if Codex returns `75`, `76` or any other failure, the task stops, is listed under *Blocked* on the Lease Issue, and is reported to the owner.
  - Claude Code's own implementation and review tasks run in its own Claude Code session (`claude-cli`), or are dispatched with `./scripts/dispatch-agent.sh claude` when the owner's machine is used. Execution Engine is recorded accordingly.

### 3.2 Not allowed (wait for Antigravity or the owner)

- Approving `contract-change` Issues or editing `docs/COMMERCIAL_CONTRACT.md`.
- Changing governance rules (`AGENTS.md`, this file, PR/Issue templates) beyond keeping the Lease Issue current.
- **All of Antigravity's in-flight branches and PRs are frozen**, in any directory (typically `extension/` and `desktop/`), until Antigravity's first Ack (§4). No agent pushes to, rebases, resets, reviews, merges, closes or deletes them.
  - The owner may reassign that work only through a **new scoped Issue**. It is carried out in the assignee's own fixed slot, on a **new branch**, under Rule 2 and the current Wave restrictions. The original branch and PR stay frozen.
- Reviewing or approving its own PRs.

### 3.3 Reviewer assignments

No agent reviews its own PR. On take-over, the lease holder updates the **Designated Reviewer** of every open PR. It does this with a PR comment and, where one exists, the PR's reviewer field.

| PR author | Reviewer during failover |
| --- | --- |
| Claude Code | Codex |
| Codex | Claude Code |
| ZCode (any engine) | Codex |
| Antigravity | Frozen (§3.2); no reviewer change, review deferred until the first Ack |

- An existing formal sign-off (Rule 6) on the PR's **current head** stays valid. A new push requires a new sign-off from the reviewer currently designated.
- If no independent reviewer is available, review is deferred. Nothing is self-approved.
- **At the first Ack**, Antigravity goes through every open PR and posts a Designated Reviewer comment restoring the standard reviewer from `AGENTS.md` §1. One exception: a PR that already carries a valid failover sign-off on its current head keeps it until its next push.
- Deferred reviews of Antigravity's own PRs then proceed with their standard reviewers.
- The Ack lists each PR whose reviewer changed.

### 3.4 ZCode QA during failover

| ZCode mode | During failover | Execution Engine |
| --- | --- | --- |
| Owner has enabled `zcode-cli` | ZCode keeps its QA role and the lease holder launches it. `dispatch-agent.sh` supports only `claude` and `codex`, so the owner records ZCode's launch command and slot (`../wapro-slot-zcode`) in the Lease Issue body. If the CLI is unavailable, QA is paused and listed under *Blocked*. | `zcode-cli` |
| Default (Antigravity subagent) | Unavailable. QA is paused, or a Claude Code subagent does ZCode's QA, limited to `e2e/` and cross-PR verification. That subagent never reviews a PR authored by Claude Code. | `claude-subagent (fallback: coordinator_failover)` |

In both modes, ZCode QA performs **cross-PR QA only**. It is not a Designated Reviewer during failover.

---

## 4. Hand-Back (Claude Code → Antigravity)

### 4.1 Start

The trigger is the owner saying `交还`, or Antigravity asking for the lease in a comment. Either way, Claude Code promptly posts a **Hand-Back Note** for `P<k>`. The note is the only valid hand-back transfer record. Antigravity waits for it.

The note lists the following, each decision marked *pending ratification*:
- the decisions made during failover;
- in-flight Issues and PRs;
- frozen branches;
- Blocked items;
- Uncertain writes;
- open risks.

Claude Code **still holds the lease** and sets the body phase to `hand-back pending`.

### 4.2 While hand-back is pending

Claude Code keeps full coordinator authority, however long Antigravity takes. Before acting on any new decision, it posts that decision as a numbered **Hand-Back Addendum** (`A1`, `A2`, …), marked *pending ratification*. A decision without an addendum is not made.

### 4.3 Claim and closing

1. When ready, Antigravity posts a **Claim** for `P<k>`. The Claim transfers no authority.
2. Claude Code then drains its coordinator writes (§2.3) and stops making new decisions. It posts a **Closing Addendum** `A<n> (FINAL)`, which lists the addendum numbers `A1…A<n>` and any Uncertain writes. The Closing Addendum closes the decision list.
3. Antigravity posts an Acceptance and transfers the label to `coordinator:antigravity` (§1 rules 2–4a) **only after** it has verified that `A<n> (FINAL)` exists and that `A1…A<n>` are all present. Period `P<k+1>` starts at the verified label change.
4. Antigravity updates the body and posts its **first Ack**. The Ack ratifies or reverses every item in the Hand-Back Note and in `A1…A<n>`. Ratifications, reversals, resumed deferred reviews (§3.3) and unfreezing of branches take effect from the first Ack.

### 4.4 Failures and reconciliation

- **Interrupted Claim**: Antigravity may disappear after its Claim and before the label change. If so, after **2 hours** Claude Code may post a **Claim Expiry**, after first verifying that `coordinator:claude-code` is still the label and that no Acceptance precedes it (§1 rule 4a). The expiry consumes the Claim, and Claude Code resumes decisions with addenda continuing from `A<n+1>`. A new Claim then requires a new Closing Addendum.
- **Partially completed hand-back**: the label change succeeded but the body update or Ack failed. Antigravity finishes the remaining steps; each can be re-run safely. Until the first Ack is posted, nothing pending is ratified and frozen branches stay frozen. Antigravity's other coordinator writes may proceed.
- **Protocol violations found later**: one example is an addendum that is missing from `A1…A<n>` or was posted after `A<n> (FINAL)`, whether it is dated before or after the first Ack. Any decision found this way is treated as **reversed** until Antigravity covers it in a follow-up Ack. If the agents disagree, apply §1 rule 5; the owner decides.
- If a decision is reversed, Antigravity opens a follow-up Issue. Nothing is reverted silently.

---

## 5. Templates

**Lease Issue body**

```markdown
**Lease period**: P<k>
**Current coordinator**: agent:<antigravity|claude-code>
**Phase**: <normal | failover | hand-back pending | transfer suspended>
**Since**: <YYYY-MM-DD HH:MM UTC>
**Trigger**: <none | quota_low | quota_exhausted | outage | partial_outage>
**Active records**: Note <link> · Claim <link> · Closing Addendum <link> · Ack <link>
**ZCode mode**: <antigravity-subagent | zcode-cli: <launch command>, slot ../wapro-slot-zcode>

### In flight
- #<N> <title>: <state, next step, owner, designated reviewer>
### Merge train (next 3)
1. #<N>
### Blocked
- #<N>: <reason, e.g. codex exit 75>
### Waiting on Repository Owner
- <approval needed>
### Frozen
- <branch / PR frozen until first Ack>
```

**Handoff Note / Take-Over Note / Hand-Back Note**

```markdown
### <Handoff Note | Take-Over Note | Hand-Back Note> · P<k>: agent:<from> → agent:<to>
- **Time**: <YYYY-MM-DD HH:MM UTC>
- **Trigger**: <quota_low | quota_exhausted | outage | partial_outage | owner: "交还" | Antigravity asked>
- **Transfer record consumed** (Take-Over Note only): <link to Handoff Note or Owner Instruction>
- **In flight**: #<N> …
- **Decisions made (pending ratification)**: …
- **Uncertain writes**: …
- **Reviewer changes**: …
- **Blocked / Frozen**: …
- **Risks / open questions**: …
```

**Hand-Back Addendum**

```markdown
### Hand-Back Addendum A<n> · P<k>
- **Time**: <YYYY-MM-DD HH:MM UTC>
- **Decision (pending ratification)**: …
```

**Closing Addendum**

```markdown
### Hand-Back Addendum A<n> (FINAL) · P<k>
- **Covers**: Hand-Back Note + A1…A<n-1>
- **Uncertain writes**: …
```

**Claim / Acceptance / Withdrawal / Claim Expiry / Suspension / Repair** (Repair is posted by the Repository Owner)

```markdown
### <Claim | Acceptance | Withdrawal | Claim Expiry | Suspension | Repair> · P<k>: <agent:name | owner>
- **Time**: <YYYY-MM-DD HH:MM UTC>
- **Verified label**: <coordinator:…>
- **Refers to**: <link>
- **Details**: …
```

**Ack**

```markdown
### <First Ack | Follow-up Ack> · P<k+1>: agent:antigravity
- **Covers**: Hand-Back Note + A1…A<n>
- **Ratified**: …
- **Reversed (follow-up Issue)**: …
- **Reviewer assignments restored**: …
```
