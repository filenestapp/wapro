-- 20260917_001_add_whatsapp_message_tasks_sent_phone_mysql.sql
-- 1) Widen alternate_user_id so it can hold multiple comma-separated sender
--    phone numbers (WHATSAPP_DEFAULT_SENDER_PHONES may configure several).
-- 2) Add sent_phone so a successful send records which alternate phone number
--    actually delivered the message (empty when the primary user_id account sent it).
-- Idempotent: each column change is applied only when needed.
SET @db_name := DATABASE();

-- 1) alternate_user_id -> varchar(512)
SELECT CHARACTER_MAXIMUM_LENGTH INTO @alt_len
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = @db_name
  AND TABLE_NAME = 'whats_app_message_tasks'
  AND COLUMN_NAME = 'alternate_user_id';

SET @ddl := IF(@alt_len IS NOT NULL AND @alt_len < 512,
  'ALTER TABLE `whats_app_message_tasks`
    MODIFY COLUMN `alternate_user_id` varchar(512) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT ''''',
  'SELECT 1');

PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 2) add sent_phone
SELECT COUNT(*) INTO @column_exists
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = @db_name
  AND TABLE_NAME = 'whats_app_message_tasks'
  AND COLUMN_NAME = 'sent_phone';

SET @ddl := IF(@column_exists = 0,
  'ALTER TABLE `whats_app_message_tasks`
    ADD COLUMN `sent_user_id` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '''' AFTER `request_id`',
  'SELECT 1');

PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
