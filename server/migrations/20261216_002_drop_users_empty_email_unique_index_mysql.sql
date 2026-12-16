-- 20261216_002_drop_users_empty_email_unique_index_mysql.sql
-- Drop unique constraint on users.email (idx_user_email_tenant) because WhatsApp-only seat users
-- store an empty email string (''), which collides under a unique index in multi-seat workspaces.
-- Replace with non-unique idx_users_email if not already present.

SET @db_name := DATABASE();

SELECT COUNT(*) INTO @unique_idx_exists
FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = @db_name
  AND TABLE_NAME = 'users'
  AND INDEX_NAME = 'idx_user_email_tenant';

SET @drop_ddl := IF(@unique_idx_exists > 0,
  'ALTER TABLE `users` DROP INDEX `idx_user_email_tenant`',
  'SELECT 1');

PREPARE stmt_drop FROM @drop_ddl;
EXECUTE stmt_drop;
DEALLOCATE PREPARE stmt_drop;

SELECT COUNT(*) INTO @nonunique_idx_exists
FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = @db_name
  AND TABLE_NAME = 'users'
  AND INDEX_NAME = 'idx_users_email';

SET @add_ddl := IF(@nonunique_idx_exists = 0,
  'ALTER TABLE `users` ADD INDEX `idx_users_email` (`email`)',
  'SELECT 1');

PREPARE stmt_add FROM @add_ddl;
EXECUTE stmt_add;
DEALLOCATE PREPARE stmt_add;
