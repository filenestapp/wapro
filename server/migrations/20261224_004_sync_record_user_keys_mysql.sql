-- The baseline makes the IDs of templates, knowledge base entries, to-dos and custom tags unique for the
-- whole table. Entries from the shared configuration have the same ID for every user, so only the first
-- user could store them. An ID is now unique for each user, as the server looks it up.
-- Changes no rows, lets others read and write meanwhile and can be run again. One ALTER per table, so a
-- failed uniqueness check leaves the old key of that table in place.
-- Run it before the server that comes with it. See README.md for the way back.

-- Give up rather than queue every other statement on these tables behind a waiting ALTER.
SET @old_lock_wait_timeout := COALESCE(@old_lock_wait_timeout, @@SESSION.lock_wait_timeout);
SET SESSION lock_wait_timeout = 60;

SET @has_user_key := EXISTS (
  SELECT 1 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cloud_messages'
    AND INDEX_NAME = 'uq_cloud_messages_user_message'
);
SET @drop_old := (
  SELECT GROUP_CONCAT(CONCAT('DROP INDEX `', REPLACE(index_name, '`', '``'), '`') ORDER BY index_name)
  FROM (
    SELECT INDEX_NAME AS index_name FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cloud_messages'
      AND NON_UNIQUE = 0 AND INDEX_NAME <> 'PRIMARY'
    GROUP BY INDEX_NAME
    HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME) = 'message_id'
  ) AS old_keys
);
SET @changes := CONCAT_WS(', ',
  IF(@has_user_key, NULL, 'ADD UNIQUE INDEX uq_cloud_messages_user_message (user_id, message_id)'),
  @drop_old);
SET @ddl := IF(@changes = '', 'SELECT 1', CONCAT('ALTER TABLE cloud_messages ', @changes, ', ALGORITHM=INPLACE, LOCK=NONE'));
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @has_user_key := EXISTS (
  SELECT 1 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cloud_knowledge_entries'
    AND INDEX_NAME = 'uq_cloud_knowledge_entries_user_entry'
);
SET @drop_old := (
  SELECT GROUP_CONCAT(CONCAT('DROP INDEX `', REPLACE(index_name, '`', '``'), '`') ORDER BY index_name)
  FROM (
    SELECT INDEX_NAME AS index_name FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cloud_knowledge_entries'
      AND NON_UNIQUE = 0 AND INDEX_NAME <> 'PRIMARY'
    GROUP BY INDEX_NAME
    HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME) = 'entry_id'
  ) AS old_keys
);
SET @changes := CONCAT_WS(', ',
  IF(@has_user_key, NULL, 'ADD UNIQUE INDEX uq_cloud_knowledge_entries_user_entry (user_id, entry_id)'),
  @drop_old);
SET @ddl := IF(@changes = '', 'SELECT 1', CONCAT('ALTER TABLE cloud_knowledge_entries ', @changes, ', ALGORITHM=INPLACE, LOCK=NONE'));
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @has_user_key := EXISTS (
  SELECT 1 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cloud_todos'
    AND INDEX_NAME = 'uq_cloud_todos_user_todo'
);
SET @drop_old := (
  SELECT GROUP_CONCAT(CONCAT('DROP INDEX `', REPLACE(index_name, '`', '``'), '`') ORDER BY index_name)
  FROM (
    SELECT INDEX_NAME AS index_name FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cloud_todos'
      AND NON_UNIQUE = 0 AND INDEX_NAME <> 'PRIMARY'
    GROUP BY INDEX_NAME
    HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME) = 'todo_id'
  ) AS old_keys
);
SET @changes := CONCAT_WS(', ',
  IF(@has_user_key, NULL, 'ADD UNIQUE INDEX uq_cloud_todos_user_todo (user_id, todo_id)'),
  @drop_old);
SET @ddl := IF(@changes = '', 'SELECT 1', CONCAT('ALTER TABLE cloud_todos ', @changes, ', ALGORITHM=INPLACE, LOCK=NONE'));
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @has_user_key := EXISTS (
  SELECT 1 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cloud_custom_tags'
    AND INDEX_NAME = 'uq_cloud_custom_tags_user_tag'
);
SET @drop_old := (
  SELECT GROUP_CONCAT(CONCAT('DROP INDEX `', REPLACE(index_name, '`', '``'), '`') ORDER BY index_name)
  FROM (
    SELECT INDEX_NAME AS index_name FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cloud_custom_tags'
      AND NON_UNIQUE = 0 AND INDEX_NAME <> 'PRIMARY'
    GROUP BY INDEX_NAME
    HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME) = 'tag_id'
  ) AS old_keys
);
SET @changes := CONCAT_WS(', ',
  IF(@has_user_key, NULL, 'ADD UNIQUE INDEX uq_cloud_custom_tags_user_tag (user_id, tag_id)'),
  @drop_old);
SET @ddl := IF(@changes = '', 'SELECT 1', CONCAT('ALTER TABLE cloud_custom_tags ', @changes, ', ALGORITHM=INPLACE, LOCK=NONE'));
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET SESSION lock_wait_timeout = @old_lock_wait_timeout;
SET @old_lock_wait_timeout := NULL;
