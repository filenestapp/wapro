-- 20260812_001_add_whatsapp_message_tasks_quoted_message_id_mysql.sql
-- Add quoted_message_id to whats_app_message_tasks so queued WhatsApp messages
-- can quote (reply to) an earlier message.
ALTER TABLE `whats_app_message_tasks`
  ADD COLUMN `quoted_message_id` varchar(191) NOT NULL DEFAULT '' AFTER `business_id`;
