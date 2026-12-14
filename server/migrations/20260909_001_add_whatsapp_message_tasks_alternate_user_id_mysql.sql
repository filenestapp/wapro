-- 20260909_001_add_whatsapp_message_tasks_alternate_user_id_mysql.sql
-- Add alternate_user_id to whats_app_message_tasks so retry_until_online
-- messages can alternate between the primary sender account and the
-- configured fallback accounts when sending.
-- Idempotent: the column is only added when it does not exist yet.
SET @db_name := DATABASE();

SELECT COUNT(*) INTO @column_exists
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = @db_name
  AND TABLE_NAME = 'whats_app_message_tasks'
  AND COLUMN_NAME = 'alternate_user_id';

SET @ddl := IF(@column_exists = 0,
  'ALTER TABLE `whats_app_message_tasks`
    ADD COLUMN `alternate_user_id` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '''' AFTER `user_id`',
  'SELECT 1');

PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
