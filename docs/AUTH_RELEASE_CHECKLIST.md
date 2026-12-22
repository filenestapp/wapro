# Release checklist for sign-up and verification email

For #180, under #64 and #72. This document authorizes nothing. Each deployment, migration,
configuration change and activation needs its own approval from the owner. Both
`AUTH_EMAIL_CODE_REQUIRED` and `AUTH_REQUIRE_VERIFIED_EMAIL` stay `false` until step 5.

## 1. Before the migration

- [ ] The release commit is on `main` and all checks passed on it.
- [ ] A backup of the production database exists, and restoring it was tried on a separate server.
- [ ] Every run of the migration script starts without inherited variables. An exported `DATABASE_DSN` or
      `DB_*` value can otherwise take the place of the one in the file and select another database:

      ```bash
      ENV_FILE=/path/to/the.env
      env -i PATH="$PATH" HOME="$HOME" server/scripts/run-migrations.sh --dry-run --env-file "$ENV_FILE"
      ```

- [ ] The host and database name in the file are the ones you mean. When the file has a `DATABASE_DSN`, only
      that value counts and its `DB_*` values are ignored. Check this before each run, first for the restored
      copy and again for production.
- [ ] The command shows only the `pending` migrations you expect. Only then apply them:

      ```bash
      env -i PATH="$PATH" HOME="$HOME" server/scripts/run-migrations.sh --env-file "$ENV_FILE"
      ```

- [ ] The migrations ran on the restored copy without an error. In particular, `20261219_001` stops if a
      workspace has duplicate public settings.
- [ ] The query below ran on the copy. It only reads data. Decide what to do with each row found.

Before #180 a failure during sign-up could leave a partial workspace. The query lists workspaces from
self-service sign-up that miss a subscription, an account owner or an administrator of their own:

```sql
SELECT t.id, t.created_at, t.is_active,
       s.id IS NULL AS no_subscription,
       NOT EXISTS (
         SELECT 1 FROM users u
         WHERE u.tenant_id = t.id
           AND CAST(COALESCE(u.role, '') AS BINARY) = CAST('owner' AS BINARY)
           AND COALESCE(u.email, '') <> ''
       ) AS no_owner,
       a.id IS NULL AS no_admin
FROM tenants t
LEFT JOIN subscriptions s ON s.tenant_id = t.id
LEFT JOIN admin_users a ON a.id = t.admin_user_id AND a.tenant_id = t.id
WHERE t.external_id LIKE 'ws-%'
HAVING no_subscription OR no_owner OR no_admin
ORDER BY t.created_at;
```

A workspace without a subscription works as a Free workspace. Whether it gets a trial now is the
owner's decision. Nothing in the server repairs these rows automatically.

## 2. Migration

- [ ] Run the migrations once, from one place, before any new server process starts. New code needs
      `email_verification_codes` and `account_email_budgets` for every code it issues.
- [ ] Run `--dry-run` again. It shows no `pending` line.

The migrations are not reversed when the server is rolled back.

## 3. Server processes (replicas)

- [ ] All processes use the same `JWT_SECRET` and the same `AUTH_EMAIL_CODE_SECRET`. When the second is empty,
      codes use `JWT_SECRET`. A code issued by one process fails on another if the secret in use differs.
- [ ] The clocks are synchronized, and all processes use the same time zone and the same `loc` value in
      `DATABASE_DSN`. Expiry, waiting times and the cleanup depend on it.
- [ ] `TRUSTED_PROXIES` lists every proxy, load balancer or CDN in front of the server. Otherwise visitors
      behind the same unlisted proxy share one limit.
- [ ] `RESEND_API_KEY` and `MAIL_FROM` are set, and `MAIL_LOG_ONLY` is not `true`.
- [ ] The system gives a process more than 30 seconds to stop. A shorter time can lose accepted messages.
- [ ] `/health` answers on every process. It shows only that the process runs. Also sign in with a test
      account, which uses the database.

| Limit | Where it applies |
| --- | --- |
| Registration and reset codes: one per 60 seconds for an address | All processes together |
| Signed-in and recovery messages: 1 per 60 seconds, 5 per hour, 10 per 24 hours for an address | All processes together |
| Requests per minute for one IP address | Each process separately |
| Registration codes and reset codes: 30 each, accepted in any 20 seconds | Each process separately |
| Signed-in and recovery messages: 10 being sent at the same time | Each process separately |

With several processes, the last three limits multiply by their number. When a process has no free place, a
request for a code gets `503 EMAIL_CODE_UNAVAILABLE`, and no code is stored. Registration,
password reset and signed-in requests cannot take each other's places.

A message lost in a crash or refused by the mail service is not sent again. For registration and reset the
person asks for a new code after 60 seconds. Signed-in requests may have to wait longer, as told in
`Retry-After`. A change of the account address may have to start again with the code to the old address.

Every process deletes codes that expired more than 24 hours ago and delivery histories unchanged for
48 hours, at startup and then every hour. Processes may do this at the same time.

## 4. After the deployment, with both flags still off

- [ ] Restart is complete on every process, and each one runs the new version.
- [ ] Create a workspace with a test account. It has an owner and an administrator. It also has a trial if
      `BILLING_DEFAULT_TRIAL_DAYS` is greater than 0.
- [ ] Test real delivery: ask for a password reset code for the test account, receive it and use it. With several
      processes, use a code on another process than the one that sent it.
- [ ] If Google sign-in is configured, create a workspace with a Google test account.
- [ ] Watch the server log for `email code refused`, `email code delivery failed`, `email code eligibility
      check failed` and `Failed to delete expired email codes`.
- [ ] The query in step 1 finds no workspace with `created_at` after the deployment.

## 5. Activation, in this order

1. [ ] Extension, desktop app, Admin Portal and website versions that ask for codes are released, and users
       have had time to update.
2. [ ] The open items in #72 are complete, including the check on supported devices.
3. [ ] The delivery test in step 4 passed.
4. [ ] Owner approval, then `AUTH_EMAIL_CODE_REQUIRED=true` and a restart of every process.
5. [ ] On every process, registration without a code is refused and registration with a received code
       works. Delivery errors stay rare for an agreed time.
6. [ ] Owner approval, then `AUTH_REQUIRE_VERIFIED_EMAIL=true` and a restart of every process.
7. [ ] On every process, an unverified test workspace is limited to Free and a verified one is not.

To undo an activation, set the flags back to `false` in the opposite order and restart every process.

## Open decisions

These change `COMMERCIAL_CONTRACT.md` and need a separate review and the owner's approval:

- **A longer limit for public code requests.** Registration and reset have a 60-second wait for an address.
  Whether they also get an hourly and daily limit, as signed-in requests have, is open.
- **A temporary Google failure looks like an invalid Google sign-in.** When Google's keys cannot be loaded and
  no usable copy is stored, or when Google answers the code exchange with a server error, the client gets
  `401 GOOGLE_TOKEN_INVALID`. When Google cannot be reached for the exchange, it gets a general `500`. All
  three could become `503 GOOGLE_UNAVAILABLE`, so clients can offer "try again". An unknown key, a bad
  signature and a refused code would stay `401`. After a failed exchange the desktop app must start a new
  authorization, because it cannot know whether the code was used.
