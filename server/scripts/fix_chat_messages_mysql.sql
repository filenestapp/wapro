-- 修复 cloud_chat_messages 表的脚本 (MySQL版本)
-- 基于 message_id 字段更新 chat_id 和 from 字段

-- 首先查看数据样本
SELECT id, message_id, chat_id, `from`
FROM cloud_chat_messages
WHERE message_id IS NOT NULL
  AND message_id != ''
LIMIT 10;

-- 更新群组消息 (包含 g.us 的消息)
-- 群组消息格式：第一个值_群组ID_第三个值_发送者ID_..._g.us
UPDATE cloud_chat_messages
SET chat_id = CASE
    WHEN message_id IS NOT NULL
         AND message_id != ''
         AND SUBSTRING_INDEX(SUBSTRING_INDEX(message_id, '_', 2), '_', -1) != ''
    THEN CONCAT(SUBSTRING_INDEX(SUBSTRING_INDEX(message_id, '_', 2), '_', -1), '@g.us')
    ELSE chat_id
END,
    `from` = CASE
        WHEN message_id IS NOT NULL
         AND message_id != ''
         AND SUBSTRING_INDEX(SUBSTRING_INDEX(SUBSTRING_INDEX(message_id, '_', 4), '_', -1), '_', 1) != ''
        THEN SUBSTRING_INDEX(SUBSTRING_INDEX(message_id, '_', 4), '_', 1)
        ELSE `from`
    END,
    updated_at = CURRENT_TIMESTAMP
WHERE message_id LIKE '%g.us%'
  AND message_id IS NOT NULL
  AND message_id != '';

-- 更新非群组消息 (不包含 g.us 的消息)
-- 非群组消息格式：第一个值_联系人ID_... (可能包含 @c.us 或其他后缀)
UPDATE cloud_chat_messages
SET chat_id = CASE
    WHEN message_id IS NOT NULL
         AND message_id != ''
         AND SUBSTRING_INDEX(SUBSTRING_INDEX(message_id, '_', 2), '_', -1) != ''
    THEN CASE
        WHEN SUBSTRING_INDEX(SUBSTRING_INDEX(message_id, '_', 2), '_', -1) LIKE '%@%'
        THEN SUBSTRING_INDEX(SUBSTRING_INDEX(message_id, '_', 2), '_', -1)
        ELSE CONCAT(SUBSTRING_INDEX(SUBSTRING_INDEX(message_id, '_', 2), '_', -1), '@c.us')
    END
    ELSE chat_id
END,
    updated_at = CURRENT_TIMESTAMP
WHERE message_id NOT LIKE '%g.us%'
  AND message_id IS NOT NULL
  AND message_id != '';

-- 查看更新统计
SELECT
    COUNT(*) as total_updated,
    SUM(CASE WHEN message_id LIKE '%g.us%' THEN 1 ELSE 0 END) as group_messages,
    SUM(CASE WHEN message_id NOT LIKE '%g.us%' THEN 1 ELSE 0 END) as personal_messages,
    SUM(CASE WHEN chat_id IS NOT NULL AND chat_id != '' THEN 1 ELSE 0 END) as with_chat_id,
    SUM(CASE WHEN `from` IS NOT NULL AND `from` != '' THEN 1 ELSE 0 END) as with_from_field
FROM cloud_chat_messages
WHERE message_id IS NOT NULL
  AND message_id != '';

-- 查看更新后的数据样本
SELECT id, message_id, chat_id, `from`
FROM cloud_chat_messages
WHERE message_id IS NOT NULL
  AND message_id != ''
LIMIT 20;

-- 查看具体的示例数据
SELECT
    id,
    message_id,
    chat_id,
    `from`,
    CASE
        WHEN message_id LIKE '%g.us%' THEN '群组消息'
        ELSE '个人消息'
    END as message_type
FROM cloud_chat_messages
WHERE message_id IS NOT NULL
  AND message_id != ''
ORDER BY id
LIMIT 10;