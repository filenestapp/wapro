-- 20260814_001_add_whatsapp_message_tasks_waiting_online_mysql.sql
-- Add waiting_online to whats_app_message_tasks so tasks that failed because
-- the WhatsApp account was offline are marked as waiting and get retried
-- immediately when the account comes back online.
-- Idempotent: the column/index are only added when they do not exist yet.
SET @db_name := DATABASE();

SELECT COUNT(*) INTO @column_exists
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = @db_name
  AND TABLE_NAME = 'whats_app_message_tasks'
  AND COLUMN_NAME = 'waiting_online';

SET @ddl := IF(@column_exists = 0,
  'ALTER TABLE `whats_app_message_tasks`
    ADD COLUMN `waiting_online` tinyint(1) NOT NULL DEFAULT 0 AFTER `last_error`,
    ADD KEY `idx_whatsapp_message_tasks_waiting` (`waiting_online`)',
  'SELECT 1');

PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
