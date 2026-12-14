-- 修复 cloud_chat_messages 表的脚本
-- 基于 message_id 字段更新 chat_id 和 from 字段

-- 首先查看数据样本
SELECT id, message_id, chat_id, "from"
FROM cloud_chat_messages
WHERE message_id IS NOT NULL
  AND message_id != ''
LIMIT 10;

-- 更新群组消息 (包含 g.us 的消息)
-- 群组消息格式：第一个值_群组ID_第三个值_发送者ID_..._g.us
UPDATE cloud_chat_messages
SET chat_id = (
    CASE
        WHEN split_part(message_id, '_', 2) IS NOT NULL
             AND split_part(message_id, '_', 2) != ''
        THEN split_part(message_id, '_', 2) || '@g.us'
        ELSE chat_id
    END,
    "from" = (
        CASE
            WHEN split_part(message_id, '_', 4) IS NOT NULL
                 AND split_part(message_id, '_', 4) != ''
            THEN split_part(message_id, '_', 4)
            ELSE "from"
        END
    ),
    updated_at = CURRENT_TIMESTAMP
WHERE message_id LIKE '%g.us%'
  AND message_id IS NOT NULL
  AND message_id != '';

-- 更新非群组消息 (不包含 g.us 的消息)
-- 非群组消息格式：第一个值_联系人ID_..._c.us 或没有后缀
UPDATE cloud_chat_messages
SET chat_id = (
    CASE
        WHEN split_part(message_id, '_', 2) IS NOT NULL
             AND split_part(message_id, '_', 2) != ''
        THEN
            CASE
                WHEN split_part(message_id, '_', 2) LIKE '%@%'
                THEN split_part(message_id, '_', 2)
                ELSE split_part(message_id, '_', 2) || '@c.us'
            END
        ELSE chat_id
    END,
    updated_at = CURRENT_TIMESTAMP
WHERE message_id NOT LIKE '%g.us%'
  AND message_id IS NOT NULL
  AND message_id != '';

-- 查看更新结果
SELECT COUNT(*) as total_updated,
       COUNT(CASE WHEN message_id LIKE '%g.us%' THEN 1 END) as group_messages,
       COUNT(CASE WHEN message_id NOT LIKE '%g.us%' THEN 1 END) as personal_messages
FROM cloud_chat_messages
WHERE message_id IS NOT NULL
  AND message_id != '';

-- 查看更新后的数据样本
SELECT id, message_id, chat_id, "from"
FROM cloud_chat_messages
WHERE message_id IS NOT NULL
  AND message_id != ''
LIMIT 10;