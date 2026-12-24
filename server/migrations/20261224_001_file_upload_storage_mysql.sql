-- Files belong to a workspace: the same content is stored and counted once in it.
-- Each step looks for itself whether it is still needed, so the file can run again after an interruption and on
-- databases that AutoMigrate created, which have the columns but not the keys.

-- Files that are there already count as stored. The default fills them in together with the column.
SET @ddl := IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'file_uploads' AND COLUMN_NAME = 'stored_at'
), 'SELECT 1', 'ALTER TABLE file_uploads
  ADD COLUMN stored_at timestamp NULL DEFAULT CURRENT_TIMESTAMP COMMENT ''When the file was stored, empty while it is being uploaded'' AFTER last_upload_at');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl := IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'file_uploads' AND COLUMN_NAME = 'stored_at' AND COLUMN_DEFAULT IS NOT NULL
), 'ALTER TABLE file_uploads ALTER COLUMN stored_at SET DEFAULT NULL', 'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl := IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'file_uploads' AND COLUMN_NAME = 'released_at'
), 'SELECT 1', 'ALTER TABLE file_uploads
  ADD COLUMN released_at timestamp NULL DEFAULT NULL COMMENT ''When an entry of the file in the media library was deleted'' AFTER stored_at');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl := IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'file_uploads' AND COLUMN_NAME = 'deleting_at'
), 'SELECT 1', 'ALTER TABLE file_uploads
  ADD COLUMN deleting_at timestamp NULL DEFAULT NULL COMMENT ''When the deletion of the file was last tried'' AFTER released_at');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- One file per content in a workspace. Of several records the first stored one stays. The files of the others are
-- only not counted any more.
SET @todo := NOT EXISTS (
  SELECT 1 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'file_uploads' AND INDEX_NAME = 'idx_file_uploads_tenant_checksum'
);
SET @ddl := IF(@todo, 'DELETE other FROM file_uploads other
  JOIN file_uploads kept ON kept.tenant_id = other.tenant_id AND kept.checksum = other.checksum
    AND (kept.stored_at IS NULL, kept.id) < (other.stored_at IS NULL, other.id)', 'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl := IF(@todo, 'ALTER TABLE file_uploads ADD UNIQUE KEY idx_file_uploads_tenant_checksum (tenant_id, checksum)', 'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl := IF(EXISTS (
  SELECT 1 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'file_uploads' AND INDEX_NAME = 'idx_file_uploads_unique_checksum_user'
), 'ALTER TABLE file_uploads DROP INDEX idx_file_uploads_unique_checksum_user', 'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl := IF(EXISTS (
  SELECT 1 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'file_uploads' AND INDEX_NAME = 'idx_file_uploads_tenant_url'
), 'SELECT 1', 'ALTER TABLE file_uploads ADD KEY idx_file_uploads_tenant_url (tenant_id, file_url(191))');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl := IF(EXISTS (
  SELECT 1 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'file_uploads' AND INDEX_NAME = 'idx_file_uploads_released_at'
), 'SELECT 1', 'ALTER TABLE file_uploads ADD KEY idx_file_uploads_released_at (released_at)');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- For the question whether a file is still used in the media library of the workspace.
SET @ddl := IF(EXISTS (
  SELECT 1 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cloud_media' AND INDEX_NAME = 'idx_cloud_media_tenant_url'
), 'SELECT 1', 'ALTER TABLE cloud_media ADD KEY idx_cloud_media_tenant_url (tenant_id, url(191))');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Who uploaded a file and when an entry was deleted: a deleted entry comes back only after a later upload by its user.
CREATE TABLE IF NOT EXISTS file_upload_users (
  file_upload_id bigint unsigned NOT NULL,
  user_id bigint unsigned NOT NULL,
  uploaded_at datetime(6) NOT NULL,
  PRIMARY KEY (file_upload_id, user_id)
);

SET @ddl := IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cloud_media' AND COLUMN_NAME = 'removed_at'
), 'SELECT 1', 'ALTER TABLE cloud_media ADD COLUMN removed_at datetime(6) NULL DEFAULT NULL COMMENT ''When the entry was deleted'' AFTER is_deleted');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
