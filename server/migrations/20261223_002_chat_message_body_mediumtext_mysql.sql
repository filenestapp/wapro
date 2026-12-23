-- A TEXT body holds 65,535 bytes, and WhatsApp messages can be longer. MEDIUMTEXT holds 16 MB.
-- MySQL can only do this by copying the table. Others can read meanwhile, but not write.
-- Run it at a quiet time. See README.md. Servers before and after this change work with both types.

-- Give up rather than queue every other statement on this table behind a waiting ALTER.
SET @old_lock_wait_timeout := COALESCE(@old_lock_wait_timeout, @@SESSION.lock_wait_timeout);
SET SESSION lock_wait_timeout = 60;

-- Keeps the character set of the column. Nothing to do if the column is not a TEXT any more.
SET @ddl := COALESCE((
  SELECT CONCAT('ALTER TABLE cloud_chat_messages MODIFY COLUMN body MEDIUMTEXT CHARACTER SET ',
    CHARACTER_SET_NAME, ' COLLATE ', COLLATION_NAME, ' NULL, ALGORITHM=COPY, LOCK=SHARED')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cloud_chat_messages'
    AND COLUMN_NAME = 'body' AND DATA_TYPE = 'text'
), 'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET SESSION lock_wait_timeout = @old_lock_wait_timeout;
SET @old_lock_wait_timeout := NULL;
