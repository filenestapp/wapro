-- MySQL 8.0.13+. The baseline makes message_id unique for the whole table, so a group message
-- that one tenant stored was refused for every other tenant. Identity is now per tenant for a
-- group message (its members share one row) and per user for a private one.
-- Changes no rows and lets others read and write meanwhile. MySQL refuses the file if it cannot.
-- Run it before the server that comes with it. The older server works with the new schema too.
-- See README.md for the preconditions and the way back.

-- Give up rather than queue every other statement on these tables behind a waiting ALTER.
SET @old_lock_wait_timeout := COALESCE(@old_lock_wait_timeout, @@SESSION.lock_wait_timeout);
SET SESSION lock_wait_timeout = 60;

-- The user who owns the message, or 0 for a group message. A column, because MySQL can only add
-- an index on an expression by copying the table. The comparison is exact, as in the server.
SET @has_owner := EXISTS (
  SELECT 1 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cloud_chat_messages'
    AND COLUMN_NAME = 'owner_user_id'
);
SET @ddl := IF(@has_owner, 'SELECT 1',
  'ALTER TABLE cloud_chat_messages ADD COLUMN owner_user_id BIGINT UNSIGNED GENERATED ALWAYS AS (IF(chat_id LIKE _utf8mb4''%@g.us'' COLLATE utf8mb4_bin, 0, user_id)) VIRTUAL, ALGORITHM=INPLACE, LOCK=NONE');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @has_owner_key := EXISTS (
  SELECT 1 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cloud_chat_messages'
    AND INDEX_NAME = 'uq_chat_message_owner'
);
SET @has_message_lookup := EXISTS (
  SELECT 1 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cloud_chat_messages'
    AND INDEX_NAME = 'idx_chat_message_message_id'
);
SET @has_user_chat := EXISTS (
  SELECT 1 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cloud_chat_messages'
    AND INDEX_NAME = 'idx_chat_message_user_chat_time'
);
-- The baseline key, or the wider one that older GORM schemas have.
SET @drop_old := (
  SELECT GROUP_CONCAT(CONCAT('DROP INDEX `', REPLACE(index_name, '`', '``'), '`') ORDER BY index_name)
  FROM (
    SELECT INDEX_NAME AS index_name FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cloud_chat_messages'
      AND NON_UNIQUE = 0 AND INDEX_NAME <> 'PRIMARY'
    GROUP BY INDEX_NAME
    HAVING GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) IN ('message_id', 'tenant_id,user_id,message_id')
      AND COUNT(*) = COUNT(COLUMN_NAME)
  ) AS old_keys
);
-- One ALTER, so a failed uniqueness check leaves the old key in place.
SET @changes := CONCAT_WS(', ',
  IF(@has_owner_key, NULL, 'ADD UNIQUE INDEX uq_chat_message_owner (tenant_id, message_id, owner_user_id)'),
  IF(@has_message_lookup, NULL, 'ADD INDEX idx_chat_message_message_id (message_id)'),
  IF(@has_user_chat, NULL, 'ADD INDEX idx_chat_message_user_chat_time (user_id, chat_id, is_deleted, `timestamp`)'),
  @drop_old);
SET @ddl := IF(@changes = '', 'SELECT 1', CONCAT('ALTER TABLE cloud_chat_messages ', @changes, ', ALGORITHM=INPLACE, LOCK=NONE'));
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @has_state_user_chat := EXISTS (
  SELECT 1 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cloud_chat_message_user_states'
    AND INDEX_NAME = 'idx_chat_message_user_state_user_chat_time'
);
SET @ddl := IF(@has_state_user_chat, 'SELECT 1',
  'ALTER TABLE cloud_chat_message_user_states ADD INDEX idx_chat_message_user_state_user_chat_time (user_id, chat_id, is_deleted, `timestamp`), ALGORITHM=INPLACE, LOCK=NONE');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET SESSION lock_wait_timeout = @old_lock_wait_timeout;
SET @old_lock_wait_timeout := NULL;
