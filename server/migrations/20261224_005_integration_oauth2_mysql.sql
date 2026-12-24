-- Settings of connections that sign in with OAuth 2.0 client credentials, as JSON without the secret.
-- Changes no rows and does nothing if the column exists already. Run it before the server that comes with it.
SET @ddl := IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'integration_connections' AND COLUMN_NAME = 'auth_settings'
), 'SELECT 1', 'ALTER TABLE integration_connections ADD COLUMN auth_settings text NULL AFTER auth_username');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
