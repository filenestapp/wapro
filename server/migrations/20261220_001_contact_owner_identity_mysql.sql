-- Preserve every row, including tombstones. Refuse ambiguous data before DDL.
CREATE TEMPORARY TABLE contact_identity_preflight (
  ok TINYINT NOT NULL,
  CONSTRAINT valid_contact_identity CHECK (ok = 1)
);

INSERT INTO contact_identity_preflight
SELECT NOT EXISTS (
  SELECT 1 FROM cloud_contacts
  WHERE tenant_id IS NULL OR user_id IS NULL OR contact_external_id IS NULL
    OR TRIM(contact_external_id) = ''
) AND NOT EXISTS (
  SELECT 1 FROM cloud_contacts
  GROUP BY tenant_id, user_id, contact_external_id
  HAVING COUNT(*) > 1
);

-- The SQL baseline has only a nonunique external ID lookup. Older GORM
-- schemas also have a single-column global unique index. Preserve lookups.
SET @has_owner_key := EXISTS (
  SELECT 1 FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'cloud_contacts'
    AND non_unique = 0
  GROUP BY index_name
  HAVING COUNT(*) = 3 AND COUNT(sub_part) = 0
    AND GROUP_CONCAT(column_name ORDER BY seq_in_index) = 'tenant_id,user_id,contact_external_id'
);
SET @drop_global := (
  SELECT GROUP_CONCAT(CONCAT('DROP INDEX `', REPLACE(index_name, '`', '``'), '`') ORDER BY index_name)
  FROM (
    SELECT index_name FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'cloud_contacts'
      AND non_unique = 0 AND index_name <> 'PRIMARY'
    GROUP BY index_name
    HAVING COUNT(*) = 1 AND MAX(column_name) = 'contact_external_id'
  ) AS old_keys
);
DROP TEMPORARY TABLE contact_identity_preflight;

-- One InnoDB ALTER so a failed uniqueness check leaves the old key intact.
SET @changes := CONCAT_WS(', ', IF(@has_owner_key, NULL,
  'ADD UNIQUE INDEX uq_cloud_contacts_owner_external (tenant_id, user_id, contact_external_id)'), @drop_global);
SET @statement := IF(@changes = '', 'SELECT 1', CONCAT('ALTER TABLE cloud_contacts ', @changes));
PREPARE contact_ddl FROM @statement;
EXECUTE contact_ddl;
DEALLOCATE PREPARE contact_ddl;
