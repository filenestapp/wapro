# SQL Migrations

This is the single directory for WAPro MySQL SQL migrations.

## Current Layout

- `000001_baseline_current_schema_mysql.sql`

  Current baseline schema generated from the latest production schema on 2026-06-24. Use it to initialize a fresh database or mark an existing up-to-date database as having the baseline applied.

## Rules

1. Keep all SQL migrations in this directory.
2. Do not add SQL files under `server/internal/db/migrations`.
3. Do not edit an already applied migration. Add a new migration instead.
4. Every migration must be safe to run repeatedly where possible.
5. Use increasing filenames so lexical order is execution order.

Recommended naming:

```text
YYYYMMDD_NNN_short_description_mysql.sql
```

Example:

```text
20260624_001_add_call_log_search_index_mysql.sql
```

## Execute

Run all pending migrations:

```bash
server/scripts/run-migrations.sh --env-file server/.env
```

Or use a direct DSN:

```bash
DATABASE_DSN='user:pass@tcp(localhost:3306)/wapro?charset=utf8mb4&parseTime=True&loc=Local' \
  server/scripts/run-migrations.sh
```

Dry run:

```bash
server/scripts/run-migrations.sh --env-file server/.env --dry-run
```

### Choosing a migration directory

From the repository root, `--dir server/migrations` is equivalent to omitting
`--dir`. An absolute path or a symlink to that same directory also enables
the two historical compatibility checks described below. Each check requires
the original filename and SHA-256. Copies in a separate directory run as
written, even if their filenames and contents match the originals.

Run `bash server/scripts/run-migrations.test.sh` to check path selection,
dry runs and checksum handling with a local test double. This test makes
no database connections.

## Idempotency

The runner creates and uses `schema_migrations`:

```sql
CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(255) NOT NULL PRIMARY KEY,
  checksum CHAR(64) NOT NULL,
  executed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```

Behavior:

- If a migration version is not recorded, it is executed and recorded.
- If a migration version is recorded with the same checksum, it is skipped.
- If a migration version is recorded with a different checksum, execution stops.

This protects applied migrations from accidental edits. SQL files should still be authored to be re-runnable when practical, especially for manually executed recovery.

## Databases initialized with AutoMigrate

Before reconciling an existing installation, verify the intended database, take
a consistent backup and test its restoration on an isolated MySQL server. Run
the migration script on that copy first. A dry run reports the ledger only.
It does not establish whether an unrecorded table, column or seed is present.

- The July task-table prerequisite is included before the August alterations.
  Its SQL matches the original file used by older installations.
- For the built-in August 12 and September 17 scripts, the runner recognizes
  the immutable file hashes. It checks the existing quoted ID width and
  corrects the legacy guard for the sent user ID during execution. It retains
  the alternate sender width upgrade. Existing compatible nullable sender
  fields are left intact.
- The tenant public configuration migration requires a single-column unique
  index on tenant_id. If duplicate rows exist, the migration stops. Resolve
  ownership with the workspace administrator before proceeding.
- The SQL ledger and application role initialization are separate. On startup
  the server initializes active workspaces with no WhatsApp roles. Each
  workspace is processed in its own transaction. Existing roles, user
  assignments and administrator changes remain untouched.

After execution, repeat the dry run, compare checksums and inspect the indexes.
Do not mark every pending version as applied or modify a published SQL file.
MySQL DDL can commit independently of the migration ledger. If interrupted,
inspect the schema and ledger before resuming.

### Contact identity

`20261220_001_contact_owner_identity_mysql.sql` scopes external IDs to a tenant and user.
Stop contact writers and verify a restorable backup first. The preflight rejects null keys,
blank external IDs and duplicate owner tuples, including soft-deleted records. Investigate
any rejected rows before continuing. The migration moves existing global external ID
uniqueness to the owner tuple in one ALTER and preserves the baseline lookup index.
Run it on existing GORM databases as well as SQL baseline installations. AutoMigrate
alone cannot remove the old unique index. Do not restore global uniqueness after
different owners have stored the same external ID.

### Chat message identity

`20261223_001_chat_message_owner_identity_mysql.sql` needs MySQL 8.0.13 or later. The chat
list needs 8.0.21 or later to be fast: older versions ignore its optimizer hint. The file stores a group
message once per tenant and a private one once per user, instead of once in the whole table. It
changes no rows. Others can read and write while it runs. If it cannot get its short table locks
within 60 seconds, it stops: run it again, finished steps are skipped.

Order of a release:

1. This migration alone. The older server works with the new schema, so nothing else has to change at
   the same time. The new server must not come first: on the old key it refuses a private message
   that another user has stored, and on the key of an older GORM database it can store a group
   message twice, which stops this migration later.
2. The new server.
3. The extension that waits for every message to be stored (#244). It relies on the results of the new
   server, which say for each message whether sending it again can help.

A database that AutoMigrate creates has no unique key on messages until this migration has run, so
run it there before the first start of the new server too.

Before it:

- Verify a restorable backup, and rehearse on a copy with as many rows as production.
- Find group messages that one tenant stored twice. Only an older GORM database can have them, and
  they stop the migration with the old key still in place:

  ```sql
  SELECT tenant_id, message_id, COUNT(*) FROM cloud_chat_messages
  WHERE chat_id LIKE _utf8mb4'%@g.us' COLLATE utf8mb4_bin
  GROUP BY tenant_id, message_id HAVING COUNT(*) > 1;
  ```

  Merge each group: keep the row with the latest `data_updated_at` (on a tie the highest `id`), make
  sure that every member has a row in `cloud_chat_message_user_states`, then delete the other rows.
  Their `user_id` only says who uploaded them.

To go back:

1. Run the older server again.
2. Check that the old key still fits. For the SQL baseline that is `(message_id)`: no `message_id` may
   be stored twice in the whole table, which is only true until two owners have stored the same
   message. For an older GORM database it was `(tenant_id, user_id, message_id)`: check it the same way.
3. Add the old key again as `UNIQUE INDEX idx_chat_message_unique`.
4. Drop `uq_chat_message_owner`, `idx_chat_message_message_id` and then the column `owner_user_id`.
   The other two indexes can stay.
5. Delete the row of this file from `schema_migrations`. Otherwise a later run skips it.

### Long chat messages

`20261223_002_chat_message_body_mediumtext_mysql.sql` changes `cloud_chat_messages.body` from `TEXT` to
`MEDIUMTEXT`, so that messages over 65,535 bytes can be stored. It changes no content.

MySQL copies the whole table for this. Others can read meanwhile, but every write to the table waits
until the copy is done, and such requests can time out. So:

- Verify a restorable backup, and rehearse on a copy with as many rows as production. Note how long it
  takes and that the disk has room for a second copy of the table.
- Run it at a quiet time, when a pause in storing chat messages of that length is acceptable.
- If it cannot get its table lock within 60 seconds, it stops without a change: run it again.

It does not depend on a server version. Until it has run, the server refuses a longer message alone and
stores the others. Afterwards a manual full sync stores the messages that were refused before.

To go back, change the column to `TEXT` again, which also copies the table. MySQL refuses that while a
longer message is stored. Then delete the row of this file from `schema_migrations`.

### Integration tables

`20261223_003_integrations_mysql.sql` creates `integration_connections`, `integration_actions` and
`integration_runs` for `/api/integrations`. It changes no existing table and can be run again.

Run it before the first start of the server that has these routes. That server also needs
`INTEGRATION_SECRET_KEYS` (see `.env.example`). Without it the routes answer `503` and the rest of the
server works. An older server ignores the tables.

To go back, run the older server and drop the three tables, `integration_connections` last. This deletes
all connections, actions and runs. Then delete the row of this file from `schema_migrations`.
