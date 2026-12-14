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
