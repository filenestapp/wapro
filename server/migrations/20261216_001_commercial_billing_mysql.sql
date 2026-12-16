-- 20261216_001_commercial_billing_mysql.sql
-- Commercialization Phase 2: SaaS Plans, Subscriptions, Usage Metering, and Stripe Webhook Idempotency.
-- Safe and idempotent for existing MySQL deployments.

SET @db_name := DATABASE();

-- 1) Add stripe_customer_id to tenants if missing
SELECT COUNT(*) INTO @col_exists
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = @db_name
  AND TABLE_NAME = 'tenants'
  AND COLUMN_NAME = 'stripe_customer_id';

SET @ddl := IF(@col_exists = 0,
  'ALTER TABLE `tenants`
    ADD COLUMN `stripe_customer_id` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `billing_email`,
    ADD INDEX `idx_tenants_stripe_customer_id` (`stripe_customer_id`)',
  'SELECT 1');

PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 2) Plans catalog
CREATE TABLE IF NOT EXISTS `plans` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `code` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` varchar(128) COLLATE utf8mb4_unicode_ci NOT NULL,
  `description` text COLLATE utf8mb4_unicode_ci,
  `currency` varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'usd',
  `price_monthly_cents` bigint NOT NULL DEFAULT 0,
  `price_yearly_cents` bigint NOT NULL DEFAULT 0,
  `stripe_price_id_monthly` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `stripe_price_id_yearly` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `seat_limit` int NOT NULL DEFAULT 1,
  `ai_credits_monthly` int NOT NULL DEFAULT 50,
  `storage_limit_mb` int NOT NULL DEFAULT 100,
  `entitlements_json` text COLLATE utf8mb4_unicode_ci,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_plans_code` (`code`),
  KEY `idx_plans_stripe_price_id_monthly` (`stripe_price_id_monthly`),
  KEY `idx_plans_stripe_price_id_yearly` (`stripe_price_id_yearly`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3) Tenant subscriptions
CREATE TABLE IF NOT EXISTS `subscriptions` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `tenant_id` bigint unsigned NOT NULL,
  `plan_id` bigint unsigned DEFAULT NULL,
  `plan_code` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'free',
  `stripe_customer_id` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `stripe_subscription_id` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `status` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'free',
  `billing_interval` varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'month',
  `seat_limit` int NOT NULL DEFAULT 1,
  `ai_credits_limit` int NOT NULL DEFAULT 50,
  `storage_limit_mb` int NOT NULL DEFAULT 100,
  `current_period_start` datetime(3) DEFAULT NULL,
  `current_period_end` datetime(3) DEFAULT NULL,
  `trial_ends_at` datetime(3) DEFAULT NULL,
  `cancel_at_period_end` tinyint(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_subscriptions_tenant_id` (`tenant_id`),
  KEY `idx_subscriptions_plan_id` (`plan_id`),
  KEY `idx_subscriptions_stripe_customer_id` (`stripe_customer_id`),
  KEY `idx_subscriptions_stripe_subscription_id` (`stripe_subscription_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4) Monthly usage aggregates per tenant
CREATE TABLE IF NOT EXISTS `usage_periods` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `tenant_id` bigint unsigned NOT NULL,
  `period_key` varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL,
  `ai_credits_used` int NOT NULL DEFAULT 0,
  `storage_bytes_used` bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_usage_period_tenant_key` (`tenant_id`, `period_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5) Usage audit ledger
CREATE TABLE IF NOT EXISTS `usage_ledgers` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `tenant_id` bigint unsigned NOT NULL,
  `user_id` bigint unsigned DEFAULT 0,
  `period_key` varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL,
  `metric` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `feature` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `amount` bigint NOT NULL DEFAULT 0,
  `metadata` text COLLATE utf8mb4_unicode_ci,
  PRIMARY KEY (`id`),
  KEY `idx_usage_ledgers_tenant_id` (`tenant_id`),
  KEY `idx_usage_ledgers_user_id` (`user_id`),
  KEY `idx_usage_ledgers_period_key` (`period_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6) Stripe webhook idempotency table
CREATE TABLE IF NOT EXISTS `billing_events` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `stripe_event_id` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `event_type` varchar(128) COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'processed',
  `processed_at` datetime(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_billing_events_stripe_event_id` (`stripe_event_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7) Seed default Free / Pro / Business plans
INSERT IGNORE INTO `plans` (
  `created_at`, `updated_at`, `code`, `name`, `description`, `currency`,
  `price_monthly_cents`, `price_yearly_cents`, `seat_limit`, `ai_credits_monthly`, `storage_limit_mb`, `is_active`
) VALUES
  (NOW(3), NOW(3), 'free', 'Free', 'Essential local WhatsApp productivity tools and starter AI credits.', 'usd', 0, 0, 1, 50, 100, 1),
  (NOW(3), NOW(3), 'pro', 'Pro', 'Cloud sync, bulk campaigns, AI assistant & translation, and analytics for power sellers.', 'usd', 1900, 18200, 1, 2000, 2048, 1),
  (NOW(3), NOW(3), 'business', 'Business', 'Multi-seat team workspace, webhooks, plugins, workflows, and shared admin portal.', 'usd', 4900, 47000, 3, 10000, 10240, 1);
