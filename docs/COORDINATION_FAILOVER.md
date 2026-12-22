# Coordinator transfer and recovery

This is the normative Rule 8 procedure. The sole current authority is the verified holder on [Issue #61](https://github.com/filenestapp/wapro/issues/61). Keep it open. Read main's current governance on every resume.

## 1. Authority and records

- Exactly one label must be present from `coordinator:codex`, `coordinator:antigravity`, `coordinator:claude-code`. Any other coordinator label, multiple labels or no label suspends coordination.
- Before **each** coordinator write, re-read the label, the open Issue, and its complete ordered comment history, including all pages. Confirm the latest valid period, phase and actor. An unreadable log blocks writes. The body is a summary that may lag.
- Coordinator writes include creating, splitting and assigning Issues, dispatching agents, choosing reviewers, ordering merges and maintaining #61. Non-holders may only perform the explicit transfer steps below. Assigned implementation can continue unless frozen or handed off under [Rule 9](TASK_HANDOFF.md). Never reuse another session's slot.
- Each record has an immutable key `P<k>/<kind>/<operation-id>`, UTC time, actor, source, target, evidence link and current label. Append corrections. Before retrying any write, search by key and verify the actual Issue, PR, branch or process state. A conflicting duplicate suspends the transfer. A timeout is uncertain until verified. Never repeat an uncertain dispatch.
- A lease recorded with the former phase `failover` stays valid. Read that phase as `normal`. The holder may update the body at its next maintenance write.
- The initial record is P1 with Antigravity. Thereafter the period is the latest verified Transfer or owner Repair comment. Each transfer consumes its source-period authorization exactly once. Once the label has moved but Transfer is missing, the accepted target alone may reconcile and finish that record. No ordinary coordination during this interval.

## 2. Choosing a receiver

Every transfer names exactly one receiver, records its authorization and uses section 3. A recovered agent does not get the role back automatically.

- **Owner instruction.** The owner names the receiver. Link the instruction and its source in the Handoff Note.
- **Low-quota transfer.** Under the owner's standing authorization of 2026-12-22, a reachable holder that has used at least 85% of its tightest quota window may transfer without a new owner decision. The receiver is the other coordinator candidate with the most verified quota left in its tightest window. Record the readings and their UTC time in the Handoff Note and tell the owner at once. If the readings cannot establish that receiver, or it cannot accept, pause new dispatches and ask the owner. The writer thresholds and the 5-hour waiting rule in [the planned handoff](TASK_HANDOFF.md#planned-handoff) do not restrict this authorization.
- **Release by a reachable holder.** Only one of the two authorizations above permits a Handoff Note. The holder pauses new coordinator writes, finishes or inventories pending actions and posts the note with all pending decisions and unresolved actions. The receiver verifies the authorization before Acceptance. The releasing holder stays paused until withdrawal or transfer.
- **Holder that is also a departing writer.** Checkpoint and record the stopped task first. A holder that keeps the lease then completes the task handoff as coordinator. A holder that also releases the lease lists the frozen task and proposed successor in the Handoff Note, and the new holder completes the task handoff after First Ack. A lease transfer never changes a task writer by itself.
- **Unavailable holder.** Only if the holder cannot post and no valid release is pending, record the owner's explicit instruction naming the receiver, with its source and unavailability evidence. The receiver inventories unresolved writes and dispatches from Issues, local slots, processes and live sessions. Record missing evidence as uncertain and freeze affected work. A mere lapse of time never grants authority.
- **One-time bootstrap for #74.** Only after the governance PR is merged, verify P1 still belongs to Antigravity and reconcile [the owner's mandate](https://github.com/filenestapp/wapro/issues/61#issuecomment-7835108934) and [the inventory](https://github.com/filenestapp/wapro/issues/61#issuecomment-7835161798). Obtain a Handoff Note if reachable. Otherwise record the confirmed quota failure and the owner's migration instruction as the P1 authorization for Codex. Check for intervening decisions and active writes before Acceptance. Preserve #72, active local services, every untracked file and all existing worktrees. This exception expires when P1 ends.
- A valid release or owner record includes active assignments, writer and reviewer, branch/head, running dispatch IDs, pending approvals, frozen work, unresolved actions, risks and the **last recorded** merge order. Reconcile GitHub records first. Historical backlog suggestions are a last resort.

## 3. Serialized transfer

1. The named receiver re-reads #61 and confirms the source label, period, release and absence of an earlier conflicting record. Post **Acceptance** linking the specific release and intended next period. Only this receiver may attempt the replacement. A releasing holder may post **Withdrawal** before Acceptance. Compare comment IDs for the same release, earliest wins. Withdrawal consumes the release and resumes the source. After Acceptance both sides remain paused except for transfer steps. Recheck just before the write. If competing authorizations, contradictory ordering or an unresolved Acceptance older than 30 minutes exist, suspend.
2. The receiver reads all current labels and replaces only the source lease label in one full-list `PUT /repos/filenestapp/wapro/issues/61/labels`. Preserve every unrelated label. Never use separate remove/add requests. Serialize label maintenance during transfer. Create a missing repository label separately without applying it to any Issue.
3. Re-read after **every** attempt, including errors. Target alone with unrelated labels preserved means the transfer succeeded. Source alone after a confirmed failed request permits retry only after rechecking the same valid Acceptance and period. Do not retry an unresolved request. An unexpected result, lost participant with no recovery path, or disputed records triggers suspension.
4. The target posts **Transfer P<k+1>** linking Acceptance and the observed label. Mark the phase `reconciling`. Update the Issue body, preserving unrelated notes. Re-read before each step. If interrupted, resume at the first missing record without repeating the replacement. During reconciliation, only the new holder may restore records and post the first Ack.
5. Before Ack, mark each planned operation applied, failed or unresolved and link its evidence. Only the first verified Ack for this transfer has cutoff effect. Post **First Ack** linking the authorization, Acceptance and Transfer and listing each inherited decision and affected PR, current head, review status and queue. The new holder keeps or reverses each open decision of the previous holder. For reversals open a scoped follow-up after Ack. Never silently revert files. Keep unknown outcomes blocked until proven and reconciled in a subsequent Ack. Record every reviewer change on the PR, keeping valid independent sign-off on an unchanged head. After Ack set the body phase to normal. Resume ordinary coordination after matching body/label verification. Only explicitly reconciled work is unfrozen.

## 4. Operating as holder

The holder logs dispatch intent before acting, then links the verified outcome or marks it uncertain. Contract changes follow Rule 5. Governance changes need their own Issue, independent review and owner approval. After an unavailable-holder transfer, freeze the previous holder's branches and PRs, including review and merge, until they are reconciled. An approved replacement must have its own explicit scope and branch. Do not freeze unrelated implementation. Never approve a contributor's own work. Designate the next available independent reviewer from AGENTS.md or defer review. Independent ZCode CLI may review after a successful capability check. If unavailable, report QA paused. Model availability alone is insufficient.

## 5. Suspension and repair

All coordinator writes stop on anomaly except the Suspension and owner repair steps. Report a **Suspension** with the conflicting evidence on #61 or directly to the owner if GitHub is unreachable. Preserve all active work. The owner repairs the label directly or explicitly authorizes one agent to do so, then posts **Repair** naming the verified holder and a fresh period above every prior period. Repair consumes all pending transfer records. Verify the label and Repair, reconcile uncertain actions and follow the Ack procedure before resuming.

## 6. Record templates

Use this body summary and link the latest records. Record the actual QA state even when paused.

```markdown
**Lease period**: P<k>
**Current coordinator**: agent:<name>
**Phase**: normal | release pending | reconciling | transfer suspended
**Since**: <UTC>
**Trigger and active records**: <links>
**Configured QA**: zcode-cli
**Effective QA**: paused (<reason>, no execution) | available (<last probe UTC>) | running (<dispatch link, authority, scope, slot and engine>)

### In flight
- <Issue, writer, reviewer, branch, head, dispatch ID, next step>
### Merge train (next 3)
- <PR, dependencies, latest recorded decision>
### Blocked / uncertain / frozen
- <operation ID, evidence, next check>
### Waiting on Repository Owner
- <action, scope, approval link if received>
```

```markdown
### <Handoff Note | Owner Instruction | Acceptance | Withdrawal | Transfer | First Ack | Suspension | Repair> · <key>
- UTC / actor / source → target / observed lease:
- Source period / next period / authorizing record / trigger:
- Work, dispatches, reviewer changes, ordered queue and pending approvals:
- Reconciliation results per operation (applied, failed or unresolved):
- Decisions, results, uncertainty, frozen items, risks and next checks:
```
