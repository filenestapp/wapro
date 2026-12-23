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

`20261223_001_chat_message_owner_identity_mysql.sql` stores a group message once per tenant
and a private one once per user, instead of once in the whole table. It changes no rows.
Data under the baseline key always passes. On an older GORM database, a group message stored
twice in one tenant stops the ALTER and leaves the old key in place: investigate those rows first.

Server versions from before and after this change work with both schemas, so the migration can run
first, on its own. An extension release that waits for every message to be stored (#244) needs only
this migration to be live, not the new server. The ALTER reads the whole table and can take a while
on a large one: run it at a quiet time, after a verified backup.

To go back, restore `UNIQUE INDEX idx_chat_message_unique (message_id)` and drop
`uq_chat_message_owner`. This is only possible until two owners have stored the same message.
