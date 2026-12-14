-- 撤销之前的错误修复脚本
-- 这个脚本会清除错误的 from 字段值，但保留 chat_id 用于重新修复

-- 首先备份当前状态
CREATE TABLE IF NOT EXISTS cloud_chat_messages_backup_before_revert AS
SELECT * FROM cloud_chat_messages;

-- 撤销 from 字段的错误更新（将空的 from 字段设为 NULL，因为个人消息不应该有 from）
UPDATE cloud_chat_messages
SET `from` = NULL
WHERE `from` = '' OR `from` IS NULL;

-- 撤销 chat_id 的错误更新（清除重复后缀的 chat_id，为重新修复做准备）
UPDATE cloud_chat_messages
SET chat_id = NULL
WHERE chat_id LIKE '%@g.us@g.us' OR chat_id LIKE '%@c.us@c.us';

SELECT 'Revert completed. Ready to run the corrected fix script.' as status;