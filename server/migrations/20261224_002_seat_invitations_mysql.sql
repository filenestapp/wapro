-- Invitations to the seats of a workspace. A row exists until the invitation is accepted or withdrawn.
CREATE TABLE IF NOT EXISTS seat_invitations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  created_at DATETIME(3) DEFAULT NULL,
  updated_at DATETIME(3) DEFAULT NULL,
  tenant_id BIGINT UNSIGNED NOT NULL,
  email VARCHAR(191) COLLATE utf8mb4_bin NOT NULL,
  whats_app_role_id BIGINT UNSIGNED DEFAULT NULL,
  handover_user_id BIGINT UNSIGNED DEFAULT NULL,
  token_digest CHAR(64) NOT NULL,
  sent_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  UNIQUE KEY idx_seat_invitations_tenant_email (tenant_id, email),
  UNIQUE KEY idx_seat_invitations_token_digest (token_digest),
  UNIQUE KEY idx_seat_invitations_handover_user_id (handover_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- When a user joined the workspace. It decides who keeps the plan when too many seats are in use.
-- Does nothing if the column is there already.
SET @ddl := IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'joined_at'
), 'SELECT 1', 'ALTER TABLE users ADD COLUMN joined_at DATETIME(3) DEFAULT NULL');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
UPDATE users SET joined_at = COALESCE(created_at, CURRENT_TIMESTAMP(3)) WHERE joined_at IS NULL;
