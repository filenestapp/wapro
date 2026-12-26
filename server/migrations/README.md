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

MySQL copies the whole table for this. Others can read during the copy, but every write to the table
waits until it is done, and such requests can time out. The copy starts once no open transaction has
written to the table. At the end it needs a short exclusive lock, so it also waits for transactions that
have read the table, and new reads queue behind it. Each wait may take 60 seconds. If the one at the end
takes longer, MySQL discards the whole copy and the old table stays. Run the file again then.

Run it in a maintenance window. Before it:

- Verify a restorable backup, and rehearse on a copy with as many rows as production. Note how long it
  takes.
- Check that the data disk has room for a second copy of the table with its indexes, on the primary and
  on every replica.
- Expect replicas to fall behind: each starts its own copy only when the one on the primary is done.
- Look for long transactions with `SELECT * FROM information_schema.INNODB_TRX`, and stop the jobs that
  read or write chat messages.

Run this file alone and only once at a time. Without `--dir` the runner applies every pending file, so
put a copy of this one into an empty directory. The ledger knows a file by its name and content, so it
counts as applied afterwards. Do not change the copy: with another content every later run would stop
with a checksum error. In the root of the repository:

```bash
dir="$(mktemp -d)"
cp server/migrations/20261223_002_chat_message_body_mediumtext_mysql.sql "$dir"
server/scripts/run-migrations.sh --env-file server/.env --dir "$dir" --dry-run
server/scripts/run-migrations.sh --env-file server/.env --dir "$dir"
rm -r "$dir"
```

Losing the connection, or killing the client, does not stop the copy on the server. Look for the `ALTER`
in `SHOW FULL PROCESSLIST` before starting it again, and end it with `KILL <id>` if it has to stop. An
`ALTER` that is gone from the list has not always succeeded. `SHOW FULL COLUMNS FROM cloud_chat_messages`
tells: if `body` is `mediumtext`, it is done, and running the file again changes nothing and records it.
If `body` is still `text`, running the file again copies the whole table again.

It does not depend on a server version. Until it has run, the server refuses a longer message alone and
stores the others. Afterwards a manual full sync stores the messages that were refused before.

To go back, first look for messages that no longer fit, and decide what happens to them:

```sql
SELECT id, LENGTH(body) FROM cloud_chat_messages WHERE LENGTH(body) > 65535;
```

Then change the column, which copies the table again. In strict mode MySQL refuses while a longer
message is stored. Without it, MySQL cuts the message off with only a warning, so set the mode in the
same session. Use the character set and collation that `SHOW FULL COLUMNS FROM cloud_chat_messages`
gives for `body`, for example:

```sql
SET SESSION sql_mode = CONCAT(@@SESSION.sql_mode, ',STRICT_ALL_TABLES');
SET SESSION lock_wait_timeout = 60;
ALTER TABLE cloud_chat_messages
  MODIFY COLUMN body TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL,
  ALGORITHM=COPY, LOCK=SHARED;
```

At last delete the row of this file from the ledger, and check that one row was deleted. With a wrong
name MySQL deletes nothing and reports no error:

```sql
DELETE FROM schema_migrations WHERE version = '20261223_002_chat_message_body_mediumtext_mysql.sql';
```

After that the next run without `--dir` applies the file again.

### Integration tables

`20261223_003_integrations_mysql.sql` creates `integration_connections`, `integration_actions` and
`integration_runs` for `/api/integrations`. It changes no existing table and can be run again.

Run it before the first start of the server that has these routes. That server also needs
`INTEGRATION_SECRET_KEYS` (see `.env.example`). Without it the routes answer `503` and the rest of the
server works. An older server ignores the tables.

To go back, run the older server and drop the three tables, `integration_connections` last. This deletes
all connections, actions and runs. Then delete the row of this file from `schema_migrations`.

### Plugins that run integration actions

`20261223_004_plugin_actions_mysql.sql` replaces `webhook_url` and `credential_id` of `cloud_plugins` with
`action_id` and `sync_action_id`. It can be run again. Plugins stored before it have no action and do
nothing until one is chosen.

Run it together with the server that uses these columns. An older server cannot save plugins afterwards,
and the newer one cannot do so before it. Running the older server again needs the two old columns back:

```sql
ALTER TABLE cloud_plugins
  ADD COLUMN webhook_url text COLLATE utf8mb4_unicode_ci NOT NULL,
  ADD COLUMN credential_id varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT '',
  DROP COLUMN action_id,
  DROP COLUMN sync_action_id;
```

Their former contents are gone. Then delete the row of this file from `schema_migrations`.

### Open invoice of a subscription

`20261224_003_subscription_open_invoice_mysql.sql` adds `subscriptions.has_open_invoice`. It can be run
again. Run it before the first start of the server that comes with it, because that server cannot store a
subscription, and so no new workspace, without the column. An older server works with the column too.

To go back, run the older server, drop the column and delete the row of this file from
`schema_migrations`.

### Connections that renew their access token

`20261224_005_integration_oauth2_mysql.sql` adds the column `auth_settings` to `integration_connections`. It
changes no rows and can be run again. It needs `20261223_003_integrations_mysql.sql`.

Run it before the server that comes with it, which cannot save connections without the column. An older
server ignores it, but cannot run connections of type `oauth2`. To go back, delete those connections, run
the older server and drop the column. Then delete the row of this file from `schema_migrations`.

### Keys of synced records

`20261224_004_sync_record_user_keys_mysql.sql` makes the IDs in `cloud_messages`, `cloud_knowledge_entries`,
`cloud_todos` and `cloud_custom_tags` unique for each user instead of for the whole table. It changes no
rows, lets the server work meanwhile and can be run again. AutoMigrate alone cannot remove the old keys.

Run it before the server that comes with it. An older server works with the new keys too, and the newer
server works before it as the older one does. Campaign IDs stay unique for the whole table.

It needs MySQL 8.0.

To go back, run the older server first: with the old keys, the second user cannot store a shared entry
again. Then list the IDs that several users have, for each table with its ID column:

```sql
SELECT message_id, COUNT(*), GROUP_CONCAT(user_id) FROM cloud_messages GROUP BY message_id HAVING COUNT(*) > 1;
SELECT entry_id, COUNT(*), GROUP_CONCAT(user_id) FROM cloud_knowledge_entries GROUP BY entry_id HAVING COUNT(*) > 1;
SELECT todo_id, COUNT(*), GROUP_CONCAT(user_id) FROM cloud_todos GROUP BY todo_id HAVING COUNT(*) > 1;
SELECT tag_id, COUNT(*), GROUP_CONCAT(user_id) FROM cloud_custom_tags GROUP BY tag_id HAVING COUNT(*) > 1;
```

Only one user can keep each of these IDs. Back up the tables, decide which rows to delete, and delete
them. MySQL refuses the next step while one is left, and changes nothing in that table:

```sql
ALTER TABLE cloud_messages ADD UNIQUE KEY idx_message_tenant (message_id), DROP KEY uq_cloud_messages_user_message;
ALTER TABLE cloud_knowledge_entries ADD UNIQUE KEY idx_knowledge_tenant (entry_id), DROP KEY uq_cloud_knowledge_entries_user_entry;
ALTER TABLE cloud_todos ADD UNIQUE KEY idx_todo_tenant (todo_id), DROP KEY uq_cloud_todos_user_todo;
ALTER TABLE cloud_custom_tags ADD UNIQUE KEY idx_tag_tenant (tag_id), DROP KEY uq_cloud_custom_tags_user_tag;
```

Then delete the row of this file from `schema_migrations`.

### Seat invitations

`20261224_002_seat_invitations_mysql.sql` creates `seat_invitations` and adds `users.joined_at`, which
decides who keeps the plan when a workspace uses more seats than it has. It can be run again.

Run it before the server that comes with it, which cannot count the seats in use without them. An older
server ignores both. It leaves `joined_at` empty for a user who joins between the migration and the start
of the new server, so fill it in once after no older server runs any more:

```sql
UPDATE users SET joined_at = COALESCE(created_at, CURRENT_TIMESTAMP(3)) WHERE joined_at IS NULL;
```

To go back, run the older server, drop `seat_invitations` and the column `users.joined_at`, and delete the
row of this file from `schema_migrations`. Open invitations are gone, and their links stop working.

### Storage of uploaded files

`20261224_001_file_upload_storage_mysql.sql` adds `stored_at`, `released_at` and `deleting_at` to `file_uploads`,
stores the same content once per workspace instead of once per user, creates `file_upload_users`, and adds
`removed_at` and an index to `cloud_media`. It can be run again: each step looks for itself whether it is still needed.

Run it before the first start of the server that enforces the storage of a plan. Without the columns that server
answers `500` to every upload, to every deletion in the media library and to the subscription request. Run it on
databases that AutoMigrate created too: they have the columns, but not the unique key and the indexes, so the same
content could be stored and counted twice.

The older server must not take uploads after it: it stores a file that a colleague has already, but cannot save its
record. So stop the older server, run the migration and start the new one.

The new server deletes only files whose last entry in the media library a user deletes after the migration. Older
files without an entry stay too: the server adds an entry for each at its first start, if the last upload was more
than 7 days ago. That includes files whose entry was deleted before the migration, so they show up again. Count
them after the migration and before the new server starts, and let the owner decide whether that is wanted. The
query changes nothing:

```sql
SELECT f.tenant_id, COUNT(*) AS files, SUM(f.file_size) AS bytes FROM file_uploads f
WHERE NOT EXISTS (SELECT 1 FROM cloud_media m
  WHERE m.tenant_id = f.tenant_id AND m.url = f.file_url AND m.is_deleted = false)
GROUP BY f.tenant_id;
```

If several users of a workspace uploaded the same content, only the first record stays. The other files stay where
they are and are not counted any more.

To go back:

1. Stop the new server.
2. Put the old key back and drop the new keys and columns. If the old key does not fit, a user who moved to another
   workspace has the same content in both. Delete one of the two records first:

   ```sql
   DELETE FROM file_uploads WHERE stored_at IS NULL OR deleting_at IS NOT NULL;
   ALTER TABLE file_uploads
     ADD UNIQUE KEY idx_file_uploads_unique_checksum_user (checksum, user_id),
     DROP INDEX idx_file_uploads_tenant_checksum,
     DROP INDEX idx_file_uploads_tenant_url,
     DROP INDEX idx_file_uploads_released_at,
     DROP COLUMN stored_at,
     DROP COLUMN released_at,
     DROP COLUMN deleting_at;
   ALTER TABLE cloud_media DROP INDEX idx_cloud_media_tenant_url, DROP COLUMN removed_at;
   DROP TABLE file_upload_users;
   ```

3. Delete the row of this file from `schema_migrations` and start the older server.

### Campaigns on several devices

`20261226_001_campaign_devices_mysql.sql` adds the columns to `cloud_campaigns` that name the device and the
run that send a campaign, with a request to cancel it, and an index. It also notes the WhatsApp number of the
seat on each stored campaign. It can be run again.

Run it before the server that comes with it, which cannot read campaigns without the columns. An older server
works with them too. Campaigns written by an older server during the rollout can still have an empty number.
Legacy routes accept them. Run the backfill again after the older server stops writing so the device routes
can match them to their number.

Roll back the server only before releasing the device-aware clients. After client release, keep this server version or later.
For a pre-release rollback, the columns can stay. To remove them, drop the index
`idx_cloud_campaigns_user_number` and the columns `whatsapp_number`, `assigned_device_id`,
`assigned_device_label`, `active_run_token`, `cancel_requested_at`, `force_cancelled`, `control_version` and
`progress_version`, and delete the row of this file from `schema_migrations`. After that nobody knows which
device sends a campaign, so the devices keep their scheduled campaigns waiting.
