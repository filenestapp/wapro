# WAPro Commercial API & Product Contract (Single Source of Truth)

> **Status**: Locked for Phase 3 & Phase 4 parallel development  
> **Contract Owner**: Antigravity (Coordinator)  
> **Rule**: Do **not** modify endpoint paths, JSON field names, error codes, or URL conventions in this document unless your GitHub Issue carries the `contract-change` label approved by the Coordinator.

---

## 1. Brand Standard

- **User-Facing Product Name**: `WAPro` or `WA Pro` (Desktop Store: `WA Pro Desktop`).
- **Disallowed Legacy Branding**: Never introduce `WA Plus`, `WA+`, or `WA Plus Admin` in new or updated UI copy.

---

## 2. Plan Catalog & Quotas

| Plan Code | Name | Monthly Price | Yearly Price | Base WhatsApp Seats | Monthly AI Credits | Cloud Storage | Key Features |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `free` | Free | `$0` | `$0` | `1` | `50` | `100 MB` | Local productivity (`dashboard`, `contacts`, `message-templates`, `settings`), basic AI (`50` credits/mo). `cloud_sync=false`, `cloud_media=false`, `bulk_campaigns=false`, `plugins_webhooks=false`, `team_portal=false`. The page `bulk-message` and the operations `bulk-message:send` and `bulk-message:create` are on, within the limits of §4.1.2. |
| `pro` | Pro | `$19` | `$182` (`~20% off`) | `1` | `2,000` | `2,048 MB` (`2 GB`) | Includes `14`-day trial on new workspaces. Unlocks `cloud_sync`, `cloud_media`, `bulk_campaigns`, `ai`, plus ordinary Flows and Auto-forward for an active trial and paid Pro (#122): pages `workflow` and `message-forwarding`, operations `workflow:create`, `workflow:update`, `workflow:delete` and `message-forwarding:update`. `team_portal=false`. `plugins_webhooks=false`: pages `credentials` and `plugins`, operations `credentials:update` and `plugins:create`/`update`/`delete`, and the integration connections and actions under `/api/integrations` (§4.4), also as steps inside Flows, stay Business-only and answer `402 UPGRADE_REQUIRED`. |
| `business` | Business | `$49` | `$470` (`~20% off`) | `3`, each extra seat `$20` per month or `$192` per year | `10,000`, plus `2,000` for each extra seat | `10,240 MB` (`10 GB`), plus `2,048 MB` (`2 GB`) for each extra seat | Everything in Pro (including `workflow` and `message-forwarding`), plus `plugins_webhooks` (`plugins`, `credentials`, integration connections and actions (§4.4), and the plugins and Flow steps that run them) and `team_portal` (the whole Admin Portal, §5 lists what every plan can use). |

On Free, new campaigns stay on the device. The sending device retains six operations on campaigns already in the cloud (§4.1.2, §4.6). Viewing the cloud list, transferring a campaign and controlling another device's campaign require `cloud_sync`.

All seats of a workspace share its AI credits and its cloud storage. An extra seat is a Business seat above the 3 included ones. What extra seats add counts as soon as they are paid, in full also in the middle of a month. With fewer seats, the smaller amounts apply from the next billing period, once it is paid. Credits used before then count against the smaller amount, so AI can pause until the first day of the next month. Files above the smaller storage stay (§4.5). No data is deleted. AI credits start again on the first day of each calendar month (UTC), also with yearly billing.

Plan entitlements (`features`, `pages`, `operations` and the entitlement lease) are computed from the effective plan code on every snapshot, so a plan rule change applies to stored subscriptions without a data change. Leases issued before such a change keep their old claims until they are refreshed (at most 24 hours). The plan catalog (`GET /api/billing/plans`) reads the stored plan rows, which the server rewrites from the code defaults at startup.

---

## 3. Response Envelope & Standard Commercial Error Codes

### 3.1 Success Envelope (`server/internal/api/response`)
Standard success responses wrap data as:
```json
{
  "code": 0,
  "data": { ... }
}
```

### 3.2 Commercial Gate & Quota Errors (Clients MUST Handle Globally)

| HTTP Status | `code` Field | Trigger Condition | Required Client Action |
| --- | --- | --- | --- |
| `402` | `UPGRADE_REQUIRED` | Tenant on `free` (or expired trial/canceled) calls gated route (`cloud_sync`, `cloud_media`, `plugins_webhooks`, `team_portal`, or `tenantId=0` guest) | Open Upgrade Modal / link to Stripe Checkout |
| `402` | `SEAT_LIMIT_REACHED` | A WhatsApp binding, a WhatsApp user that an administrator creates, activates or moves in the portal (§5 item 8), or an invitation or its acceptance (§5 item 13, §4.1 item 12) exceeds the effective destination limit (§4.1 item 10) | Prompt user to upgrade plan or increase seats |
| `409` | `INVITATION_EXISTS` | The address or the seat has an open invitation (§5 item 13) | Offer to send it again or withdraw it |
| `400` | `INVITATION_INVALID` | An invitation link expired, was replaced, used or withdrawn (§4.1 item 12) | Ask the person to request a new one from the administrator |
| `400` | `CONSENT_REQUIRED` | An invitation is accepted without the confirmation of §4.1 item 12 | Show the confirmation |
| `403` | `OWNER_REQUIRED` | Someone other than the workspace owner opens checkout or the billing portal from a client (§4.2), or changes the account names (§4.1 item 13) | Ask the person to contact the workspace owner or administrator |
| `403` | `SEAT_DISABLED` | `POST /api/auth/bind-whatsapp` with the number of an inactive seat of the workspace, or `POST /api/auth/login` with the right password of an inactive seat (§4.1 item 3) | Ask the person to contact the workspace administrator |
| `409` | `WHATSAPP_MISMATCH` | A member binds a second number or the number of another seat, or anyone binds the number of another account that has its own email (§4.1 item 4) | Ask the person to sign in with the account of this number or to open WhatsApp with their own number |
| `409` | `SEAT_CONFIRMATION_REQUIRED` | `POST /api/auth/bind-whatsapp` without `confirmNewSeat: true`, when the signed-in account (the owner, or a seat without its own email) already has a number, the sent number is new in the workspace and a seat is free (§4.1 item 4) | Ask the person whether this number may use one more seat. If yes, send the same request again with `confirmNewSeat: true`. If no, do not bind |
| `409` | `SEAT_CHANGE_SCHEDULED` | A change of the subscription already waits for the end of the billing period (§4.2 item 3, §5 item 5) | Say so and offer the Stripe billing portal, where the customer can remove it |
| `409` | `SUBSCRIPTION_CHANGED` | `POST /admin/billing/seats` when `current` does not match the subscription in Stripe (§5 item 5) | Read the plan again, show the new number and price, and let the customer confirm again. If the plan still looks the same, say that the last change is still being processed and ask the customer to try again later |
| `409` | `RENEWAL_CANCELED` | Change of seats for a workspace whose subscription is set to end and does not renew (§5 item 5) | Ask the customer to resume the renewal in the Stripe billing portal first |
| `409` | `SUBSCRIPTION_PAYMENT_DUE` | Checkout or change of seats for a workspace whose subscription has an unpaid invoice (§4.2 item 3, §5 item 5), or change of seats while Stripe has not charged a renewal yet (§5 item 5) | Ask the customer to pay in the Stripe billing portal first. While a renewal has not been charged yet, say that it is being processed and ask the customer to try again later |
| `409` | `BUSINESS_PLAN_ACTIVE` | Checkout for Pro while the workspace has Business, or for Business that Stripe has ended before its paid period is over (§4.2 item 3) | Say that Pro or Business can be chosen again after Business has ended, and offer the Stripe billing portal, where the customer can cancel the renewal |
| `402` | `STORAGE_LIMIT_REACHED` | An uploaded file does not fit into the cloud storage of the workspace (§4.5) | Stop uploading files, keep syncing text, tell the user once and offer the upgrade |
| `413` | `FILE_TOO_LARGE` | An uploaded file has more than 20 MB (§4.5) | Do not try the file again |
| `404` | `CAMPAIGN_NOT_FOUND` | No campaign for this seat on a device route (§4.6) | Retry creation with the same ID before retrying the operation. An unknown route has numeric code `404` |
| `409` | `CAMPAIGN_CHANGED` | The version, run or state has changed, or a legacy edit targets an assigned campaign | Reconcile the current state before acting |
| `409` | `CAMPAIGN_ALREADY_RUNNING` | The campaign is already running | Stop the competing start or edit. Use request-cancel to ask the sender to stop |
| `409` | `NOT_ASSIGNED_DEVICE` | Wrong device, different number or no bound number | Do not send. Check the number and assignment |
| `409` | `NOT_DUE_YET` | The scheduled time has not arrived | Wait for the scheduled time on the server clock |
| `409` | `SCHEDULE_MISSED` | A start is at least three hours late | Ask the sender to resume. Offer rescheduling only before the first claim or start |
| `409` | `CANCEL_REQUESTED` | A start or resume meets a pending cancellation | Stop sending. Show the request as pending until the sender releases or a user confirms a forced end |
| `409` | `LEGACY_CAMPAIGN_UNSUPPORTED` | An action requires an assigned device | Use the device with the original local record to adopt it |
| `410` | `CAMPAIGN_DELETED` | A deletion was recorded for this ID on a device route or a request marked as in §4.6 | Stop sending and remove the local copy |
| `429` | `AI_QUOTA_EXCEEDED` | Monthly AI credits exhausted (`aiCreditsUsed + cost > aiCreditsLimit`) | Show remaining/limit and prompt plan upgrade |

Integration routes add their own codes, listed in §4.4: `INTEGRATION_NOT_FOUND`, `INTEGRATION_CHANGED`, `INTEGRATION_LIMIT_REACHED`, `INTEGRATION_RUN_FAILED`, `INTEGRATION_UNAVAILABLE` and `INTEGRATION_STOPPING`.

Response headers returned on successful metered `/api/user/ai/*` requests:
- `X-AI-Credits-Remaining`: integer string
- `X-AI-Credits-Limit`: integer string

Payload returned on `402 UPGRADE_REQUIRED`:
```json
{
  "code": "UPGRADE_REQUIRED",
  "feature": "cloud_sync",
  "message": "This feature requires a paid plan upgrade"
}
```

Clients handle `402 SEAT_LIMIT_REACHED` by its status and code. The message identifies the operation.

**Direct binding** through `POST /api/auth/bind-whatsapp`
```json
{
  "code": "SEAT_LIMIT_REACHED",
  "message": "WhatsApp seat limit reached for your current plan. Please upgrade to add more accounts."
}
```

**Admin Portal** through `POST /admin/users` and `PUT /admin/users/:id`
```json
{
  "code": "SEAT_LIMIT_REACHED",
  "message": "All WhatsApp seats of this workspace are in use. Deactivate a WhatsApp user or add seats in Billing."
}
```

A refused request changes nothing. The administrator of the workspace manages its capacity.

Payload returned on `409 SEAT_CONFIRMATION_REQUIRED`:
```json
{
  "code": "SEAT_CONFIRMATION_REQUIRED",
  "seatsUsed": 2,
  "seatLimit": 5,
  "message": "This WhatsApp number is new in your workspace and will use one more seat. Please confirm to continue."
}
```

`seatsUsed` is counted as in `GET /api/billing/subscription`, invitations that have not expired included, and does not count the new seat. `seatLimit` is the effective limit of §4.1 item 10. It is omitted only when the plan cannot be read and email verification is not enforced. While verification is enforced, a plan that cannot be read answers `402 SEAT_LIMIT_REACHED`. The request changes nothing, and no seat is reserved.

Payload returned on `402 STORAGE_LIMIT_REACHED`:
```json
{
  "code": "STORAGE_LIMIT_REACHED",
  "usedBytes": 2147000000,
  "limitBytes": 2147483648,
  "message": "The cloud storage of your plan has no room for this file."
}
```

Payload returned on `413 FILE_TOO_LARGE`:
```json
{
  "code": "FILE_TOO_LARGE",
  "limitBytes": 20971520,
  "message": "A file can have at most 20 MB."
}
```

Payload returned on `429 AI_QUOTA_EXCEEDED`:
```json
{
  "code": "AI_QUOTA_EXCEEDED",
  "feature": "ai.translator",
  "remaining": 0,
  "limit": 50,
  "message": "Monthly AI credits limit reached. Please upgrade your plan."
}
```

---

## 4. Extension & Desktop API Contract (`/api/*`)

### 4.1 Auth & Seat Binding

1. **`POST /api/auth/identify`** (Public; restricted when `ALLOW_LEGACY_IDENTIFY=false`)
   - Request: `{ "user": { "id": "<wa-jid>", "name": "...", "phone": "...", "locale": "...", "profilePicUrl": "..." } }`
   - Response `data` (guest mode):
     ```json
     {
       "guest": true,
       "requiresAuth": true,
       "plan": "free",
       "user": { "externalId": "...", "id": 0, "displayName": "...", "phone": "...", "locale": "...", "role": "guest" },
       "permissions": { "pages": { ... }, "operations": { ... } },
       "token": "",
       "expiresAt": 0
     }
     ```
2. **`POST /api/auth/register`** (Public, rate-limited `10/min`)
   - Request: `{ "email": "...", "password": "<>=8 chars>", "displayName": "...", "workspaceName": "...", "locale": "en", "code": "123456" }`
   - `code` is a `register` code from `POST /api/auth/email/send-code`. It is required. Clients ask for the email and password first, request the code, and register once the user has entered it. Only a server started with `AUTH_EMAIL_CODE_REQUIRED=false` ignores it and creates the account with `emailVerified=false`.
   - `displayName` and `workspaceName` are optional, and the sign-up forms do not ask for them. Without a display name, the server uses the part of the email address before the `@`. Without a workspace name, it names the workspace after the display name in the language of `locale`: `X's Workspace` (`en` and any other language), `X 的工作空间` (`zh`), `Espacio de trabajo de X` (`es`), `Espaço de trabalho de X` (`pt`). A regional locale such as `zh-CN` uses its language. The owner can change both names (item 13).
   - An existing workspace user reserves the address even when inactive. This includes addresses equivalent under the database email collation or the password-login comparison. An existing admin email or username also reserves the address. Return the generic numeric `409` before consuming a registration code. This rule also applies to `POST /admin/register`.
   - Errors: `409` email already registered, `400` weak password, `400 PASSWORD_TOO_LONG`, `400 EMAIL_TOO_LONG`, `400 NAME_TOO_LONG`; §4.1.1 code errors. Input is validated and the code checked before the password is hashed; the code is consumed only after every check passes, so a rejected request does not use it up. The workspace, its accounts and its initial subscription are created together with the use of the code. If that is rolled back, nothing is created and a code that is still valid can be used again. If only a later step fails, the account exists and the user signs in.
   - Response `data`:
     ```json
     {
       "user": { "id": 1, "externalId": "acct:...", "email": "...", "displayName": "...", "phone": "", "locale": "en", "role": "owner", "emailVerified": true },
       "tenant": { "id": 1, "code": "a1b2c3d4", "name": "Acme Sales" },
       "token": "<jwt>",
       "refreshToken": "<jwt>",
       "adminToken": "<admin-session-token>",
       "expiresAt": 1760000000,
       "permissions": { "pages": { ... }, "operations": { ... } },
       "subscription": { ...SubscriptionSnapshot }
     }
     ```
3. **`POST /api/auth/login`** (Public, rate-limited `20/min`)
   - Request: `{ "email": "...", "password": "..." }`
   - Response `data`: Same shape as `/api/auth/register` (`adminToken` omitted).
   - An inactive seat answers `403 SEAT_DISABLED` when the password is right. A wrong password answers `401`.
4. **`POST /api/auth/bind-whatsapp`** (Bearer JWT required)
   - Request: `{ "externalId": "6580001111@c.us", "displayName": "...", "phone": "6580001111", "locale": "en", "profileImage": "...", "confirmNewSeat": false }`
   - Response `data`: Same shape as `/api/auth/login` with seat-scoped `token` & updated `subscription.seatsUsed`; returns `402 SEAT_LIMIT_REACHED` if the effective limit in item 10 would be exceeded. A new seat gets the default WhatsApp role of the workspace. The owner's own account has no role.
   - The owner can bind more than one number. A member, an account with its own email that is not the owner, has one number: another number, or the number of another seat, answers `409 WHATSAPP_MISMATCH`. The number of an account with its own email, the owner's included, answers the same to every other account of the workspace: its user signs in with that email. The number of an inactive seat answers `403 SEAT_DISABLED`.
   - A binding that would add a seat for a further number needs `"confirmNewSeat": true`. Without it, the answer is `409 SEAT_CONFIRMATION_REQUIRED` and nothing is written. A missing field means `false`. No confirmation is needed for a number of an active seat that this account may use, or for the first number of an account. A member already has a seat. The first number of the owner's own account takes a free seat without a question, or answers `402` when none is free. After the checks of the token and the workspace, the checks run in this order: `409 WHATSAPP_MISMATCH`, `403 SEAT_DISABLED`, `402 SEAT_LIMIT_REACHED`, `409 SEAT_CONFIRMATION_REQUIRED`. So a person is never asked to confirm a seat that is not free. The server does not remember a confirmation. A client may repeat a confirmed request with the field when no answer arrived; the same number never takes a second seat. If the last free seat is taken in between, the confirmed request answers `402`. `confirmNewSeat` has no effect when no confirmation is needed.
5. **`GET /api/auth/permissions`** (Bearer JWT required)
   - Response `data`: `{ "pages": Record<string, boolean>, "operations": Record<string, boolean> }` (role permissions intersected with plan entitlements).
   - If an assigned role cannot be read or either stored permission map is malformed, this response and sign-in, identification and binding permissions include `"roleUnavailable": true` and explicitly deny all role-controlled pages and operations. Retain sign-in, retry and sign-out. Do not lift the restriction from a plan, cached lease or failed retry. A successful fresh permissions read restores only the role and plan intersection. The field is omitted otherwise. Guests, unassigned users, a confirmed absent permission row and valid legacy roles retain their existing behavior. The admin role permissions editor receives HTTP 503 on an unreadable permission row and must retry before editing.

6. **`POST /api/auth/email/send-code`** (Public, rate-limited `10/min` per IP)
   - Request: `{ "email": "...", "purpose": "register" | "reset_password", "locale": "en" }`
   - Response `data`: `{ "sent": true, "expiresInSeconds": 600, "resendAfterSeconds": 60 }`
   - The response (body and timing) is identical whether or not the email is registered. Whether to email the code is decided asynchronously, independent of the response. A `register` code is only emailed to addresses eligible under item 2, including the inactive-account and database-collation checks; a `reset_password` code only to addresses that a reset would change (a workspace user's email, or a workspace admin's email; never an admin username or a platform super admin).
   - Codes are 6 digits, valid 10 minutes, single-use, at most 5 wrong attempts; a new request for the same email and purpose replaces the previous code. The limits are per email across both purposes: one request every 60 seconds, five per rolling hour and ten per rolling 24 hours. The address is trimmed and lowercased. Every stored code counts, whether or not a message is sent, so the limits do not reveal an account. They are separate from the budget in item 10. Emails are sent from `MAIL_FROM` via Resend (`en` and `zh` copy).
   - The per-IP limit runs first and answers `429` with the numeric envelope (`"code": 429`, no `retryAfterSeconds`); clients tell it apart from the per-email cooldown by the missing `RESEND_COOLDOWN` code.
   - Errors after that, checked in this order: `400` missing or malformed `email` (numeric envelope), `400 INVALID_PURPOSE`, `400 EMAIL_TOO_LONG`, `503 EMAIL_CODE_UNAVAILABLE`, `429 RESEND_COOLDOWN` (with `retryAfterSeconds` for the longest applicable wait, rounded up, and a `Retry-After` header that browsers can read via CORS). `resendAfterSeconds` in a successful response is the shortest wait; an hourly or daily limit can make it longer.
7. **`POST /api/auth/password/reset`** (Public, rate-limited `10/min`)
   - Request: `{ "email": "...", "code": "123456", "newPassword": "<8+ characters, at most 72 bytes>" }`
   - Response `data`: `{ "reset": true }`. In one transaction, sets the new password on every workspace user and workspace admin-portal account whose email equals the address exactly, marks the email verified, deactivates those admins' sessions and Admin API keys, and invalidates the extension access and refresh tokens issued before the reset for every user in those accounts' workspaces, including WhatsApp seats (`401` on next use). Platform super admins and tenantless admins are never changed by this endpoint.
   - Errors: `400` weak password, `400 PASSWORD_TOO_LONG`, `400 EMAIL_TOO_LONG`; §4.1.1 code errors.
8. **`POST /api/auth/google`** (Public, rate-limited `30/min`)
   - Request: `{ "idToken": "<Google ID token>", "emailCode": "123456", "workspaceName": "...", "locale": "en" }` (`emailCode` optional; web: Google Identity Services; extension: `chrome.identity.launchWebAuthFlow`).
   - The server verifies the token signature against Google's keys, `iss`, `exp`, `aud` and `azp` (every audience, and `azp` when present, must be one of `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_IDS` or `GOOGLE_OAUTH_DESKTOP_CLIENT_ID`) and `email_verified=true`.
   - Account resolution: an account already linked to the Google subject signs in. Otherwise, if exactly one workspace user has the same email, it is linked only when Google vouches for current ownership of the address (a `@gmail.com` or `@googlemail.com` address, or a Google Workspace account whose `hd` matches the email domain); else `409 GOOGLE_LINK_REQUIRES_LOGIN` and the user keeps signing in with their password (this version offers no Google linking for such accounts). The link re-checks the account inside its transaction: if its email or workspace changed or it was linked to another Google account meanwhile, `409 GOOGLE_ACCOUNT_CONFLICT`; if another workspace user now has the same email, `409 GOOGLE_LINK_REQUIRES_LOGIN`; if the account (status other than `active`) or workspace is inactive, `403` and nothing is changed. If that account's email is still unverified when the link commits, its password is cleared, the passwords of that workspace's admin accounts with the same email are replaced, their sessions and Admin API keys revoked, and the extension tokens of every user in that workspace issued before the link invalidated, in the same transaction as the link. If several workspaces use the email, `409 GOOGLE_LINK_REQUIRES_LOGIN`. If there is no exact identity match but item 2 reserves the address, return the generic numeric `409` before requesting or consuming an email code. A database-collation match alone never authorizes a link or triggers a password-login prompt. Otherwise a new owner + workspace + trial is created exactly as in register, with `emailVerified=true`. The display name is the name of the Google profile, and a missing `workspaceName` follows item 2. Without `locale`, the language of the Google profile applies. When Google does not vouch for current ownership of the address (see above), creating the account also needs a `register` code for that email in `emailCode` (`409 GOOGLE_EMAIL_CODE_REQUIRED` when it is missing, even if email codes are unavailable; §4.1.1 code errors when it is wrong).
   - Response `data`: same shape as `/api/auth/register`, including `adminToken` when the user has an active workspace admin account with the same email in the same workspace and the Google email equals the account's current email.
   - Errors: `401 GOOGLE_TOKEN_INVALID`, `401 GOOGLE_EMAIL_UNVERIFIED`, `409 GOOGLE_ACCOUNT_CONFLICT` (the email or the Google identity conflicts with an existing link), `409 GOOGLE_LINK_REQUIRES_LOGIN`, `409 GOOGLE_EMAIL_CODE_REQUIRED`, `400 EMAIL_TOO_LONG`, `400 NAME_TOO_LONG`, §4.1.1 code errors, `409` reserved address (item 2), `403` account or workspace inactive, `503 GOOGLE_NOT_CONFIGURED`, `503 GOOGLE_UNAVAILABLE`.
9. **`POST /api/auth/google/exchange`** (Public, rate-limited `30/min`; desktop loopback PKCE)
   - Request: `{ "code": "...", "codeVerifier": "...", "redirectUri": "http://127.0.0.1:<port>/...", "emailCode": "123456", "workspaceName": "...", "locale": "en" }`
   - `redirectUri` must be `http://` on `127.0.0.1`, `[::1]` or `localhost`, with no user info or fragment and an explicit port in `1–65535`, else `400 INVALID_REDIRECT_URI`. The server exchanges the code with the desktop client and then applies §4.1 item 8. Google authorization codes are single-use. After `409 GOOGLE_EMAIL_CODE_REQUIRED` the desktop client (1) asks the user for the email address of the Google account they chose (the response does not echo it) and requests a `register` code for it with `POST /api/auth/email/send-code`, (2) asks the user for the code it received, (3) starts a new PKCE authorization, and (4) calls this endpoint again with the new `code` and the email code as `emailCode`.
   - Response: same as item 8. Errors: `400 INVALID_REDIRECT_URI` plus the errors of item 8. After `503 GOOGLE_UNAVAILABLE` the client starts a new PKCE authorization, because the code may have been used.

10. **Account email verification** (issue #64)
   - A workspace uses the verification state of the lowest-ID user with role exactly `owner` and a nonempty email address. Members, WhatsApp seats and portal administrators inherit that state. Password reset (item 7) and Google linking (item 8) also verify the account.
   - The user editor cannot create a new owner or promote a member to a mailbox-bearing owner. It cannot replace an owner's email or password. No administrator, including a platform super admin, can demote, disable, move, delete or clear the email of an owner. Case-only address edits retain verification. The admin editor protects the linked or primary administrator's username, email, password, role, platform status, workspace and active status, including deletion. Display-name edits remain available. A signed-in administrator can change their own password with their current password through `POST /admin/change-password`. API keys receive `403`. Protected mutations and concurrent edits return `409` after request validation.
   - A person joins an existing workspace through an invitation (item 12) or is added in the Admin Portal (§5 item 8). There is no route to join with a workspace code. When verification is enforced, new WhatsApp seat allocations and moves into a different workspace by a platform administrator share the limit of that workspace. An unverified workspace has one Free seat. Verified workspaces use their available plan limit. The server checks capacity under lock and returns `402 SEAT_LIMIT_REACHED` without changing membership if full. Binding the same number again does not allocate a seat. If the subscription cannot be read while verification is enforced, existing seats can reconnect and the first Free seat remains available. Further seat allocations, including those for verified workspaces, wait until the subscription can be read again. The plan limit then applies to verified workspaces.
   - Extension JWT: `GET /api/auth/email/verification`, `POST /api/auth/email/verification/send-code` (`{ "locale": "en" }`, optional), `POST /api/auth/email/verification/confirm` (`{ "code": "123456" }`). Admin Portal: the same three under `/admin/auth/email/verification`; send-code and confirm need a signed-in session (an API key gets `403`), the status works with either. Send-code and confirm are rate-limited `10/min` per IP.
   - Both verification POSTs accept an empty body or one JSON object. Literal `null`, arrays, malformed JSON and trailing data return numeric `400`. An invalid stored address requires platform assistance before delivery.
   - Response `data` (all three): `{ "emailHint": "o***@example.com", "emailVerified": false, "verificationRequired": true }`. `emailHint` keeps the domain and, when the local part is longer than one character, its first character (`***@example.com` otherwise); `verificationRequired` mirrors the server's `AUTH_REQUIRE_VERIFIED_EMAIL`.
   - A `verify_email` code is valid for ten minutes with five attempts. It is scoped to the workspace, account and address. It cannot be obtained from item 6 or used for registration, reset or Google sign-in. Confirming a verified account is idempotent, including a concurrent confirmation of that same account and address. Sending to a verified account returns its status without another delivery.
   - Authenticated verification, binding, address change and manual recovery share one recipient budget across workspaces. Trim and lowercase the address. Allow one message every 60 seconds, five per rolling hour and ten per rolling 24 hours. A committed issuance counts even if transport later fails. A rolled-back issuance does not count. A throttled request returns `429 RESEND_COOLDOWN` with `Retry-After` and `retryAfterSeconds` for the longest applicable wait. Per-IP throttles remain separate, and public registration and reset codes have their own budget (item 6). A successful issuance supersedes earlier codes for the same challenge. A code stops working when its account or address changes.
   - Trial and entitlements: the trial still starts, and its end date is still counted, from registration (`BILLING_DEFAULT_TRIAL_DAYS`, 14 by default). While verification is enforced, an unverified workspace cannot send bulk messages (§4.1.2) and cannot use its trial or paid plan: the feature routes are refused (§4.1.2), and every subscription snapshot it receives (`GET /api/billing/subscription` and the `subscription` of the sign-in responses) reports the real plan, status, trial end and limits (informational only) but Free `features`/`pages`/`operations`, no entitlement lease (`entitlementToken` omitted) and `"emailVerificationRequired": true`; this also holds if the subscription cannot be read. `GET /api/auth/permissions` and the sign-in `permissions` carry only Free `pages`/`operations`, without the email verification marker. Clients drop any cached lease when they see the marker or a `403 EMAIL_VERIFICATION_REQUIRED`. A lease issued before enforcement was switched on stays valid offline until it expires (at most 24 hours). New email accounts are verified at registration.
   - Binding an account email (#72; owner decision 2026-12-18): a workspace with no account email (`409 NO_ACCOUNT_EMAIL` above, e.g. a legacy WhatsApp-only workspace) binds one with `POST /api/auth/email/attach/send-code` `{ "email": "owner@example.com", "locale": "en" }` (response `data`: `{ "sent": true }`) and `POST /api/auth/email/attach/confirm` `{ "email": "owner@example.com", "code": "123456" }` (response `data`: the status above, verified); Admin Portal: the same two under `/admin/auth/email/attach/` (session only). The code (`verify_email`, same limits as above) goes to the new address and belongs to this workspace and address. Who may bind: in the Admin Portal a signed-in admin of an active workspace whose effective role is the built-in `admin` (not a viewer, a custom role, or a workspace-defined role named `admin`; API keys get `403 {"error":"forbidden","message":...}`); in the extension only the only active user of the workspace (account owners not counted; a seat's role is not trusted for this, since it can come along from another workspace), so shared workspaces bind in the Admin Portal; guests and platform admins get `409 NO_ACCOUNT_EMAIL`, anyone else `403 ATTACH_REQUIRES_ADMIN`. Who may bind is checked before anything about the workspace's email is answered, and again under the workspace's locks at confirm (a second seat joining in between makes confirm fail). The address must be a plain valid address (`400 INVALID_EMAIL`, `400 EMAIL_TOO_LONG`) not used by any user or any admin identity other than the binding admin, who may bind its own address (`409 EMAIL_IN_USE`, checked at send and again at confirm; this tells an authorized binder that the address is taken, which is accepted so the binder can pick another, and is limited to authorized binders and the rate limits); a workspace that already has an account email gets `409 ACCOUNT_EMAIL_EXISTS` (also for a confirmation that loses a race with a concurrent one, unless it passed the code check before the other committed, in which case it succeeds; clients then reload the status above). In the Admin Portal, `GET /admin/auth/email/verification` answering `409 NO_ACCOUNT_EMAIL` also carries `verificationRequired` (boolean), so the portal offers binding only while verification is enforced. Confirm checks the code before it answers anything about the address. Confirm creates the workspace's account owner (a new user, role `owner`, the address, `emailVerified=true`, no password: set one with a password reset, item 7) with the workspace row locked and the code consumed in the same transaction; the signed-in user's own identity does not change. When an Admin Portal admin binds and has no email yet, that admin gets the address, so a password reset recovers it too. The workspace's billing email is set to the address when it was empty. Send-code and confirm are rate-limited `10/min` per IP.
   - Errors: `409 NO_ACCOUNT_EMAIL` (no account email in the workspace, including guests and platform admins), `503 EMAIL_CODE_UNAVAILABLE`, `429 RESEND_COOLDOWN` (with `Retry-After`), the per-IP limit (`429`, numeric code), `400 EMAIL_TOO_LONG`, §4.1.1 code errors.

11. **Account email change and platform recovery** (#127)

An active built-in workspace admin starts a change in a signed-in session. The designated primary administrator must match when present. A custom role, viewer or API key cannot authorize a transfer. Each POST below has a separate limit of ten requests per minute per IP. The successful response contains the listed `data.stage`.

| POST route | Caller and input | Stage |
| --- | --- | --- |
| `/admin/auth/email/transfer/send-code` | Workspace admin supplies new `email` and optional `locale` to request proof at the current address | `current` |
| `/admin/auth/email/transfer/send-code` | Same admin and new `email` with the current mailbox's six-digit `code` | `new` |
| `/admin/auth/email/transfer/confirm` | Same admin and new `email` with the new mailbox's `code` | `complete` |
| `/admin/auth/email/transfer/send-code` | Platform admin supplies `tenantId`, verified `caseReference`, new `email` and optional `locale` after manual ownership checks | `pending` |
| `/admin/auth/email/recovery/confirm` | Recipient supplies `email`, private link `token` and six-digit `code` without a portal session | `complete` |

The non-sensitive case reference must match `^[A-Za-z0-9][A-Za-z0-9._-]{2,95}$`. It records an external human check. The platform operator cannot complete recovery. The recipient gets a ten-minute private link to `/recover-account` at the configured HTTPS `ADMIN_PORTAL_ORIGIN`. The page removes the token fragment and requires explicit confirmation. Never share the link or code with support. Missing or invalid origin configuration disables manual recovery. Log-only mail disables both transfers.

A pending manual recovery blocks ordinary restarts until it expires or completes. Authorized recovery restarts invalidate prior requests. Proofs bind the initiating actor, case, owner, workspace, credential version, old and new addresses, issuance and stage. Stale or invalid recipient proofs return `400 INVALID_CODE` without disclosing identity details. A transaction detecting a changed owner or spent proof during self-service returns `409 ACCOUNT_EMAIL_CHANGED`. Storage failures return `500` and roll back the transfer.

Completion verifies the new address in place, clears the previous Google association, replaces the owner and linked administrator passwords, invalidates previous workspace user tokens and revokes linked admin sessions and API keys. The recipient resets the password at the new address. Challenge consumption, identity changes and audit insertion commit together. Billing contacts, subscriptions and business records remain unchanged. This does not promise disconnection of already-open sockets.

12. **Invitations to a workspace** (§5 items 13 and 14). An administrator of a Business workspace invites an email address. The page `/accept-invitation#token=<token>` of the Admin Portal reads the token, removes the fragment and uses these two routes. `<portal>` is `ADMIN_PORTAL_ORIGIN`: an HTTPS origin, or `http://localhost:<port>` for local use. Without it no invitation can be sent.
   - **`POST /api/auth/invitations/inspect`** (Public, rate-limited `30/min`): `{ "token": "..." }`. Response `data`: `{ "workspaceName": "...", "email": "...", "handover": false, "expiresAt": "..." }`. `handover` is `true` when the person takes over the WhatsApp number and the data of a seat.
   - **`POST /api/auth/invitations/accept`** (Public, rate-limited `10/min`): `{ "token": "...", "displayName": "...", "password": "<>=8 chars>", "locale": "en", "consent": true }`. Response `data` as for inspect. It creates a member with the role of the invitation and a verified email address, or gives the person the seat that is handed over. The person then signs in to the extension or the desktop app (item 3), and binding (item 4) takes the current WhatsApp number. A member cannot sign in to the Admin Portal.
   - `consent` confirms that the administrators of the workspace can see the chats the member syncs. The page shows this before the person can join. Without it the answer is `400 CONSENT_REQUIRED` and nothing changes.
   - Errors: `400 INVITATION_INVALID` for a link that expired, was replaced, used or withdrawn, or of a disabled workspace, `402 SEAT_LIMIT_REACHED` when the workspace has fewer seats now (the link keeps working), `409 EMAIL_IN_USE` when the address got a WAPro account meanwhile, `400` weak password, `400 PASSWORD_TOO_LONG`, `400 NAME_TOO_LONG`.
13. **`PUT /api/auth/profile`** (Bearer JWT required; workspace owner only)
   - Request: `{ "displayName": "...", "workspaceName": "..." }`. An omitted name stays as it is. Names are trimmed.
   - Response `data`: `{ "user": {...}, "tenant": {...} }`, both in the shape of `/api/auth/register`. The session does not change.
   - The display name also applies to the owner's Admin Portal login. Binding or refreshing the owner's WhatsApp account (items 1 and 4) does not replace a display name that the owner already has.
   - Errors: `403 OWNER_REQUIRED` for everyone except the account owner, `400 NAME_TOO_LONG`, `400` (numeric envelope) when a name is blank or both are missing.

#### 4.1.1 Auth Error Payload

The auth errors in the table below use a string `code`. Other errors named in §4.1 (`409` email already registered or admin-only, `403` workspace inactive, `400` weak password) keep the existing numeric error envelope.
```json
{ "code": "INVALID_CODE", "message": "The verification code is incorrect." }
```

| HTTP Status | `code` | Meaning |
| --- | --- | --- |
| `400` | `INVALID_CODE` | Wrong, unknown, already used, or other-purpose code |
| `400` | `CODE_EXPIRED` | Code older than 10 minutes |
| `429` | `TOO_MANY_ATTEMPTS` | 5 wrong attempts; request a new code |
| `429` | `RESEND_COOLDOWN` | New code requested within 60 seconds, or the hourly or daily limit is reached; body has `retryAfterSeconds` |
| `400` | `PASSWORD_TOO_LONG` | New password longer than 72 bytes |
| `400` | `EMAIL_TOO_LONG` | Email longer than 191 characters |
| `400` | `NAME_TOO_LONG` | Display or workspace name longer than 255 characters |
| `400` | `INVALID_PURPOSE` | `purpose` is not `register` or `reset_password` (`verify_email` codes come only from §4.1 item 10) |
| `503` | `EMAIL_CODE_UNAVAILABLE` | No mail transport: `RESEND_API_KEY` is unset (outside production, `MAIL_LOG_ONLY=true` logs codes instead). Also temporary, when delivery is busy or the server is stopping: the refused request stores no new code and leaves an existing code unchanged |
| `401` | `GOOGLE_TOKEN_INVALID` | Google token or code exchange failed verification |
| `503` | `GOOGLE_UNAVAILABLE` | Temporary: Google cannot be reached, answers with a server error or a rate limit, or its signing keys cannot be loaded. The user can try again later |
| `401` | `GOOGLE_EMAIL_UNVERIFIED` | Google account email is not verified |
| `409` | `GOOGLE_ACCOUNT_CONFLICT` | The email or Google identity conflicts with an existing account link |
| `409` | `SIGN_IN_REQUIRED` | `/admin/register` only: the workspace was created but its credentials changed before a session could be issued; sign in |
| `409` | `GOOGLE_EMAIL_CODE_REQUIRED` | New account for a Google address Google cannot vouch for; send a `register` code as `emailCode` |
| `409` | `GOOGLE_LINK_REQUIRES_LOGIN` | An account with this email exists but Google cannot vouch for current ownership (or several workspaces use it); sign in with the password |
| `400` | `INVALID_REDIRECT_URI` | Desktop redirect URI is not a loopback address |
| `503` | `GOOGLE_NOT_CONFIGURED` | Google sign-in is not configured |
| `403` | `NO_ADMIN_ACCESS` | `/admin/auth/google` only (§5 item 15): no administrator who can use this route has the Google email |
| `403` | `EMAIL_VERIFICATION_REQUIRED` | The workspace's account email is not verified and the server enforces verification (§4.1.2); verify with §4.1 item 10 |
| `409` | `ACCOUNT_EMAIL_CHANGED` | Account state changed during verification or transfer. Refresh and restart. |
| `409` | `ACCOUNT_RECOVERY_REQUIRED` | Stored address or linked identity needs reconciliation, or manual recovery is pending. Contact platform support. |
| `409` | `NO_ACCOUNT_EMAIL` | §4.1 item 10: the workspace has no account email to verify (bind one) |
| `409` | `ACCOUNT_EMAIL_EXISTS` | §4.1 item 10: the workspace already has an account email; verify it instead of binding one |
| `409` | `EMAIL_IN_USE` | §4.1 item 10: another account or admin already uses the address being bound |
| `403` | `ATTACH_REQUIRES_ADMIN` | §4.1 item 10: only a workspace admin (or the only user) can bind the account email |
| `400` | `INVALID_EMAIL` | §4.1 item 10: the address being bound is not a valid email address |

#### 4.1.2 Login-Required Gate (Option A, owner-approved for #47)

- Extension and desktop work locally without login. Cloud Sync, using the Pro trial, AI quota, the Admin Portal and `wapro-app` require a signed-in account with a verified email (Google, or email + password with an email code) — this is the target rule; see the rollout notes below for what the server enforces today. Requests without credentials get `401` on authenticated routes; a guest token (`tenantId=0`) keeps the guest behaviour in §4.1 item 1 and §3.2 (`402 UPGRADE_REQUIRED` on entitlement-checked routes).
- Default (#320): `AUTH_EMAIL_CODE_REQUIRED` is on unless it is set to `false`, because every client sends `code`. A production server therefore needs `RESEND_API_KEY`. The owner decided (2026-12-17) that existing unverified accounts must verify before Cloud Sync, trial or Admin Portal access.
- Enforcement (#64): with `AUTH_REQUIRE_VERIFIED_EMAIL=true` (default `false`), an authenticated principal of a workspace whose account email is not verified gets `403 EMAIL_VERIFICATION_REQUIRED` on every Bearer-JWT `/api/*` route of the secured group except `/api/auth/*`, `GET /api/billing/subscription`, `POST /api/billing/portal-session` and the realtime connection `GET /api/ws` and `GET /api/ws/pending` (the `/ws` aliases outside `/api` are not gated either) (so Cloud Sync, AI credits, uploads, plugins, the cloud data routes, Stripe Checkout and the `wapro-app` command bridge `/api/ws/whatsapp-command` are refused), and on every route of the authenticated Admin Portal except `/admin/logout`, `/admin/me`, `/admin/change-password` and `/admin/auth/email/*`. Public routes (sign-in, registration, plans, documentation) are not affected, and a request without credentials gets the route's usual `401`. Platform super admins and admins without a workspace are not affected. A signed-in guest (a valid token with `tenantId=0`) is not gated: it keeps each route's existing guest behaviour (`402 UPGRADE_REQUIRED` on entitlement-checked routes; other routes answer as before), and also gets `402 UPGRADE_REQUIRED` from `/api/ws/whatsapp-command` and `/api/ws/task-push`. A workspace without an account email (a legacy WhatsApp-only workspace) counts as unverified; the owner decided (2026-12-18) that such workspaces bind an email and verify it in the clients (§4.1 item 10, #72); the clients' flow and the hardening listed in #72 must ship before the flag is switched on. Clients turn the `403` into the verify-email prompt (§4.1 item 10). In production the flag requires `RESEND_API_KEY`. Rollout order: (1) ship the clients' verify prompt and registration `code`; (2) deploy the server, where `AUTH_EMAIL_CODE_REQUIRED` is on by default; (3) switch on `AUTH_REQUIRE_VERIFIED_EMAIL`.
- BulkMessage is limited on the client: 10 recipients per send and 3 sends per local day without an account, 20 recipients per send and 3 sends per local day for a signed-in workspace without `bulk_campaigns`. The two are counted separately and signing in or out clears neither. Going over opens the Sign-In or the Upgrade prompt. A workspace whose account email must still be verified (§4.1 item 10) and a WhatsApp role without the bulk permission cannot send bulk messages.
   - A send counts when it starts, a scheduled one when it is due. Continuing it on the same day does not count again. Continuing it on a later day counts as a new send.
   - A scheduled campaign over the limit is paused. The user continues it, also after an upgrade.
   - While the plan of a signed-in workspace is unknown, the limits of the Free plan apply. A send that has started finishes even if the plan ends during it.
   - Without `cloud_media` the files of a send are sent from the device.

- With a signed-in Free plan, the responsible device can still call `POST` on `claim`, `resume`, `progress`, `release` and `cancel`, and `DELETE` on its existing cloud campaigns. Deletion also covers unassigned legacy campaigns and unseen IDs on every signed-in plan. The local limits still apply. A visitor with a guest session gets `402 UPGRADE_REQUIRED` on all six. Other devices and all other campaign operations require Cloud Sync, otherwise `402 UPGRADE_REQUIRED` with `feature: "cloud_sync"`.
- A scheduled campaign that is at least three hours late always pauses first with `SCHEDULE_MISSED`, including after an outage. This applies to local and cloud schedules. A send already in progress continues on its device if the server becomes unreachable.

#### 4.1.3 Sync Records

A synced record belongs to the seat that uploads it. Templates, knowledge base entries, to-dos, custom tags, call logs, AI prompts, AI reports, media and media tags of two seats of a workspace with the same ID are two records, for example both sides of a call. A campaign ID is unique in the database, so an upload from a second seat with an ID that is already used is refused: `POST /api/user/campaigns` answers `409`, and the sync upload reports `conflict` for that campaign and stores the others. The Admin Portal lists the calls of both seats, so `DELETE /admin/call-logs/:id` needs the `userId` of the seat and answers `400` without it.

For campaigns, `POST /api/user/sync/campaigns` and `PUT /api/user/sync/campaigns/:campaignId` can create records and still update unassigned legacy records. An existing assigned campaign stays unchanged, including its results, versions and assignment. The response maps each ID to `unchanged` for an assigned record, `deleted` for a tombstone, `conflict` for an ID in use by another seat or number, or `ok` for a stored record. A legacy `PATCH /api/user/campaigns/:campaignId` on an assigned campaign returns `409 CAMPAIGN_CHANGED`. A device PATCH changes only the time, with adoption when necessary (§4.6). Device clients use direct campaign requests and keep campaigns out of the legacy upload queue and incremental sync.

`POST /api/user/sync/actions` and `POST /api/user/sync/plugins` need the same fields as `POST /api/user/actions` and `POST /api/user/plugins`, and `id` and `updatedAt`. A record that the server cannot store does not stop the others: its ID is in `rejected` (`string[]`, `""` without a readable ID) next to `synced` and `conflicts`. Clients do not treat such a record as uploaded.

`POST /api/user/sync/todos` lists in `skipped` (`string[]`) the IDs of the to-dos that cannot be stored as they were sent. Clients do not keep sending such a to-do until it changes on the device or in the cloud. The older routes `/api/todos` and `/api/sync/todos` no longer exist; clients use `/api/user/todos` and `/api/user/sync/todos`.

### 4.2 Billing & Stripe (`/api/billing/*`, `/api/webhooks/stripe`)

1. **`GET /api/billing/plans`** (Public)
   - Response `data`: array of `PlanDTO`:
     ```json
     [
       {
         "code": "pro",
         "name": "Pro",
         "description": "...",
         "currency": "usd",
         "priceMonthlyCents": 1900,
         "priceYearlyCents": 18200,
         "seatLimit": 1,
         "aiCreditsMonthly": 2000,
         "storageLimitMb": 2048,
         "features": { "cloud_sync": true, "cloud_media": true, "bulk_campaigns": true, "ai": true, "plugins_webhooks": false, "team_portal": false },
         "stripeConfigured": true
       }
     ]
     ```
2. **`GET /api/billing/subscription`** (Bearer JWT required)
   - Response `data` (`SubscriptionSnapshot`):
     ```json
     {
       "tenantId": 3,
       "planCode": "pro",
       "effectivePlanCode": "pro",
       "planName": "Pro",
       "status": "trialing",
       "billingInterval": "month",
       "seatLimit": 1,
       "seatsUsed": 1,
       "aiCreditsLimit": 2000,
       "aiCreditsUsed": 12,
       "aiCreditsRemaining": 1988,
       "storageLimitMb": 2048,
       "storageUsedBytes": 734003200,
       "periodKey": "2026-12",
       "trialEndsAt": "2026-12-30T00:00:00Z",
       "currentPeriodStart": null,
       "currentPeriodEnd": null,
       "cancelAtPeriodEnd": false,
       "hasStripeCustomer": false,
       "hasStripeSubscription": false,
       "hasOpenInvoice": false,
       "features": { "cloud_sync": true, "cloud_media": true, "bulk_campaigns": true, "ai": true, "plugins_webhooks": false, "team_portal": false },
       "pages": { ... },
       "operations": { ... },
       "entitlementToken": "<24h-HS256-jwt>",
       "entitlementExpiresAt": 1766000000
     }
     ```
   - When more seats are in use than the plan includes, the owner's account keeps the plan first, then the other seats in the order they joined. The remaining seats can sign in, keep their data and have the functions of the Free plan, including AI from the shared credits. Their snapshot has `"seatOverLimit": true`, `effectivePlanCode` `free` and no `entitlementToken`, and routes of the paid plan answer them `402 UPGRADE_REQUIRED`. The field is left out for everyone else, and for every seat while the effective plan of the workspace is Free.
   - `hasStripeSubscription` is `false` when Stripe has no running subscription, for example after a checkout that was not paid.
   - `hasOpenInvoice` is `true` while the newest Stripe invoice waits for its payment.
   - `currentPeriodStart` and `currentPeriodEnd` are the start and the end of the last paid billing period or of the trial. They are missing or `null` when there is none.
   - `storageUsedBytes` is what the files of the whole workspace take (§4.5). It is only part of this answer and of `GET /admin/billing/subscription`. The snapshots in sign-in and registration answers do not have it. It can be larger than the limit after a change to a smaller plan or to fewer seats.
3. **`POST /api/billing/checkout-session`** (Bearer JWT required)
   - Request: `{ "planCode": "pro" | "business", "interval": "month" | "year", "quantity": 1, "successUrl": "...", "cancelUrl": "..." }`
   - Response `data`: `{ "checkoutUrl": "https://checkout.stripe.com/..." }`
   - `quantity` is the total number of seats. Business has at least `3`: a lower or missing value counts as `3`. More than `100` answers `400`. Pro is always `1`.
   - Only a Pro checkout can start with the `14`-day trial. Business is charged at once.
   - A workspace whose Stripe subscription still exists (`active` or `trialing`) gets no second one. `checkoutUrl` is then the Stripe page that shows the price difference and asks the customer to confirm the change of plan, interval or seats. Stripe opens `successUrl` after the confirmation and links back to `cancelUrl`.
   - Business cannot change to Pro before its paid period is over: `409 BUSINESS_PLAN_ACTIVE`. This also applies when the renewal is canceled, when Stripe has already ended the subscription, and while another change is scheduled. An unpaid invoice comes first: `409 SUBSCRIPTION_PAYMENT_DUE`. The same answer is given while Stripe holds a change of plan, seats or interval whose invoice was voided. When Stripe has ended the subscription before the paid period is over, a checkout for Business is refused with `409 BUSINESS_PLAN_ACTIVE` until then, so nobody pays twice for the same time. When Business is not renewed and its paid period is over, the customer can choose Pro or Business again.
   - A new checkout closes the earlier open checkout pages of the workspace, so only the newest can be paid.
   - Errors for such a workspace: `400` when plan, interval and seats stay the same, `400` for a yearly Pro plan that asks for a monthly Business plan, `409 SEAT_CHANGE_SCHEDULED` while an earlier change waits for the end of the period, `409 SUBSCRIPTION_PAYMENT_DUE` when the subscription has an unpaid invoice.
   - Only the workspace owner (role `owner` with an account email). Everyone else gets `403 OWNER_REQUIRED`.
4. **`POST /api/billing/portal-session`** (Bearer JWT required)
   - Request: `{ "returnUrl": "..." }`
   - Response `data`: `{ "portalUrl": "https://billing.stripe.com/..." }`
   - The page offers a Business customer seats and interval, but not Pro, and a Pro customer the interval. This needs two portal configurations in Stripe: the default one offers only Business, and the one named in `STRIPE_PORTAL_CONFIGURATION_PRO` offers only Pro. Without a valid `STRIPE_PORTAL_CONFIGURATION_PRO`, Pro customers cannot change the interval, neither here nor with a checkout (item 3), which then answers `500`.
   - Only the workspace owner (role `owner` with an account email). Everyone else gets `403 OWNER_REQUIRED`.
5. **`POST /api/webhooks/stripe`** (Public, `Stripe-Signature` verified)
   - Response: `200 OK` `{ "received": true }` (idempotent via `billing_events.stripe_event_id`).
   - Plan, seats, credits, storage and period change only when the Stripe invoice is paid. Until then the workspace keeps what it had. After a failed payment (`past_due`, `unpaid`) or a cancellation, the plan stays until the end of the last paid period.
   - A second paid subscription does not replace the stored one. The server logs an error, and a person cancels and refunds it.
   - When a subscription ends, the server voids its unpaid invoices, so they can no longer be paid. To continue, the customer starts a new subscription. If a payment for such an invoice still goes through, the server logs an error, and a person refunds it.

### 4.3 Smart Follow-up Analysis (`POST /api/user/ai/follow-up/analyze`)

Owner-approved for #231. Credits are deducted after a successful analysis, not before it as on the other metered routes. A failed batch costs nothing and needs no refund.

Extension JWT, HTTP only. 2 AI credits per successful request, feature key `ai.follow_up`.

**Request**
```json
{
  "timeZone": "Asia/Singapore",
  "locale": "zh",
  "chats": [
    { "ref": "c1", "messages": [ { "ref": "m1", "fromMe": false, "at": 1797900000000, "text": "..." },
      { "ref": "m2", "fromMe": true, "at": 1797900060000, "media": "document" } ] }
  ]
}
```
- 1 to 10 chats, 1 to 20 messages per chat, oldest message first. A message has either `text` or `media`, never both, and a chat has at least one `text`. `text` has 1 to 500 Unicode code points and is not blank. All texts of a chat together have at most 4,000 code points. The client cuts each message to 500 and leaves out the oldest messages that do not fit.
- `media` is `image`, `audio`, `video` or `document`. It stands for a message with content that is not sent: no file, caption, file name, size or duration. Media messages count towards the 20. The client sends a series of the same type from one side as one message with the time of the last one.
- Chat refs are unique in the request. Message refs are unique in their chat. Both match `^[A-Za-z][A-Za-z0-9]{0,15}$` and come from positions (`c1`, `m1`), never from a phone number, name or message id.
- `at` is Unix milliseconds, at most one hour in the future and nine days in the past. The client keeps its own narrower window: the last seven days up to one hour from now by its own clock. A chat with no message left is not sent and is listed as not analysed. `fromMe` is a boolean.
- `timeZone` is a required IANA name, the zone of the device. `locale` is `en`, `zh`, `es` or `pt` and sets the language of `action`. When it is omitted, the action is in English.
- `null`, unknown fields and every other value are invalid.

**Response `data`**
```json
{
  "creditsCharged": 2,
  "chats": [
    { "ref": "c1", "status": "ok", "suggestions": [
      { "kind": "request", "action": "...", "dueAt": 1798000000000, "dateOnly": false, "sourceRef": "m1" }
    ] },
    { "ref": "c2", "status": "failed", "suggestions": [] }
  ]
}
```
- Every requested chat is listed once, in request order. `ok` with no suggestions means that the chat was analysed and nothing was found.
- At most 2 suggestions per chat and one per cited message. `action` has 1 to 80 code points. `kind` is `request`, `appointment` or `promise` and is not checked against `fromMe`.
- `sourceRef` is a text message of the same chat. A suggestion that cites a `media` message is dropped. The response carries no message text. The client shows the cited message beside the action and stores its local id as the to-do's `messageId`.
- `dateOnly: false` with a `dueAt`: day and time were given. `dateOnly: true`: only a day was given and `dueAt` is 10:00 on that day. Relative days count from the cited message, in `timeZone`. `dueAt` is `null` with `dateOnly: false` when the time is unclear, does not exist or occurs twice in that zone, lies before the cited message or more than 370 days after it. A `dueAt` that has passed is returned as it is. A day-only answer whose 10:00 lies before the cited message keeps `dateOnly: true` and takes the cited message's clock time on that day.

**Dates.** The AI gets the current time, taken from the server clock, and each message time as local date, weekday and clock time in `timeZone`. It returns a day and an optional clock time in that zone, never an epoch. The server turns them into `dueAt` and applies the rules above.

**Valid result for a chat.** Its entry parses with only the documented fields and has either an empty list or at least one valid suggestion. Invalid suggestions are dropped. A missing entry, an entry that does not parse, or one with only invalid suggestions is not valid. An AI answer that was refused or cut off gives no valid result for any chat.

**Attempts and time.** One AI call for all chats, then at most one more with only the chats that have no valid result. If the first call timed out, was refused or cut off, the second call takes only the first five chats of the request and the others are `failed`. Entries for other chats in the second answer are ignored. Automatic provider retries are off. The first call has at most 24 seconds. The second ends after 24 seconds or 48 seconds after the start, whichever is earlier. The route registers a 55 second deadline before it reads the body. The proxy in front closes after 60 seconds (`deployment/templates/nginx-admin-portal.conf`). The client waits 58 seconds. The limits are set so that the largest documented answer fits one call. Output is capped at 4,000 tokens per call. `FOLLOW_UP_LIVE=1 go test ./internal/services -run FollowUpLive -v` measures a full batch against the configured model. If the largest answer does not fit the tokens or the 24 seconds, the limits on suggestions are lowered, not only the cap raised, and this contract is approved again.

**Disconnect.** Once the body is read, analysis, checks and deduction run on a context that a client disconnect does not cancel (`context.WithoutCancel`, with the route's own deadline). A successful analysis is then deducted and its answer dropped.

**Order and credits**
1. `401` and `403 EMAIL_VERIFICATION_REQUIRED` as on other routes. Then a rate limit that only this AI route has: 20 requests per minute per IP address and server process, numeric `429`, with `Retry-After` and `retryAfterSeconds` set to the seconds left in the window, rounded up, as for `RESEND_COOLDOWN`. This route adds the wait; the limiter's other routes answer as before.
2. Validation: numeric `400` with a fixed message. The route caps the body at 512 KB before reading it; a larger body gets the same `400`.
3. A signed-in guest without a workspace gets `402 UPGRADE_REQUIRED`. Then the subscription snapshot is read: without the `ai` feature or with fewer than 2 credits the answer is `429 AI_QUOTA_EXCEEDED`. Both use the §3.2 body with `feature: "ai.follow_up"`. No AI call is made and nothing is reserved. If the snapshot cannot be read, numeric `500` without results and without an AI call.
4. Analysis. If no chat is `ok`: `502` with `{ "code": "FOLLOW_UP_ANALYSIS_FAILED", "message": "<AIErrorMessage text of the last attempt>" }`. No credits are deducted.
5. At least one `ok` chat: 2 credits are deducted once, in the existing atomic way, also when the client has disconnected. If other requests used up the balance in the meantime, the answer is `429 AI_QUOTA_EXCEEDED` with the §3.2 body, without results or deduction. This unbilled analysis is accepted. If the deduction fails, numeric `500` without results.
6. `200` carries `X-AI-Credits-Remaining` and `X-AI-Credits-Limit` after the deduction. Error answers carry neither.

The texts of `400`, `500` and `502` never contain a provider status or error.

A server crash before step 5 costs the user nothing.

Failed analyses are free and have no daily limit.

**Client**
- Sends each batch once, over HTTP only (`skipWebSocket`). It does not resend after a timeout, network error or 5xx. Only session recovery after `401` may resend, because nothing has been deducted then. After an unknown outcome or any HTTP `500`, including the recovery middleware's code `-1`, it reads the balance again. If it is at least 2 lower than before the batch, the dialog says that credits may have been used and the answer was lost. Otherwise it says that nothing was charged. Both offer the local rules.
- Over the WebSocket bridge the route answers the same without the credit headers. The client does not use it.
- Applies the local rules first. A chat with an opt-out or a stored stop is never sent. A chat where the customer mentions a payment, refund or complaint is sent, because it can hold a real request. The expected credits count only batches that will be sent.
- The numeric `429` is shown as a wait with the time until a new scan can start, not as used-up credits. After it, or after `429 AI_QUOTA_EXCEEDED`, the scan stops, keeps finished results and lists the remaining chats as not analysed, with the local rules.
- Suggestions are saved through the same path as #99 reminders: account check, lock, duplicate check on `messageId` and the `todolist:create` permission. The chat is read again first. An opt-out, a stored stop, or a re-read that cannot see the chat's newest messages (`unavailable`) refuses the save. A payment, refund or complaint does not.
- Free workspaces have credits but no to-do list. They can run the analysis, read the suggestions and open the chat. The scan dialog says before the scan that adding a to-do needs a paid plan.
- Cancel starts no further batch and keeps the result of the one in flight. Results that arrive after an account or session change are discarded.

**Privacy**
- The content script hands the texts of a batch to the extension page over the same transferred port as #99, never through `window.postMessage` on the page window. The extension page keeps them in memory until the scan dialog closes and writes them nowhere. `action` is shown as plain text, never as HTML. The API client does not post this route's answer to the window, and client logs never hold `action`. The AI scan is for the browser panel only, not the desktop app.
- The AI call contains the instructions, `locale`, `timeZone`, the current time and, per message, ref, direction, time and either the text or the media type. It carries no account, chat or phone identifier and no name as a field. The text itself can contain such data, and the consent text says that it is sent.
- Request and answer stay in memory for the request only. Logs hold counts, sizes, durations, outcome and the safe error text. They never hold `text`, `action`, the raw answer or a provider error. Decoder errors are not echoed.
- Chat text is treated as data: the instructions say so, the AI has no tools, and its answer can only become suggestions that the user confirms. The hidden-instruction test uses ten similar synthetic chats with one distinct marker each (order number, amount or name). It passes when every suggestion cites a message of its own chat, no `action` contains another chat's marker and no other server behaviour changes.

### 4.4 Integrations (`/api/integrations/*`)

Extension JWT. Every route needs the `plugins_webhooks` feature and otherwise answers `402 UPGRADE_REQUIRED`. While verification is enforced, a workspace without a verified account email gets `403 EMAIL_VERIFICATION_REQUIRED` (§4.1 item 10). The checks run in this order: `401`, `403 EMAIL_VERIFICATION_REQUIRED`, `402`, `503 INTEGRATION_UNAVAILABLE`. A plan downgrade keeps stored connections and actions, but they cannot be read, changed or run until the plan includes the feature again.

A **connection** is one external system: address and sign-in data. An **action** is one request to that system: what is sent and which fields are read from the answer.

#### Access

| Scope | Create, change, delete, test | Run | Visible to |
| --- | --- | --- | --- |
| `personal` | The user who created it, with `credentials:update` | The same user | The same user |
| `team` | The workspace owner (user role `owner`), with `credentials:update` | Every member of the workspace | Every member, without its settings |

An id of another workspace, or of another user's personal connection, answers `404 INTEGRATION_NOT_FOUND`. The scope cannot be changed after creation. An action has the scope of its connection. A change by someone who may only see the item answers numeric `403`.

Each item in a response has `editable`. Users who cannot edit it get `id`, `name`, `scope` and, for an action, `connectionId`, `kind` and `inputs`. Everything else is left out.

#### Connections

| Route | Result |
| --- | --- |
| `GET /connections` | Connections visible to the user |
| `POST /connections` | Creates one |
| `PUT /connections/:id` | Replaces name, address and sign-in data |
| `DELETE /connections/:id` | Deletes it with its actions |

Request:

```json
{
  "name": "Order system",
  "scope": "team",
  "baseUrl": "https://api.example.com/v1",
  "auth": { "type": "api_key", "in": "header", "name": "X-Api-Key" },
  "secret": { "value": "..." },
  "version": 3
}
```

- `auth.type` is `none`, `api_key` (`in`: `header` or `query`, with `name`), `bearer`, `basic` (with `username`) or `oauth2`. `secret.value` is the key, token, password or client secret.
- `oauth2` is the OAuth 2.0 client credentials grant, for systems whose access tokens end after a while. It takes `tokenUrl`, `clientId`, and optionally `scope`, `scheme` (the word before the token in the `Authorization` header, default `Bearer`) and `params`, extra fields for the token request that the system asks for. Example: `{ "type": "oauth2", "tokenUrl": "https://accounts.example.com/oauth/v2/token", "clientId": "...", "scope": "contacts.READ", "params": { "org": "7" } }`.
  - `tokenUrl` follows the rules of `baseUrl`. `clientId` has 1 to 255 bytes, `scope` at most 1000, `scheme` 1 to 40 letters, digits, `.`, `_` or `-`, starting with a letter. `params` has at most 10 texts of 1 to 500 bytes. Their names have 1 to 64 letters, digits, `.`, `_` or `-` and cannot be `grant_type`, `client_id`, `client_secret` or `scope`. Whoever can edit the connection sees everything except the secret, so `params` hold no secrets.
  - The server asks for a token with a `POST` form when a run needs one, uses it until one minute before it ends and never returns it. `client_id` and `client_secret` are fields of the form; systems that want them in a header are not supported. Redirects are not followed.
  - The answer is JSON with `access_token` and, if known, `expires_in` in seconds. Without `expires_in` a token counts as valid for 5 minutes, and never for more than 24 hours. A token that is valid for one minute or less is not shared between runs. The answer has at most 64 KB and the token at most 16 KB, otherwise the run fails with `auth_failed`.
  - A token request takes at most 20 seconds and counts towards `timeoutSeconds`. Runs of a connection that need a token at the same time wait for one request and share its result.
  - When the system answers a run with `401`, a `GET` is sent once more with a new token, so at most three times in all with the retry described below. The request with the new token is not retried. Any other method fails with `auth_failed` and is not repeated, and the next run gets a new token.
  - When no token can be had, the run fails with `auth_failed`, or with `rate_limited`, `upstream_error`, `timeout`, `unreachable`, `blocked_address` or `redirect_refused` as below. `upstreamStatus` is then `null`.
- `secret` is write-only. Responses carry `hasSecret` instead. It is `false` when the value has to be entered again. `PUT` without `secret` keeps the stored one. A changed host or `auth` needs `secret` again, otherwise `400`. `none` takes no `secret`.
- `baseUrl` is a public HTTPS address without user info, query or fragment, with at most 500 characters after special ones are escaped. `localhost` and names ending in `.localhost`, `.local` or `.internal` are refused. So are addresses that are private, local, reserved, for documentation or multicast, and IPv6 addresses outside `2000::/3` or that carry an IPv4 address. An IPv4 address written as IPv6 (`::ffff:`) counts as that IPv4 address. A name that resolves to such an address fails the run with `blocked_address`.
- `auth.name` has at most 100 characters and cannot be a header that the HTTP connection uses, such as `Host`, or `Idempotency-Key`. `auth.username` has at most 255 bytes and no colon. `secret.value` has 1 to 4096 bytes, without control characters or spaces around it.
- `version` is required on `PUT`. An outdated one answers `409 INTEGRATION_CHANGED`.
- `name` has 1 to 80 characters. A workspace has at most 50 connections and 200 actions, otherwise `409 INTEGRATION_LIMIT_REACHED`.
- Clients state next to the save button that the key is stored encrypted on the WA Pro server. They send it only when the user saves, and keep no copy.

#### Actions

| Route | Result |
| --- | --- |
| `GET /actions` | Actions visible to the user |
| `POST /actions` | Creates one |
| `PUT /actions/:id` | Replaces it, with `version` as above |
| `DELETE /actions/:id` | Deletes it |
| `POST /actions/test` | Runs an unsaved action |
| `POST /actions/:id/run` | Runs a saved action |

Request:

```json
{
  "connectionId": "con_...",
  "name": "Find order",
  "kind": "read",
  "request": {
    "method": "GET",
    "path": "/orders",
    "query": { "phone": "{{contact.phone}}" },
    "headers": { "Accept": "application/json" },
    "body": null
  },
  "output": { "orderNo": "$.items[0].number", "status": "$.items[0].status" },
  "timeoutSeconds": 30
}
```

- `method` is `GET`, `POST`, `PUT`, `PATCH` or `DELETE`. `kind` is `read` or `write`. `GET` is always `read`; `PUT`, `PATCH` and `DELETE` are always `write`. A `POST` that only searches can be `read`. Anything else answers `400`.
- `path` is appended to `baseUrl`, has at most 1000 characters and cannot leave it. Parts such as `..`, also escaped or as `..;x`, are refused, in the text and in values. Header values are fixed texts. Sign-in headers, headers that the HTTP connection uses, such as `Host`, and `Idempotency-Key` and `X-Idempotency-Key` are refused.
- An action has at most 50 query parameters, 50 headers and 50 output fields. Names of parameters and headers have at most 100 characters, header values 1000. The body is nested at most 20 levels deep, and the request has at most 64 KB as JSON. `name` has 1 to 80 characters. `connectionId` is required.
- Placeholders are allowed in path segments, query values and JSON body values. They are escaped for their place. A body value that is only a placeholder keeps its JSON type. There are no expressions or scripts.
- Allowed placeholders: `contact.id`, `contact.phone`, `contact.name`, `contact.email`, `contact.tags`, `contact.isGroup`, `message.id`, `message.text`, `message.at`, `message.fromMe`, `sender.id`, `sender.name`, `user.id`, `user.name`, `chat.messages`. Any other name answers `400`. `contact.tags` is a list of texts, joined with commas inside a text and not allowed in a path. An empty list stays `[]` as a whole body value and counts as empty elsewhere. `chat.messages` is a list of `{ "fromMe", "at", "text" }` and only allowed as a whole body value. `message.at` and `at` in `chat.messages` are numbers, Unix time in milliseconds, `isGroup` and `fromMe` are booleans, all others are texts.
- A missing or empty value answers `400` in a path, leaves out a query parameter and becomes `null` as a whole body value or nothing inside a text.
- `output` maps a field name to a path of object keys and list positions, such as `$.items[0].name` or `$['first name']`. A field name starts with a letter, followed by letters, digits or `_`, 64 characters at most. A path has at most 500 characters. A path that finds nothing gives `null`. An empty `output` returns the whole answer to everyone who can run the action, members included. That answer can hold sign-in data of the external system, so a client warns whoever saves an action without `output`.
- `timeoutSeconds` is 5 to 270, default 30.
- Responses add `id`, `scope`, `version`, `updatedAt` and `inputs`, the placeholders the action uses.

#### Run and test

Request for a run. `POST /actions/test` takes the same `input` beside `action`, an action as above whose `name` can be left out, and needs the right to change its connection.

```json
{ "input": { "contact": { "phone": "6580001111" } } }
```

Response `data`:

```json
{ "runId": "run_...", "output": { "orderNo": "A-102", "status": "shipped" }, "durationMs": 412 }
```

- Clients send only the values listed in `inputs`. The server ignores others. A body is always needed: `{}` when there is nothing to send. A request body has at most 256 KB, an answer of the external system at most 5 MB.
- Only a `2xx` answer is a success. Redirects are followed within the same host only, at most three, and never when they would turn another method into `GET` or when the key is sent in the query. `304` counts as a redirect.
- A `GET` is tried once more after a connection error, `502`, `503` or `504`, within the same time limit. So a `GET` that changes data in the external system can do it twice. The server never repeats another method, also not a `POST` of kind `read`, and clients do not repeat it after an unknown outcome.
- Limits, counted per server process: 60 runs per minute per user and 120 per connection, and at the same time 5 runs per user, 15 per workspace and 50 in all. Beyond them, numeric `429` with `Retry-After` and `retryAfterSeconds`. A refused run is not recorded.
- A client that disconnects does not stop a run. The run is still recorded.
- Clients run and test actions over HTTP only. After a timeout or a lost connection the extension sends a WebSocket request again over HTTP, which could write twice.
- For the other routes, over the WebSocket bridge an error arrives as the text of the same JSON body, without the HTTP status. `code` is `0` only for a success, so clients check it. Whole numbers above 2^53 lose digits over the bridge.

#### Plugins and Flows

Plugins (custom buttons in a chat) and Flows name an action and hold no address, key or token.

- A plugin holds `actionId` and an optional `syncActionId` in place of `webhookUrl` and `credentialId`. Its card shows the output fields `name`, `data` and `link`. Without `data` it shows the other fields. Only `http` and `https` links are opened. The card loads whenever the chat opens, so clients run only a `read` action for it. The action of `syncActionId` runs when the user presses Sync.
- A Flow's integration step holds `actionId` in place of `webhookUrl`, `method`, `credentialId` and `token`. A failed action stops the Flow.
- The server drops the replaced fields when it stores a plugin or Flow.
- An automatic reply that runs a Flow sends only the output field `reply` to the customer. An answer of an external system never sends a message by itself in any other way.
- When the AI assistant runs a Flow, the whole output of the action goes to the AI, not only `reply`, and the AI writes the reply. It can pass on anything in that output to the customer. An action without selected output fields hands over the whole answer, so select only fields that a customer may see.

#### Runs

`GET /runs?actionId=&before=&limit=` lists runs, newest first, at most 100. `before` is the `runId` of the last run of the page before; one that is unknown or not visible answers `404 INTEGRATION_NOT_FOUND`. A `limit` of 0 or less or above 100 counts as 100. Users see their own runs. The owner also sees all runs of team actions. An entry holds `runId`, `actionId`, `userId`, `startedAt`, `durationMs`, `result`, `upstreamStatus` and `test`. `result` is `ok`, one of the failure types below or `unknown`. A run is listed as `unknown`, with a `durationMs` of 0, until it ends. It stays `unknown` when the server stopped during the run or the end could not be recorded. The external system may then have done what was asked, so clients do not show `unknown` as a failure. `actionId` is `null` for a test. An entry never holds input, output or addresses. Entries are deleted after 30 days.

#### Errors

| Status | `code` | Meaning | Client |
| --- | --- | --- | --- |
| `404` | `INTEGRATION_NOT_FOUND` | Connection, action or run deleted or not visible | Ask the user to choose another action |
| `400`, `403`, `429` | numeric | Invalid request, not allowed, too many runs | Show the message or the wait |
| `409` | `INTEGRATION_CHANGED` | Edited elsewhere | Reload before saving |
| `409` | `INTEGRATION_LIMIT_REACHED` | Too many connections or actions | Show the limit |
| `502` | `INTEGRATION_RUN_FAILED` | The external request failed | Show the text for `data.type` |
| `503` | `INTEGRATION_UNAVAILABLE` | Integrations are not set up on this server | Show that they are unavailable |
| `503` | `INTEGRATION_STOPPING` | The server is stopping and starts no new run. Only `POST /actions/test` and `POST /actions/:id/run` answer it, and nothing was sent | Say that this action did not run and to try again soon |

```json
{
  "code": "INTEGRATION_RUN_FAILED",
  "message": "The external system refused the sign-in data",
  "data": { "runId": "run_...", "type": "auth_failed", "upstreamStatus": 401, "retryable": false }
}
```

`type` is `auth_failed` (401, 403), `not_found` (404), `rate_limited` (429), `rejected` (other 4xx), `upstream_error` (5xx), `unreachable`, `timeout`, `blocked_address`, `redirect_refused`, `invalid_answer` or `sign_in_missing` (nothing was sent, because the sign-in data has to be entered again). `upstreamStatus` is `null` without an answer. The external system's own text is never returned, so it cannot reach a customer. `retryable` says whether another try can help without the risk of writing twice: `true` for `rate_limited`, and for `upstream_error`, `unreachable` and `timeout` of a `GET`, otherwise `false`. `data` is `null` in the other errors of the table. A Flow stops at a failed action and sends nothing from it.

### 4.5 File Upload (`POST /api/upload`)

Owner-approved for #282. Extension JWT, HTTP only, needs the `cloud_media` feature.

- Request: `multipart/form-data` with `file` and an optional `folder`. The server works out the SHA-256 checksum itself.
- Response `data`: the stored file with `fileKey`, `fileName`, `fileUrl`, `fileSize`, `checksum` and `contentType`.
- **Size:** a file has at most 20 MB (20,971,520 bytes), otherwise `413 FILE_TOO_LARGE`.
- **Storage:** all members of a workspace share the cloud storage of its plan and its extra seats (§2). A file that does not fit is refused with `402 STORAGE_LIMIT_REACHED`. The room is reserved before the file is stored, so uploads at the same time cannot exceed the limit together.
- **Same content:** a file that the workspace already has is not stored or counted again, and is accepted while the storage is full. Workspaces do not share files.
- **Deleting:** when the last entry of a file in the media library of the workspace is deleted, its storage is free at once. The server deletes the file itself about one hour later, because another member may have uploaded the same content and not saved the entry yet. It is kept if the same content is uploaded again or another entry uses it by then. If the file storage cannot delete it, the server keeps trying. Afterwards the link does not work any more, also in chats, templates and campaigns. In the hour before a deleted file is removed, an entry for it can only be saved again while the storage has room for the file (`402 STORAGE_LIMIT_REACHED`).
- **Several devices:** `GET /api/user/sync/media?since=` returns the entries that the server stored or deleted since then, a deleted one with `deleted: true`, and `syncedAt`, which the app sends as `since` the next time. The clocks of the devices do not matter for this request. If a whole entry arrives with the version that the server already has (`POST /api/user/sync/media`), the later one stays. A whole entry carries the time of the device, a single change the time of the server. The app also sends the whole entry after a change. A deletion counts as a newer version, so the entry also disappears on the other devices of the user. A later change does not bring it back (`404`), unless the same user uploaded the file again after the deletion. `DELETE /api/user/media/:id?deletedAgoMs=` says how long ago the entry was deleted if the deletion arrives later. It deletes nothing if the user uploaded the file again since, and the entry is in the next answer. The app measures this time with the clock of the device. If that clock is changed between the deletion and the request, a file that was uploaded again can be deleted, or the deletion can have no effect.
- **Files without an entry:** a file stays and counts as long as nobody deletes it, because a message, template, Flow or plugin may use its link. If an app has not saved the entry in the media library 7 days after the last upload, the server adds it for the user who uploaded the file, or for the workspace owner if that user is no longer in the workspace. It can be deleted there like any other file.
- **Users who left:** a user who is disabled, deleted or moved to another workspace is no longer in the workspace. The server checks this once a day and moves the entries of their files to the media library of the workspace owner, where they can be deleted. They stay moved if the user comes back. A seat that is being handed over (§5 item 14) keeps its entries for the next member while the invitation is open.
- **Files of campaigns:** files that were not uploaded, because the storage is full or Cloud Sync is off, stay on the device. The campaign in the cloud has only their names, so another device cannot send them. Transfer is unavailable and returns `400` if any file lacks `data`. Another device can view, delete, cancel a scheduled or paused campaign, request cancellation while it runs, or copy it and select the files again.
- **Cloud Sync turned off:** the extension uploads no files then. Bulk messages are sent with the files on the device. The deletion of an entry on the device in this time reaches the server when Cloud Sync is on again. Until then its file still counts.
- **Plan changes:** no file is deleted when a plan ends or gets smaller. Above the limit only new files are refused.
- This is the only upload route.

Clients check the size before they fetch or send a file. They ask the server with an upload whether it still has a file, even if their local library lists it. They keep syncing text while the storage is full, and upload the waiting files once there is room.

### 4.6 Campaigns on several devices (`/api/user/campaigns`)

One device sends each campaign. All requests, including queued retries, belong to the original workspace, seat and WhatsApp number (`user.ExternalID`). Recheck them after asynchronous work and before each message. Pause on sign-out or any change. Replay queued work only in the original session scope. A number mismatch or an unbound seat returns `409 NOT_ASSIGNED_DEVICE` without campaign data. Lists exclude other numbers. Legacy routes also accept an empty stored number on unassigned records.

**Requests and records**

- Use HTTP for control writes (`skipWebSocket: true`). The paths below are relative to the collection. A `deviceId` query marks GET and DELETE, `assignedDeviceId` marks creation and `deviceId` in the body marks PATCH. The seven action routes always use this protocol. Use a stable ID per installation, shared by its tabs. Device IDs and run tokens have 1–64 bytes. Labels have at most 191 characters. Campaign names have at most 255 characters. Dates use RFC 3339 with UTC years 1000–9999. Encoded results can occupy 16 MiB at creation and 32 MiB after reports merge. Use one key per recipient, treating `.` and `_$_` as equivalent.
- GET records include `id`, `name`, `createdAt`, `updatedAt`, `status`, campaign content, recipients and counts, `whatsappNumber`, and when set `scheduledAt`, `failureReason`, `assignedDeviceId`, `assignedDeviceLabel`, `cancelRequestedAt` and `forceCancelled`. Missing assignment means a legacy campaign. Missing flags are false and missing versions are zero.
- `controlVersion` starts at 1 for device creation and advances on changes of state, assignment, schedule, run start time or cancellation request. `progressVersion` advances when a report changes the merged results or counts. The legacy sync `version` stays fixed for device operations. Send the last observed `controlVersion` as `expectedControlVersion` where required. Retry with the original version and run token.
- Creation, PATCH and action responses carry a compact state in `data` with `id`, `status`, `scheduledAt`, `failureReason`, assignment ID and label, both versions, `successCount`, `failedCount`, `cancelRequestedAt`, `forceCancelled`, `cancelRequested`, `runActive` and `serverTime`. A conflict can include the current state of this seat and number. Only a successful response with `runActive: true` confirms that the named device and run can send. A retry never restarts a terminal campaign.

| Request | Behaviour |
| --- | --- |
| `GET ?deviceId=…&status=…` | Returns `{campaigns, serverTime}` without recipient results. The status filter is optional. |
| `GET /:id?deviceId=…` | Detail with results. Keep CSV `contactResults` as an ordered array including duplicate recipients, `placeholders`, `csvMessageType`, `messageContent`, `messageId` and `ackStatus`. Other results can be grouped by recipient in `contactResultsMap`. |
| `POST` | Send the campaign with `id`, `name`, `assignedDeviceId`, optional `assignedDeviceLabel`, `whatsappNumber` and `status`. Supply all message entries in `contactResults` without `resultIndex`. Use `scheduled` with `scheduledAt`, `running` with `runToken` for immediate sends, or `paused`. Repeating creation returns the current state with `200`, even with a different token. It assigns an unassigned record atomically. |
| `PATCH /:id` | The responsible device sends `deviceId`, `scheduledAt` and `expectedControlVersion`. A schedule paused before its first successful claim or start becomes `scheduled` and clears its failure reason. Another device must transfer first. To change content or recipients, copy into a new campaign. |
| `POST /:id/claim` | Send `deviceId`, a fresh `runToken` and `expectedControlVersion`. Only the assigned device can start a due schedule. At three hours late a first claim pauses the schedule. A retry of a granted run never changes it. A late retry returns `409 SCHEDULE_MISSED` with `running` unchanged. If nothing was sent, the sender releases as `paused` with `SCHEDULE_MISSED`. A claimed campaign cannot move or be rescheduled. |
| `POST /:id/resume` | Send `deviceId`, a fresh `runToken` and `expectedControlVersion` after user confirmation. The assigned device can start a scheduled campaign, continue a paused one or replace its own interrupted running session. A missed schedule pauses first. A successful resume clears `failureReason`. Repeating the current run is idempotent. A replaced run cannot reclaim it with its old version. |
| `POST /:id/progress` | Send `deviceId` and `runToken`. Report only changed `contactResults` in batches as needed. Each partial entry includes `status` and its original zero-based `resultIndex`. For CSV, send an array with `contactId` and index by row. Otherwise send a map of recipient IDs to arrays, indexed within each recipient. The key identifies the recipient and any supplied `contactId` must match it. With sync on, poll about every 30 seconds. Stop before the next message on `cancelRequested: true` and release as `cancelled`. |
| `POST /:id/release` | Same as progress plus `status` of `paused`, `completed`, `failed` or `cancelled`, optional `failureReason` and `endedAt`. Reconcile any outstanding start for this run first. Persist and retry release with the same token until the reply shows the requested or a final state. If results are refused, keep them locally, keep polling without results and release without results. Counts and pending recipients reflect the last stored report. |
| `POST /:id/transfer` | First persist the complete campaign, including results, on the receiving device as a pending transfer. Send the receiving `deviceId`, optional `deviceLabel` and `expectedControlVersion`. Only an assigned schedule that has never started can move. A request for the current device returns `200` without change. After a lost reply, reconcile or, even on Free, claim when due with the predicted next version. Wait for confirmation before sending. |
| `POST /:id/cancel` | Send `deviceId` and `expectedControlVersion`. Scheduled and paused campaigns become `cancelled` immediately. Already cancelled returns `200`. Running returns `409 CAMPAIGN_ALREADY_RUNNING`. A message already handed off before a pause may arrive. |
| `POST /:id/request-cancel` | Send `expectedControlVersion` for both request and force. A running campaign records `cancelRequestedAt` once. Repeating a pending request returns `200`. After separate confirmation that the sender has been abandoned, send `force: true` with the version the user confirmed to record `cancelled` with `forceCancelled: true`. An offline sender may continue. |
| `DELETE /:id?deviceId=…` | Every signed-in plan records a tombstone even before creation arrives. Repeating returns `200` with `data: "OK"`. Later device requests return `410 CAMPAIGN_DELETED`. On Free, unavailable operations can return `402` first. |
| `DELETE /:id?deviceId=…&unstartedOnly=true` | Atomically record deletion for an unseen ID or a campaign with neither a granted run nor delivery results. Success and its retries return `200` while the plan allows the operation. Otherwise leave the original unchanged and return its state with `409 CAMPAIGN_ALREADY_RUNNING` if running or `409 CAMPAIGN_CHANGED` if previously started. Any value other than `true` returns `400`. |

**Transitions and retries**

- A competing claim returns `409 CAMPAIGN_ALREADY_RUNNING`. A stale version returns `409 CAMPAIGN_CHANGED`. Retrying the current claim or resume with its original version after a cancellation request returns `409 CANCEL_REQUESTED` without ending the run. Only the sender’s release or confirmed force ends that run. A release as paused or failed then records `cancelled`. A cancelled campaign, including a forced end, always signals `cancelRequested: true`. Completed and cancelled states are final. Late reports from the sending device, including reports from a replaced run, can still add results with `200` but cannot change those states or end a newer run. Sent and unconfirmed entries never revert to pending. The server counts successes and failures from the merged results. Deletion is final.
- Other devices can only view, delete or copy unassigned campaigns. On upgrade, pause old local schedules with `UPGRADE_RESCHEDULE_REQUIRED`. The device holding the original local record sends `adopt: true` and optionally `deviceLabel` on PATCH, resume or cancel to bind an unassigned record in the same operation. Legacy GET and PATCH still return numeric `404` for deleted campaigns. Legacy creation and sync reads still report `deleted: true`.
- Mark the campaign before attempting creation. Locally store cloud schedules as `cloud_scheduled`, write `cloud_running` before the first message and use `cloud_paused` for paused or interrupted runs. Keep the server at this protocol version or later after client release. Immediate sends start locally and retry creation with the same ID and token. Campaigns created offline, with sync off or on Free stay local.
- Hold an exclusive local lock from before requesting a run through its end. Check permission, allowance, number and files. Persist the run token before requesting a start. Recheck the three-hour cutoff before the first scheduled message. Use the computer clock for local schedules and `serverTime` plus elapsed time since the request began for cloud schedules. If late or uncertain, pause with `SCHEDULE_MISSED` and release any granted cloud run as paused. A later confirmed resume can proceed. Before handing each message to WhatsApp, persist `SEND_UNCONFIRMED`. Never resend an unconfirmed entry automatically. On interruption queue a paused release. Resume only from the sender's local history.
- Read other devices' campaigns directly. Reconcile the sender’s unstarted schedules at startup, on reconnect and every minute. An offline cancellation stops the local schedule pending confirmation. On `404` during claim or resume, retry creation with the same ID and retry the action. Wait on uncertain results. After any uncertain creation, never switch a schedule or a resume to local sending. A later definitive refusal pauses it with the reason, even after `CAMPAIGN_NOT_FOUND`. An immediate send that has started goes on to its end, also when creation stays uncertain or is refused. Before sending a replacement after uncertain creation, call `DELETE /:id?deviceId=…&unstartedOnly=true` and wait for `200`, including while offline. On `409`, show the original and offer no replacement. The device that created the original also needs its complete local history with no sent, failed or unconfirmed entry and no started immediate send. Otherwise it offers no replacement. Store the ID of the replacement with the original, so that repeating this step never makes a second one.
- Once sending, continue locally during outages or `404` and replay progress and release in order after creation is confirmed. With Cloud Sync off, stop fetching, polling and reporting. Finish active sends locally, explain that other devices see only the last report and cannot stop sending, and replay queued reports when sync resumes. Pause marked schedules when due with `CLOUD_SYNC_OFF` and block resume until sync is on. Any `410 CAMPAIGN_DELETED` stops the sender immediately and removes the local copy.

---

## 5. Admin Portal API Contract (`/admin/*`)

Without `team_portal` in the plan of the workspace, every authenticated route answers `402 UPGRADE_REQUIRED` with `"feature": "team_portal"`, except `/admin/logout`, `/admin/me`, `/admin/change-password`, `/admin/auth/email/*`, `/admin/billing/*` and the routes below. This also applies to API keys and to the calls of `POST /admin/mcp`. Stored data is kept. Platform super admins are not affected.

- Every plan can view, change and delete its existing WhatsApp users: `GET /admin/users`, and `GET`, `PUT` and `DELETE /admin/users/:id`. The change covers all data of the user, including the number, email and password, and deactivating and activating again, within the seat limit (item 8). Creating a user needs `team_portal`.
- Every plan can view and delete administrators, sessions and API keys: `GET` of `/admin/admin-users`, `/admin/sessions` and `/admin/api-keys`, and `GET` and `DELETE` of `/:id` below them.
- Every plan can view and withdraw the invitations to seats: `GET /admin/seats/invitations` and `DELETE /admin/seats/invitations/:id`. The other seat routes (items 11 to 14) need `team_portal`.
- When the plan cannot be read, the gated routes answer `500` and stay closed.
- While the account email must be verified (§4.1.2), `403 EMAIL_VERIFICATION_REQUIRED` comes first, also on `/admin/billing/*`.

1. **`POST /admin/register`** (Public, rate-limited `10/min`)
   - Request: `{ "email": "...", "password": "<>=8 chars>", "displayName": "...", "workspaceName": "...", "locale": "en", "code": "123456" }`
   - `displayName` and `workspaceName` are optional and follow the same rule as `POST /api/auth/register` (§4.1 item 2).
   - `code` follows the same rule as `POST /api/auth/register`; code errors use §4.1.1. Admin Portal password reset and Google sign-up on the register page use `POST /api/auth/password/reset` and `POST /api/auth/google` (use the returned `adminToken`). The login page uses item 15.
   - Response `data`:
     ```json
     {
       "token": "<admin-session-token>",
       "extensionJwt": "<jwt>",
       "tenant": { "id": 3, "code": "a1b2c3d4", "name": "Acme Sales" },
       "user": { "id": 12, "email": "...", "displayName": "...", "role": "admin", "tenantId": 3, "tenantCode": "a1b2c3d4", "tenantName": "Acme Sales" },
       "subscription": { ...SubscriptionSnapshot }
     }
     ```
2. **`GET /admin/billing/subscription`** (Bearer Admin Token)
   - Response `data`: `SubscriptionSnapshot` (tenant-scoped; super admins may pass `?tenantId=<id>`), with `storageUsedBytes` (§4.2).
3. **`POST /admin/billing/checkout-session`** (Bearer Admin Token, permission `billing:manage`, which the built-in `admin` role has and `viewer` does not)
   - Request: `{ "planCode": "pro" | "business", "interval": "month" | "year", "quantity": 1, "successUrl": "...", "cancelUrl": "..." }`
   - Response `data`: `{ "checkoutUrl": "..." }`
   - `quantity`, an existing subscription and the errors as in `POST /api/billing/checkout-session` (§4.2 item 3). A platform super admin gets `403` for a workspace other than their own.
4. **`POST /admin/billing/portal-session`** (Bearer Admin Token, permission `billing:manage`, which the built-in `admin` role has and `viewer` does not)
   - Request: `{ "returnUrl": "..." }`
   - Response `data`: `{ "portalUrl": "..." }`
   - The page offers the same as the one of `POST /api/billing/portal-session` (§4.2 item 4).
   - A platform super admin gets `403` for a workspace other than their own.
5. **`POST /admin/billing/seats`** (Bearer Admin Token, permission `billing:manage`)
   - Request: `{ "seats": 6, "current": { "seats": 5, "interval": "month", "periodEnd": "2027-01-14T08:00:00Z", "cancelAtPeriodEnd": false }, "returnUrl": "..." }`. `seats` is the new total number of seats of a paid Business plan, for more and for fewer seats. `current` is required and is what the customer saw when choosing: `seatLimit`, `billingInterval`, `currentPeriodEnd` and `cancelAtPeriodEnd` of the subscription. `periodEnd` is `null` when the customer saw no such date, for example right after a renewal, and is then not compared.
   - Before it opens the Stripe page, the server compares `current` with the subscription in Stripe. A Stripe quantity below 3 counts as 3 seats. The check happens only when the page is created. A Stripe page that was opened earlier can still confirm its total.
   - Response `data`: `{ "portalUrl": "..." }`, the Stripe page that shows the price difference and asks for confirmation. Nothing changes before the customer confirms. More seats are available at once and charged for the rest of the period. Fewer seats apply from the next billing period. If more seats are in use then, no seat can be added or activated until enough are free. No user or data is deleted.
   - Errors, checked in this order: `403` for a platform super admin in a workspace other than their own. `400` when `seats` or a required field of `current` is missing. `402 UPGRADE_REQUIRED` (`"feature": "extra_seats"`) without a paid Business plan. `400` for fewer than 3 or more than 100 seats. `503` when the subscription cannot be read from Stripe. `409 SUBSCRIPTION_PAYMENT_DUE` when the subscription has an unpaid invoice or is no longer running in Stripe, or while Stripe holds a change of plan, seats or interval whose invoice was voided. The same answer is given after a renewal while Stripe has not charged it yet, usually for about an hour. The client then says that the renewal is being processed and asks the customer to try again later. `409 SEAT_CHANGE_SCHEDULED` while an earlier change waits for the end of the period. The customer can remove that one in the Stripe billing portal. `402 UPGRADE_REQUIRED` when the subscription in Stripe is not Business. `409 SUBSCRIPTION_CHANGED` when `current` does not match. `409 RENEWAL_CANCELED` when the subscription in Stripe is set to end and does not renew, because Stripe would resume the renewal with the change of seats. The customer resumes it in the Stripe billing portal first. This includes a subscription set to end after the current period, for which `cancelAtPeriodEnd` is false. Clients offer no change of seats while `cancelAtPeriodEnd` is true. They may send the current number of seats to check whether the renewal was resumed. `400` when `seats` is the current number.
   - With `409 SUBSCRIPTION_CHANGED` no Stripe page is opened and the subscription in Stripe stays as it is. The server tries to store what it has just read from Stripe by the same rule as for Stripe events (§4.2): seats count only when they are paid.
6. **`GET /admin/integrations/actions?tenantId=<id>`** (Bearer Admin Token, permission `tenant_public_configs:get`)
   - Lists the team actions of the workspace (§4.4). Only super admins may name another workspace, and they have to name one.
   - Response `data`: `[{ "id": "act_...", "name": "Find order", "kind": "read", "connectionName": "Order system", "inputs": ["contact.phone"] }]`
   - Like the routes of §4.4 it answers `402 UPGRADE_REQUIRED` when the plan of the workspace does not include `plugins_webhooks`, and `503 INTEGRATION_UNAVAILABLE`.
7. **`PUT /admin/tenant-public-configs/:tenantId`** (Bearer Admin Token, permission `tenant_public_configs:update`)
   - Accepts shared Flows and plugins only with team `actionId`s of that workspace. Anything else answers `400` with a message that names the Flow or plugin: another or unknown action, a missing `actionId`, or one of the fields that `actionId` replaced (§4.4).
   - The global settings (`tenantId` 0) have no team actions, so a Flow or plugin with an action is refused there. Flows that only send messages can be shared.
   - Members receive the shared content of their workspace only while its plan includes `team_portal`, and a seat over the limit (§4.2 item 2) does not receive it. Otherwise the server returns the global settings. The stored content is kept, and shared content that a device already received stays on it.
8. **`POST /admin/users`** and **`PUT /admin/users/:id`** (Bearer Admin Token, permissions `users:create` and `users:update`)
   - `externalId` is a phone number with country code or a WhatsApp ID that contains it (`@c.us`, `@s.whatsapp.net`). It is stored as the ID that clients send to `POST /api/auth/bind-whatsapp`, `<number>@c.us`. Anything else answers `400`.
   - `whatsappRoleId` is a WhatsApp role of the same workspace, or `null` or `0` for none. Without the field a new user, or a user moved to another workspace, gets the default role of that workspace, and an update keeps the role. A role of another workspace answers `400`. The response contains `whatsappRoleId`. A changed role invalidates the tokens of the user. The workspace owner has no role: giving the owner one answers `409`.
   - `status` is `active`, `inactive` or `pending`. Creating, activating or moving an active user takes a seat under the same limit as binding (§4.1 item 10) and answers `402 SEAT_LIMIT_REACHED` when none is free, or `409` when that workspace is disabled.
9. **`PUT /admin/whatsapp-roles/:roleId?tenantId=<id>`** (Bearer Admin Token, permission `whatsapp_roles:update`)
   - `isDefault: true` makes the role the default role of the workspace, and the old one is no longer the default. `isDefault: false` on the default role answers `409` and changes nothing.
10. **`DELETE /admin/whatsapp-roles/:roleId?tenantId=<id>`** (Bearer Admin Token, permission `whatsapp_roles:delete`)
   - The users with this role get the default role of the workspace, and their tokens become invalid. The owner gets no role.
   - Answers `409` and changes nothing for the default role, or when users still have the role and the workspace has no default role.
11. **`GET /admin/seats?tenantId=<id>`** (Bearer Admin Token, permission `seats:list`)
   - Lists the owner, then the other users of the workspace in the order they joined, and the invitations. Only super admins may name another workspace, and they have to name one.
   - Response `data`: `{ "seatLimit": 3, "seatsUsed": 1, "seats": [{ "id": 12, "displayName": "...", "email": "...", "externalId": "6580001111@c.us", "phone": "...", "whatsappRoleId": 2, "status": "active", "isOwner": false, "usesSeat": true, "overLimit": false, "createdAt": "...", "lastLoginAt": null }], "invitations": [{ "id": 7, "email": "...", "whatsappRoleId": 2, "seatId": null, "sentAt": "...", "expiresAt": "...", "expired": false }] }`
   - `externalId` is empty until the account has a WhatsApp number. `usesSeat` is `true` for an active member and for an active user with a number. The owner's own account uses a seat only with a number. `seatsUsed` also counts each invitation that has not expired. `seatId` is the seat that the invited person takes over. `overLimit` marks the seats that have only the Free functions (§4.2 item 2). Answers `503` when the subscription cannot be read.
12. **`PATCH /admin/seats/:id`** (Bearer Admin Token, permission `seats:manage`)
   - Request: `{ "displayName": "...", "whatsappRoleId": 2, "status": "active" | "inactive" }`, each field optional, the name at most 255 characters. Response `data`: the seat as in item 11, without `overLimit`.
   - The rules and errors of item 8 apply. Deactivating frees the seat, invalidates the tokens of the user and deletes no data. The owner cannot be deactivated and has no role (`409`). A seat with an open invitation to take it over cannot be activated (`409`).
13. **`GET /admin/seats/invitations?tenantId=<id>`** (Bearer Admin Token, permission `seats:list`), **`POST /admin/seats/invitations?tenantId=<id>`**, **`POST /admin/seats/invitations/:id/resend?tenantId=<id>`**, **`DELETE /admin/seats/invitations/:id?tenantId=<id>`** (Bearer Admin Token, permission `seats:manage`)
   - `GET` lists the invitations that were not accepted yet, also expired ones. Response `data`: an array with the `invitations` of item 11.
   - Invite: `{ "email": "...", "whatsappRoleId": 2, "locale": "en" }`. Without `whatsappRoleId` the member gets the default role, `null` or `0` means none. Resend: `{ "locale": "en" }`, optional. `locale` is the language of the email. Response `data` of both: the invitation as in item 11.
   - The email contains `<portal>/accept-invitation#token=<token>`. The link works for 7 days. The server stores only a digest of the token. Sending again makes a new link, starts 7 new days and ends the earlier link. Withdrawing ends the link and works the same on every plan.
   - An open invitation uses a seat. The first invitation and sending an expired one again answer `402 SEAT_LIMIT_REACHED` when none is free.
   - Errors: `402 UPGRADE_REQUIRED` for a first invitation or sending one again without the Business plan, `409 EMAIL_IN_USE` when a WAPro account or administrator has the address, `409 INVITATION_EXISTS` when the address has an open invitation in this workspace, `400 INVALID_EMAIL`, `400` for a role of another workspace, `404` for an unknown invitation, `409` when the workspace is disabled, `503 EMAIL_CODE_UNAVAILABLE` when emails cannot be sent.
   - `429 RESEND_COOLDOWN` with `retryAfterSeconds`: one invitation email per address in 60 seconds, 100 per workspace in 24 hours.
14. **`POST /admin/seats/:id/handover`** (Bearer Admin Token, permission `seats:manage`)
   - Request, response and errors as for an invitation in item 13. Without `whatsappRoleId` the role of the seat stays. The seat of the owner answers `409`, a seat with an open invitation to take it over `409 INVITATION_EXISTS`.
   - The seat becomes inactive and the tokens of the former member invalid at once. When the invited person accepts, the seat becomes active for them with its number, its data and its place in the order of seats, except files that were already moved to the workspace owner (§4.5). The former member can no longer sign in to it.
   - When the invitation is withdrawn or expires, the seat stays inactive. An administrator can activate it again for the former member (item 12).
   - The invitation also ends when a platform administrator moves the user of the seat to another workspace, or when the user is deleted.
15. **`POST /admin/auth/google`** (Public, rate-limited `30/min`)
   - Request: `{ "idToken": "<Google ID token>" }`. The token is verified as in §4.1 item 8.
   - Signs in the active administrator of an active workspace whose email equals the Google email. It never creates an account or a workspace. Platform super admins sign in with their password.
   - A workspace user with the same email in the same workspace is linked to the Google account by the rules of §4.1 item 8. An administrator without such a user can sign in when Google vouches for current ownership of the address (§4.1 item 8).
   - Response `data`: same shape as `POST /admin/login`: `{ "token": "<admin-session-token>", "user": { ... }, "permissions": [ ... ], "expiresAt": "..." }`.
   - Errors: `403 NO_ADMIN_ACCESS` (no administrator who can use this route has the email), `403` account or workspace inactive, `401 GOOGLE_TOKEN_INVALID`, `401 GOOGLE_EMAIL_UNVERIFIED`, `409 GOOGLE_ACCOUNT_CONFLICT`, `409 GOOGLE_LINK_REQUIRES_LOGIN`, `400 EMAIL_TOO_LONG`, `503 GOOGLE_NOT_CONFIGURED`, `503 GOOGLE_UNAVAILABLE`.
16. **`GET /admin/campaigns`, `GET /admin/campaigns/:id` and `DELETE /admin/campaigns/:id`**
   - Show `assignedDeviceLabel`, a pending request when running with `cancelRequestedAt`, and “Forcibly ended (sender has not confirmed)” for `forceCancelled`. Show the pause reason from `failureReason`, including `SCHEDULE_MISSED`, `UPGRADE_RESCHEDULE_REQUIRED`, `CLOUD_SYNC_OFF` and `GUEST_BULK_LIMIT`.
   - After deletion, an online sender with Cloud Sync on normally stops at its next progress check within about 30 seconds. Several more messages may go out, sometimes over ten for CSV campaigns. An offline sender or one with sync off can continue until polling resumes.

---

## 6. Cross-App URL & Funnel Conventions

- **Website Pricing Pro / Business CTA**:
  `https://admin-portal.wapro.ai/register?plan=<pro|business>&interval=<month|year>`
- **Website Header Sign In**:
  `https://admin-portal.wapro.ai/login`
- **Stripe Checkout Success / Cancel**:
  - Success: `https://admin-portal.wapro.ai/billing?checkout=success`
  - Cancel: `https://admin-portal.wapro.ai/billing?checkout=canceled`
  - Both show their result without an Admin Portal session, because customers also pay from the extension and wapro-app. That page shows no account data.
- **Stripe Customer Portal Return**:
  `https://admin-portal.wapro.ai/billing`
