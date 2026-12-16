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
   - Request: `{ "email": "...", "password": "<>=8 chars>", "displayName": "...", "workspaceName": "...", "locale": "en" }`
   - Response `data`:
     ```json
     {
       "user": { "id": 1, "externalId": "acct:...", "email": "...", "displayName": "...", "phone": "", "locale": "en", "role": "owner" },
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
   - Request: `{ "email": "...", "password": "<>=8 chars>", "displayName": "...", "workspaceName": "...", "locale": "en" }`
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
