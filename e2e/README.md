# WAPro Commercial E2E Verification Suite

Offline contract unit checks, full commercial API lifecycle verification, and Playwright UI smoke tests aligned with [docs/COMMERCIAL_CONTRACT.md](../docs/COMMERCIAL_CONTRACT.md).

## Prerequisites

- Node.js `>= 20` (uses built-in `node:test`, `node:assert/strict`, `node:crypto`, and `fetch`)
- For `smoke.playwright.mjs`: Playwright (`npm install --no-save playwright && npx playwright install chromium`)

## 1. Offline Contract Unit Tests

Validates Stripe HMAC-SHA256 webhook signing (`Stripe-Signature: t=...,v1=...`), subscription webhook payload builders, `SubscriptionSnapshot` schema expectations, and commercial error constants (`402 UPGRADE_REQUIRED`, `402 SEAT_LIMIT_REACHED`, `429 AI_QUOTA_EXCEEDED`):

```bash
npm run test:unit
# or:
node --test contract.test.mjs website-redirects.test.mjs
```

## 2. Commercial API Lifecycle Test

Runs the full commercial API lifecycle against a running `server/` instance:

1. `GET /api/billing/plans` — verifies Free / Pro / Business catalog parity
2. `POST /api/auth/register` — verifies 14-day Pro trial `SubscriptionSnapshot` and `entitlementToken`
3. `POST /api/auth/bind-whatsapp` — verifies seat #1 bind and `402 SEAT_LIMIT_REACHED` on seat #2
4. `GET /api/billing/subscription`, `GET /api/user/plugins` (`402 UPGRADE_REQUIRED`), and `POST /api/user/ai/normalTranslator` (`X-AI-Credits-Remaining` / `X-AI-Credits-Limit`)
5. `POST /api/webhooks/stripe` — signed `customer.subscription.updated` (Business upgrade + replay idempotency), then seat #2: `409 SEAT_CONFIRMATION_REQUIRED` without a confirmation, bound with `confirmNewSeat: true`
6. `POST /api/webhooks/stripe` — signed `customer.subscription.deleted` (Business until the paid period ends, then Free + `402 UPGRADE_REQUIRED` on `cloud_sync`)

### Offline Dry-Run

```bash
node api-commercial-lifecycle.mjs --dry-run
```

### Live Server Run

Start the server with `AUTH_EMAIL_CODE_REQUIRED=false`. The test creates an account and cannot read the emailed code. The clocks of the script and the server must agree, because step 6 waits for the end of a paid period of 10 seconds.

```bash
API_BASE_URL=http://localhost:8080 \
STRIPE_WEBHOOK_SECRET=whsec_your_server_secret \
npm run test:lifecycle
```

Set `TEST_EXHAUST_AI_QUOTA=1` to also exhaust Free's 50 monthly credits after downgrade and assert `429 AI_QUOTA_EXCEEDED`.

## 3. Playwright Smoke Suite (`website/` + `admin-portal/`)

Verifies the `website/` pricing funnel (`/pricing` Monthly/Yearly toggle and `/register?plan=...` CTAs) and `admin-portal/` routes (`/register`, `/login`, `/billing`):

```bash
WEBSITE_URL=http://localhost:3000 \
ADMIN_PORTAL_URL=http://localhost:5173 \
npm run test:smoke
```

Use `--dry-run` or `--help` to inspect targets without launching Chromium.
