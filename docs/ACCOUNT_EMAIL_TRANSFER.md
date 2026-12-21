# Account mailbox change and recovery

Proposed commercial contract addendum to §4.1 item 10, tracked in #127 under #72.
Local candidate only. It does not authorize a production rollout, live email
delivery, plan changes or enabling either authentication flag. Integrate the
reviewed text into the shared contract separately from #122.

## Authority and limits

The account is the existing selected workspace owner. A change updates that
account's mailbox and associated sign-in identity in place. It does not move
business records to a new tenant, assign a seat to another user or change the
billing contact, plan or subscription. The initial binding flow for workspaces
without a mailbox is unchanged.

Only an active built-in workspace admin in an authenticated portal session
can start the normal flow. A workspace-specific role that shadows the built-in
role does not qualify. When there is a designated primary admin it must match
the caller. API keys and viewers cannot run either flow. Ordinary user edits
cannot install a new account owner or replace the current mailbox. Unchanged
and case-only address edits retain existing verification.

The repository owner approved replacing the previous platform exception
in §4.1 item 10. The user editor cannot clear, disable, move, demote or
delete a workspace owner, including when used by a platform super admin.
Only dual proof or the case-based recovery flow can change that mailbox.
The admin editor also protects primary and mailbox-linked administrators
from deletion, deactivation or changes to their email, username, password,
role, platform status or workspace. Protected mutations and conflicting
edits return HTTP 409. Malformed input can fail request validation first.
Profile edits such as display name remain available. A signed-in person
can change their own password through /admin/change-password with their
current password. API keys cannot perform this operation.

Authenticated binding and verification share one target-mailbox budget
across workspaces. Mailbox-change messages draw from that same budget. The
recipient address is trimmed and lowercased. The persistent key is a digest
of that normalized address. The limits are one message per 60 seconds, five
per rolling hour and ten per rolling 24 hours. A charge records accepted
issuance, including an eventual mail transport failure. An aborted issuance
does not charge the budget. Resending returns HTTP 429 RESEND_COOLDOWN with
Retry-After and retryAfterSeconds for the longest applicable wait. Existing
per-IP limits and public registration/reset flows are separate.

Both interfaces for ordinary account verification accept an empty body or
one JSON object. Malformed input, a literal null, arrays and trailing JSON
produce numeric HTTP 400. An invalid stored mailbox cannot receive a code.
Use platform support if the existing address cannot be verified.

## Admin Portal requests

The portal account menu exposes Change account email for workspace admins
and Recover a workspace account for platform admins. Initiation and ordinary changes use the current
portal session. The two authenticated POST routes also retain independent per-IP limits of
10 requests per minute. All stages return the normal success envelope with
a single data.stage value. The target address stays fixed throughout.

| Action | Route | Body fields | Stage on success |
| --- | --- | --- | --- |
| Send old proof | /admin/auth/email/transfer/send-code | email, optional locale | current |
| Confirm old proof and send new proof | /admin/auth/email/transfer/send-code | email, code from current mailbox, optional locale | new |
| Complete change | /admin/auth/email/transfer/confirm | email, code from new mailbox | complete |

For platform recovery, first verify ownership using the manual support process.
Record a non-sensitive case reference with 3–96 characters, starting with a
letter or digit and using letters, digits, periods, underscores and hyphens.
A platform administrator supplies a positive tenantId and caseReference on
the send request. The operator sees only the pending state and cannot submit
the confirmation. Never ask the recipient to send a link or code to support.
The case reference records the human check. It does not validate an external
ticket or replace the new proof. Reconcile ambiguous legacy admin mappings
through support before attempting a transfer.

| Recovery step | Route | Body fields | Stage on success |
| --- | --- | --- | --- |
| Staff initiation | /admin/auth/email/transfer/send-code | email, tenantId, caseReference, optional locale | pending |
| Recipient confirmation | /admin/auth/email/recovery/confirm | email, token, code | complete |

Set ADMIN_PORTAL_ORIGIN to the portal's trusted HTTPS origin without a
path, credentials, query or fragment. Missing or invalid configuration
disables manual recovery with HTTP 503 EMAIL_CODE_UNAVAILABLE. A log-only
mail transport cannot handle either transfer flow.

The email contains the workspace ID, a link to the configured HTTPS Admin
Portal /recover-account page with a random 256-bit token in the fragment,
and the six-digit code. The page removes the fragment before routing.
Opening or previewing this link cannot complete recovery. The recipient
enters the target email and code and explicitly confirms. This public POST
does not use session credentials. It accepts only the matching proof pair
and has its own ten requests per minute per IP limit. Invalid or stale
proofs return a generic HTTP 400 INVALID_CODE. Storage failures return
HTTP 500 and log only the failure class, without mailing details or proof
values. Reloading requires reopening the link.
Only the token digest is persisted, with one pending case per workspace.
Supersession, consumption, expiry and operator revocation invalidate proof.
The audit, credential rotation and consumption commit together.

Use only the intended verification channel. Never log or retain plaintext
codes. Each code has six digits, a ten-minute lifetime and five attempts.
The target, prior mailbox, actor, workspace, owner, credential version,
recovery case and stage determine which proof is valid. An authorized manual restart
supersedes earlier attempts. An active manual request blocks a normal
restart with HTTP 409 ACCOUNT_RECOVERY_REQUIRED until it expires or
completes. Restart if a challenge expires.

Expected errors include the existing INVALID_CODE, CODE_EXPIRED,
TOO_MANY_ATTEMPTS, INVALID_EMAIL, EMAIL_IN_USE, ACCOUNT_EMAIL_EXISTS,
NO_ACCOUNT_EMAIL, ATTACH_REQUIRES_ADMIN and EMAIL_CODE_UNAVAILABLE responses.
A changed key between requests, such as after a credential reset or a
superseded proof, returns HTTP 400 INVALID_CODE. A transaction detecting
a changed owner or spent challenge after validation returns HTTP 409
ACCOUNT_EMAIL_CHANGED. Refresh and restart in either case. HTTP 409
ACCOUNT_RECOVERY_REQUIRED means stop self-service and contact support.

## Atomic completion and release checks

A successful confirmation consumes the proof, updates the account and the
unambiguous linked tenant login, clears the owner's prior Google association,
replaces prior login passwords, increments workspace credential versions and
revokes the linked admin's sessions and API keys. Sign in using password reset
at the new address. A completed change records tenant, owner and actor IDs,
time, mode and manual case reference. A failed audit insert rolls back the
whole change. No active socket disconnect or third-party key rotation is
claimed by this change. Review outstanding connection and credential races
in #65 before any enforcement rollout.

Run the additive SQL migration in a disposable MySQL schema before testing.
For integration tests set WAPRO_TEST_MYSQL_SOCKET only to a private disposable
MySQL instance. The tests create and drop their own UUID-named schemas.
The default Go suite skips the MySQL-specific cases without this opt-in.

```sh
cd server
go build ./...
go test -count=1 ./...
go test -race -count=3 ./internal/services ./internal/api ./internal/api/handlers/admin ./internal/repositories -run 'Mailbox|AccountTransfer|AccountDelivery|UserEditor|OptionalJSON'
```

Before publication verify the editor dependency (#124), contract review,
mail transport and recovery UX, rollback and the full #72 rollout matrix.
No production change follows from testing this candidate.
