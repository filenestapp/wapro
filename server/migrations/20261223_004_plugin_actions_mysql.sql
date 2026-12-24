-- A plugin names the integration actions it runs instead of an address and a saved key.
-- Does nothing if the columns are changed already.
SET @ddl := IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cloud_plugins' AND COLUMN_NAME = 'webhook_url'
), 'ALTER TABLE cloud_plugins
  ADD COLUMN action_id varchar(40) NOT NULL DEFAULT '''' AFTER icon,
  ADD COLUMN sync_action_id varchar(40) NOT NULL DEFAULT '''' AFTER action_id,
  DROP COLUMN webhook_url,
  DROP COLUMN credential_id', 'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
