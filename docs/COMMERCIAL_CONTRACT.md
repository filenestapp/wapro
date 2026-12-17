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
| `free` | Free | `$0` | `$0` | `1` | `50` | `100 MB` | Local productivity (`dashboard`, `contacts`, `message-templates`, `settings`), basic AI (`50` credits/mo). `cloud_sync=false`, `cloud_media=false`, `bulk_campaigns=false`, `plugins_webhooks=false`, `team_portal=false`. |
| `pro` | Pro | `$19` | `$182` (`~20% off`) | `1` | `2,000` | `2,048 MB` (`2 GB`) | Includes `14`-day trial on new workspaces. Unlocks `cloud_sync`, `cloud_media`, `bulk_campaigns`, `ai`, `team_portal`. `plugins_webhooks=false`. |
| `business` | Business | `$49` | `$470` (`~20% off`) | `3` (+ extra seats via `quantity`) | `10,000` | `10,240 MB` (`10 GB`) | Unlocks all features including `plugins_webhooks` (`plugins`, `credentials`, `workflow`, `message-forwarding`, Zoho/HTTP proxy). |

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
| `402` | `UPGRADE_REQUIRED` | Tenant on `free` (or expired trial/canceled) calls gated route (`cloud_sync`, `cloud_media`, `plugins_webhooks`, or `tenantId=0` guest) | Open Upgrade Modal / link to Stripe Checkout |
| `402` | `SEAT_LIMIT_REACHED` | `POST /api/auth/bind-whatsapp` exceeds `subscription.seatLimit` | Prompt user to upgrade plan or increase seats |
| `429` | `AI_QUOTA_EXCEEDED` | Monthly AI credits exhausted (`aiCreditsUsed + cost > aiCreditsLimit`) | Show remaining/limit and prompt plan upgrade |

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

Payload returned on `402 SEAT_LIMIT_REACHED`:
```json
{
  "code": "SEAT_LIMIT_REACHED",
  "message": "WhatsApp seat limit reached for your current plan. Please upgrade to add more accounts."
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
   - `code` is a `register` code from `POST /api/auth/email/send-code`. It is required when the server runs with `AUTH_EMAIL_CODE_REQUIRED=true`; until then it is ignored and the account is created with `emailVerified=false`. Clients MUST send it.
   - Errors: `409` email already registered, `400` weak password, `400 PASSWORD_TOO_LONG`, `400 EMAIL_TOO_LONG`, `400 NAME_TOO_LONG`; §4.1.1 code errors. Input is validated and the code checked before the password is hashed; the code is consumed only after every check passes, so a rejected request does not use it up. (A failure while creating the workspace after that point needs a new code.)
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
4. **`POST /api/auth/bind-whatsapp`** (Bearer JWT required)
   - Request: `{ "externalId": "6580001111@c.us", "displayName": "...", "phone": "6580001111", "locale": "en", "profileImage": "..." }`
   - Response `data`: Same shape as `/api/auth/login` with seat-scoped `token` & updated `subscription.seatsUsed`; returns `402 SEAT_LIMIT_REACHED` if over `seatLimit`.
5. **`GET /api/auth/permissions`** (Bearer JWT required)
   - Response `data`: `{ "pages": Record<string, boolean>, "operations": Record<string, boolean> }` (role permissions intersected with plan entitlements).

6. **`POST /api/auth/email/send-code`** (Public, rate-limited `10/min` per IP)
   - Request: `{ "email": "...", "purpose": "register" | "reset_password", "locale": "en" }`
   - Response `data`: `{ "sent": true, "expiresInSeconds": 600, "resendAfterSeconds": 60 }`
   - The response (body and timing) is identical whether or not the email is registered. Whether to email the code is decided asynchronously, independent of the response. A `register` code is only emailed to addresses that could register (no workspace user, and no admin email or username, uses it); a `reset_password` code only to addresses that a reset would change (a workspace user's email, or a workspace admin's email; never an admin username or a platform super admin).
   - Codes are 6 digits, valid 10 minutes, single-use, at most 5 wrong attempts; a new request for the same email and purpose replaces the previous code. The 60-second resend cooldown is per email across both purposes. Emails are sent from `MAIL_FROM` via Resend (`en` and `zh` copy).
   - The per-IP limit runs first and answers `429` with the numeric envelope (`"code": 429`, no `retryAfterSeconds`); clients tell it apart from the per-email cooldown by the missing `RESEND_COOLDOWN` code.
   - Errors after that, checked in this order: `400` missing or malformed `email` (numeric envelope), `400 INVALID_PURPOSE`, `400 EMAIL_TOO_LONG`, `503 EMAIL_CODE_UNAVAILABLE`, `429 RESEND_COOLDOWN` (with `retryAfterSeconds`, rounded up, and a `Retry-After` header that browsers can read via CORS).
7. **`POST /api/auth/password/reset`** (Public, rate-limited `10/min`)
   - Request: `{ "email": "...", "code": "123456", "newPassword": "<8+ characters, at most 72 bytes>" }`
   - Response `data`: `{ "reset": true }`. In one transaction, sets the new password on every workspace user and workspace admin-portal account whose email equals the address exactly, marks the email verified, deactivates those admins' sessions and Admin API keys, and invalidates the extension access and refresh tokens issued before the reset for every user in those accounts' workspaces, including WhatsApp seats (`401` on next use). Platform super admins and tenantless admins are never changed by this endpoint.
   - Errors: `400` weak password, `400 PASSWORD_TOO_LONG`, `400 EMAIL_TOO_LONG`; §4.1.1 code errors.
8. **`POST /api/auth/google`** (Public, rate-limited `30/min`)
   - Request: `{ "idToken": "<Google ID token>", "emailCode": "123456", "workspaceName": "...", "locale": "en" }` (`emailCode` optional; web: Google Identity Services; extension: `chrome.identity.launchWebAuthFlow`).
   - The server verifies the token signature against Google's keys, `iss`, `exp`, `aud` and `azp` (every audience, and `azp` when present, must be one of `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_IDS` or `GOOGLE_OAUTH_DESKTOP_CLIENT_ID`) and `email_verified=true`.
   - Account resolution: an account already linked to the Google subject signs in. Otherwise, if exactly one workspace user has the same email, it is linked only when Google vouches for current ownership of the address (a `@gmail.com` or `@googlemail.com` address, or a Google Workspace account whose `hd` matches the email domain); else `409 GOOGLE_LINK_REQUIRES_LOGIN` and the user keeps signing in with their password (this version offers no Google linking for such accounts). The link re-checks the account inside its transaction: if its email or workspace changed or it was linked to another Google account meanwhile, `409 GOOGLE_ACCOUNT_CONFLICT`; if another workspace user now has the same email, `409 GOOGLE_LINK_REQUIRES_LOGIN`; if the account (status other than `active`) or workspace is inactive, `403` and nothing is changed. If that account's email is still unverified when the link commits, its password is cleared, the passwords of that workspace's admin accounts with the same email are replaced, their sessions and Admin API keys revoked, and the extension tokens of every user in that workspace issued before the link invalidated, in the same transaction as the link. If several workspaces use the email, `409 GOOGLE_LINK_REQUIRES_LOGIN`. If only an admin identity (email or username, active or not) uses it, `409`. Otherwise a new owner + workspace + trial is created exactly as in register, with `emailVerified=true`. When Google does not vouch for current ownership of the address (see above), creating the account also needs a `register` code for that email in `emailCode` (`409 GOOGLE_EMAIL_CODE_REQUIRED` when it is missing, even if email codes are unavailable; §4.1.1 code errors when it is wrong).
   - Response `data`: same shape as `/api/auth/register`, including `adminToken` when the user has an active workspace admin account with the same email in the same workspace and the Google email equals the account's current email.
   - Errors: `401 GOOGLE_TOKEN_INVALID`, `401 GOOGLE_EMAIL_UNVERIFIED`, `409 GOOGLE_ACCOUNT_CONFLICT` (the email or the Google identity conflicts with an existing link), `409 GOOGLE_LINK_REQUIRES_LOGIN`, `409 GOOGLE_EMAIL_CODE_REQUIRED`, `400 EMAIL_TOO_LONG`, `400 NAME_TOO_LONG`, §4.1.1 code errors, `409` email belongs to an admin-only account, `403` account or workspace inactive, `503 GOOGLE_NOT_CONFIGURED`.
9. **`POST /api/auth/google/exchange`** (Public, rate-limited `30/min`; desktop loopback PKCE)
   - Request: `{ "code": "...", "codeVerifier": "...", "redirectUri": "http://127.0.0.1:<port>/...", "emailCode": "123456", "workspaceName": "...", "locale": "en" }`
   - `redirectUri` must be `http://` on `127.0.0.1`, `[::1]` or `localhost`, with no user info or fragment and an explicit port in `1–65535`, else `400 INVALID_REDIRECT_URI`. The server exchanges the code with the desktop client and then applies §4.1 item 8. Google authorization codes are single-use. After `409 GOOGLE_EMAIL_CODE_REQUIRED` the desktop client (1) asks the user for the email address of the Google account they chose (the response does not echo it) and requests a `register` code for it with `POST /api/auth/email/send-code`, (2) asks the user for the code it received, (3) starts a new PKCE authorization, and (4) calls this endpoint again with the new `code` and the email code as `emailCode`.
   - Response: same as item 8. Errors: `400 INVALID_REDIRECT_URI` plus the errors of item 8.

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
| `429` | `RESEND_COOLDOWN` | New code requested within 60 seconds; body has `retryAfterSeconds` |
| `400` | `PASSWORD_TOO_LONG` | New password longer than 72 bytes |
| `400` | `EMAIL_TOO_LONG` | Email longer than 191 characters |
| `400` | `NAME_TOO_LONG` | Display or workspace name longer than 255 characters |
| `400` | `INVALID_PURPOSE` | `purpose` is not `register` or `reset_password` |
| `503` | `EMAIL_CODE_UNAVAILABLE` | No mail transport: `RESEND_API_KEY` is unset (outside production, `MAIL_LOG_ONLY=true` logs codes instead) |
| `401` | `GOOGLE_TOKEN_INVALID` | Google token or code exchange failed verification |
| `401` | `GOOGLE_EMAIL_UNVERIFIED` | Google account email is not verified |
| `409` | `GOOGLE_ACCOUNT_CONFLICT` | The email or Google identity conflicts with an existing account link |
| `409` | `SIGN_IN_REQUIRED` | `/admin/register` only: the workspace was created but its credentials changed before a session could be issued; sign in |
| `409` | `GOOGLE_EMAIL_CODE_REQUIRED` | New account for a Google address Google cannot vouch for; send a `register` code as `emailCode` |
| `409` | `GOOGLE_LINK_REQUIRES_LOGIN` | An account with this email exists but Google cannot vouch for current ownership (or several workspaces use it); sign in with the password |
| `400` | `INVALID_REDIRECT_URI` | Desktop redirect URI is not a loopback address |
| `503` | `GOOGLE_NOT_CONFIGURED` | Google sign-in is not configured |

#### 4.1.2 Login-Required Gate (Option A, owner-approved for #47)

- Extension and desktop work locally without login. Cloud Sync, starting the 14-day Pro trial, AI quota, the Admin Portal and `wapro-app` require a signed-in account with a verified email (Google, or email + password with an email code) — this is the target rule; see the rollout note below for what the server enforces today. Unauthenticated `/api/*` calls keep the guest behaviour in §4.1 item 1 and §3.2 (`402 UPGRADE_REQUIRED` for `tenantId=0`).
- Rollout: until the clients in #54–#56 ship, the server runs with `AUTH_EMAIL_CODE_REQUIRED=false`, so new email registrations are accepted with `emailVerified=false` and existing accounts keep working. The flag is switched on once those clients send `code`; the owner decided (2026-12-17) that existing unverified accounts must verify before Cloud Sync, trial or Admin Portal access; the server enforces that under #64 once the clients can complete verification.
- Unauthenticated BulkMessage is limited on the client to 10 recipients per send and 3 sends per local day; exceeding either opens the Sign-In / Upgrade prompt.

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
         "features": { "cloud_sync": true, "cloud_media": true, "bulk_campaigns": true, "ai": true, "plugins_webhooks": false, "team_portal": true },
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
       "periodKey": "2026-12",
       "trialEndsAt": "2026-12-30T00:00:00Z",
       "currentPeriodEnd": null,
       "cancelAtPeriodEnd": false,
       "hasStripeCustomer": false,
       "features": { "cloud_sync": true, "cloud_media": true, "bulk_campaigns": true, "ai": true, "plugins_webhooks": false, "team_portal": true },
       "pages": { ... },
       "operations": { ... },
       "entitlementToken": "<24h-HS256-jwt>",
       "entitlementExpiresAt": 1766000000
     }
     ```
3. **`POST /api/billing/checkout-session`** (Bearer JWT required)
   - Request: `{ "planCode": "pro" | "business", "interval": "month" | "year", "quantity": 1, "successUrl": "...", "cancelUrl": "..." }`
   - Response `data`: `{ "checkoutUrl": "https://checkout.stripe.com/..." }`
4. **`POST /api/billing/portal-session`** (Bearer JWT required)
   - Request: `{ "returnUrl": "..." }`
   - Response `data`: `{ "portalUrl": "https://billing.stripe.com/..." }`
5. **`POST /api/webhooks/stripe`** (Public, `Stripe-Signature` verified)
   - Response: `200 OK` `{ "received": true }` (idempotent via `billing_events.stripe_event_id`).

---

## 5. Admin Portal API Contract (`/admin/*`)

1. **`POST /admin/register`** (Public, rate-limited `10/min`)
   - Request: `{ "email": "...", "password": "<>=8 chars>", "displayName": "...", "workspaceName": "...", "locale": "en", "code": "123456" }`
   - `code` follows the same rule as `POST /api/auth/register`; code errors use §4.1.1. Admin Portal password reset and Google sign-in use `POST /api/auth/password/reset` and `POST /api/auth/google` (use the returned `adminToken`).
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
   - Response `data`: `SubscriptionSnapshot` (tenant-scoped; super admins may pass `?tenantId=<id>`).
3. **`POST /admin/billing/checkout-session`** (Bearer Admin Token)
   - Request: `{ "planCode": "pro" | "business", "interval": "month" | "year", "quantity": 1, "successUrl": "...", "cancelUrl": "..." }`
   - Response `data`: `{ "checkoutUrl": "..." }`
4. **`POST /admin/billing/portal-session`** (Bearer Admin Token)
   - Request: `{ "returnUrl": "..." }`
   - Response `data`: `{ "portalUrl": "..." }`

---

## 6. Cross-App URL & Funnel Conventions

- **Website Pricing Pro / Business CTA**:
  `https://admin-portal.wapro.ai/register?plan=<pro|business>&interval=<month|year>`
- **Website Header Sign In**:
  `https://admin-portal.wapro.ai/login`
- **Stripe Checkout Success / Cancel**:
  - Success: `https://admin-portal.wapro.ai/billing?checkout=success`
  - Cancel: `https://admin-portal.wapro.ai/billing?checkout=canceled`
- **Stripe Customer Portal Return**:
  `https://admin-portal.wapro.ai/billing`
