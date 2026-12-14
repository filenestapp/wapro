-- 20260814_002_add_whatsapp_message_task_failures_mysql.sql
-- Create whatsapp_message_task_failures to persist one row per failed send
-- attempt (failure time and reason). Multiple failures of the same task keep
-- multiple rows so any single failure can be reviewed afterwards.
CREATE TABLE IF NOT EXISTS `whats_app_message_task_failures` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `task_id` bigint unsigned NOT NULL,
  `attempt` bigint NOT NULL,
  `error` text NOT NULL,
  `failed_at` datetime(3) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_whatsapp_message_task_failures_task` (`task_id`),
  KEY `idx_whatsapp_message_task_failures_failed_at` (`failed_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
