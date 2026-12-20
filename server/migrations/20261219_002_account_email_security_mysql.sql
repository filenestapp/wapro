-- Authenticated delivery quotas and the audit trail for completed mailbox changes.
CREATE TABLE IF NOT EXISTS account_email_budgets (
  mailbox_key CHAR(64) NOT NULL PRIMARY KEY,
  sent_at JSON NOT NULL,
  updated_at DATETIME(3) DEFAULT NULL,
  KEY idx_account_email_budgets_updated_at (updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS account_email_changes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tenant_id BIGINT UNSIGNED NOT NULL,
  owner_id BIGINT UNSIGNED NOT NULL,
  admin_id BIGINT UNSIGNED NOT NULL,
  recovery BOOLEAN NOT NULL,
  case_reference VARCHAR(96) NOT NULL,
  created_at DATETIME(3) NOT NULL,
  KEY idx_account_email_changes_tenant_id (tenant_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS account_email_recoveries (
  tenant_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  token_digest CHAR(64) NOT NULL,
  UNIQUE KEY idx_account_email_recoveries_token_digest (token_digest),
  admin_id BIGINT UNSIGNED NOT NULL,
  case_reference VARCHAR(96) NOT NULL,
  issuance VARCHAR(64) NOT NULL,
  expires_at DATETIME(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
