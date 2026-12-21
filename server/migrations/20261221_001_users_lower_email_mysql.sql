-- MySQL 8.0.13+. Use the same expression and collation as password login.
-- Multiple seats can share a blank address. This is not a uniqueness constraint.
SET @has_lower_email_index := (
    SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'
      AND INDEX_NAME = 'idx_users_lower_email'
);
SET @lower_email_ddl := IF(@has_lower_email_index = 0,
    'ALTER TABLE `users` ADD INDEX `idx_users_lower_email` ((LOWER(`email`)))',
    'SELECT 1');
PREPARE add_lower_email FROM @lower_email_ddl;
EXECUTE add_lower_email;
DEALLOCATE PREPARE add_lower_email;
