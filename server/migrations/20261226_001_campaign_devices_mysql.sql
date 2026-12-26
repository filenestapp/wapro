-- One device sends a campaign, and the other devices of the same account and number can see and control it.
-- Adds the columns for that and notes the WhatsApp number of the stored campaigns. Can be run again.
-- Run it before the server that comes with it. The older server works with the new schema too. See README.md.

-- Give up rather than queue every other statement on this table behind a waiting ALTER.
SET @old_lock_wait_timeout := COALESCE(@old_lock_wait_timeout, @@SESSION.lock_wait_timeout);
SET SESSION lock_wait_timeout = 60;

-- All columns come in one ALTER, so either all of them exist or none.
SET @ddl := IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cloud_campaigns' AND COLUMN_NAME = 'assigned_device_id'
), 'SELECT 1', 'ALTER TABLE cloud_campaigns
  ADD COLUMN whatsapp_number VARCHAR(191) NOT NULL DEFAULT '''',
  ADD COLUMN assigned_device_id VARCHAR(64) NOT NULL DEFAULT '''',
  ADD COLUMN assigned_device_label VARCHAR(191) NOT NULL DEFAULT '''',
  ADD COLUMN active_run_token VARCHAR(64) NOT NULL DEFAULT '''',
  ADD COLUMN cancel_requested_at DATETIME(3) NULL,
  ADD COLUMN force_cancelled TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN control_version BIGINT UNSIGNED NOT NULL DEFAULT 0,
  ADD COLUMN progress_version BIGINT UNSIGNED NOT NULL DEFAULT 0,
  ADD INDEX idx_cloud_campaigns_user_number (user_id, whatsapp_number, is_deleted)');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- An account without a number has a placeholder, which is not a number.
UPDATE cloud_campaigns AS campaign
JOIN users AS owner ON owner.id = campaign.user_id AND owner.tenant_id = campaign.tenant_id
SET campaign.whatsapp_number = owner.external_id
WHERE campaign.whatsapp_number = '' AND owner.external_id <> '' AND owner.external_id NOT LIKE 'acct:%';

SET SESSION lock_wait_timeout = @old_lock_wait_timeout;
SET @old_lock_wait_timeout := NULL;
