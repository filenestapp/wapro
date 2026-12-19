-- GORM databases may only have the regular tenant lookup index.
-- A duplicate tenant must stop the migration. Never choose or delete a row.
SET @has_unique_tenant := EXISTS (
  SELECT 1 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tenant_public_configs'
    AND NON_UNIQUE = 0
  GROUP BY INDEX_NAME
  HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME) = 'tenant_id'
);
SET @ddl := IF(@has_unique_tenant, 'SELECT 1',
  'ALTER TABLE `tenant_public_configs` ADD UNIQUE INDEX `uq_tenant_public_configs_tenant_id` (`tenant_id`)');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
