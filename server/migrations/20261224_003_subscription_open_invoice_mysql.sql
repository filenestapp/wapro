-- Whether the newest Stripe invoice of a subscription still waits for its payment.
-- Does nothing if the column exists already. Run it before the server that comes with it.
SET @ddl := IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscriptions' AND COLUMN_NAME = 'has_open_invoice'
), 'SELECT 1', 'ALTER TABLE subscriptions ADD COLUMN has_open_invoice TINYINT(1) NOT NULL DEFAULT 0');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
