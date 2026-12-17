-- 20261217_001_auth_email_verification_google_mysql.sql
-- Issue #53: email verification codes, password reset and Google sign-in.
-- Safe and idempotent for existing MySQL deployments.

SET @db_name := DATABASE();

-- 1) users.email_verified
SELECT COUNT(*) INTO @col_exists
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = @db_name
  AND TABLE_NAME = 'users'
  AND COLUMN_NAME = 'email_verified';

SET @ddl := IF(@col_exists = 0,
  'ALTER TABLE `users` ADD COLUMN `email_verified` tinyint(1) NOT NULL DEFAULT 0 AFTER `password`',
  'SELECT 1');

PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 2) users.google_sub (nullable) and its unique index, checked independently
SELECT COUNT(*) INTO @col_exists
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = @db_name
  AND TABLE_NAME = 'users'
  AND COLUMN_NAME = 'google_sub';

SET @ddl := IF(@col_exists = 0,
  'ALTER TABLE `users` ADD COLUMN `google_sub` varchar(255) COLLATE utf8mb4_bin DEFAULT NULL AFTER `email_verified`',
  'SELECT 1');

PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SELECT COUNT(*) INTO @idx_exists
FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = @db_name
  AND TABLE_NAME = 'users'
  AND INDEX_NAME = 'idx_users_google_sub';

SET @ddl := IF(@idx_exists = 0,
  'ALTER TABLE `users` ADD UNIQUE INDEX `idx_users_google_sub` (`google_sub`)',
  'SELECT 1');

PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 2b) users.credential_version: extension JWTs carrying an older `cv` claim are rejected
SELECT COUNT(*) INTO @col_exists
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = @db_name
  AND TABLE_NAME = 'users'
  AND COLUMN_NAME = 'credential_version';

SET @ddl := IF(@col_exists = 0,
  'ALTER TABLE `users` ADD COLUMN `credential_version` bigint unsigned NOT NULL DEFAULT 0 AFTER `google_sub`',
  'SELECT 1');

PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 3) One-time email codes (latest code per email + purpose; only a keyed hash is stored)
CREATE TABLE IF NOT EXISTS `email_verification_codes` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `email` varchar(191) COLLATE utf8mb4_bin NOT NULL,
  `purpose` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `code_hash` varchar(128) COLLATE utf8mb4_unicode_ci NOT NULL,
  `issuance` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `expires_at` datetime(3) NOT NULL,
  `attempts` bigint NOT NULL DEFAULT 0,
  `last_sent_at` datetime(3) NOT NULL,
  `consumed_at` datetime(3) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_email_codes_email_purpose` (`email`, `purpose`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4) Corrective step for a code table created by an earlier sandbox build without `issuance`
SELECT COUNT(*) INTO @col_exists
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = @db_name
  AND TABLE_NAME = 'email_verification_codes'
  AND COLUMN_NAME = 'issuance';

SET @ddl := IF(@col_exists = 0,
  'ALTER TABLE `email_verification_codes` ADD COLUMN `issuance` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '''' AFTER `code_hash`',
  'SELECT 1');

PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 5) Email keys compare exactly (binary), so distinct mailboxes never share cooldown or attempts
SELECT COUNT(*) INTO @needs_bin
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = @db_name
  AND TABLE_NAME = 'email_verification_codes'
  AND COLUMN_NAME = 'email'
  AND COLLATION_NAME <> 'utf8mb4_bin';

SET @ddl := IF(@needs_bin > 0,
  'ALTER TABLE `email_verification_codes` MODIFY COLUMN `email` varchar(191) COLLATE utf8mb4_bin NOT NULL',
  'SELECT 1');

PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 6) Corrective step for a users.google_sub column added by an earlier sandbox build with a
--    case-insensitive collation or width 191: Google subjects (up to 255 ASCII characters)
--    compare exactly.
SELECT COUNT(*) INTO @needs_bin
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = @db_name
  AND TABLE_NAME = 'users'
  AND COLUMN_NAME = 'google_sub'
  AND (COLLATION_NAME <> 'utf8mb4_bin' OR CHARACTER_MAXIMUM_LENGTH < 255);

SET @ddl := IF(@needs_bin > 0,
  'ALTER TABLE `users` MODIFY COLUMN `google_sub` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL',
  'SELECT 1');

PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
