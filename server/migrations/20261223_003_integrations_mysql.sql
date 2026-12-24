-- External systems of a workspace, the requests defined for them and a log of runs.
-- user_id is NULL for team connections and names the only user of a personal one.
CREATE TABLE IF NOT EXISTS `integration_connections` (
  `id` varchar(40) NOT NULL,
  `created_at` datetime(3) NOT NULL,
  `updated_at` datetime(3) NOT NULL,
  `tenant_id` bigint unsigned NOT NULL,
  `user_id` bigint unsigned DEFAULT NULL,
  `name` varchar(80) NOT NULL,
  `base_url` varchar(500) NOT NULL,
  `auth_type` varchar(16) NOT NULL,
  `auth_in` varchar(16) NOT NULL DEFAULT '',
  `auth_name` varchar(100) NOT NULL DEFAULT '',
  `auth_username` varchar(255) NOT NULL DEFAULT '',
  `secret` text,
  `version` bigint unsigned NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  KEY `idx_integration_connections_tenant_user` (`tenant_id`, `user_id`),
  KEY `idx_integration_connections_user` (`user_id`),
  CONSTRAINT `fk_integration_connections_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_integration_connections_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `integration_actions` (
  `id` varchar(40) NOT NULL,
  `created_at` datetime(3) NOT NULL,
  `updated_at` datetime(3) NOT NULL,
  `tenant_id` bigint unsigned NOT NULL,
  `connection_id` varchar(40) NOT NULL,
  `name` varchar(80) NOT NULL,
  `kind` varchar(16) NOT NULL,
  `request` mediumtext NOT NULL,
  `output` mediumtext NOT NULL,
  `timeout_seconds` int NOT NULL,
  `version` bigint unsigned NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  KEY `idx_integration_actions_tenant` (`tenant_id`),
  KEY `idx_integration_actions_connection` (`connection_id`),
  CONSTRAINT `fk_integration_actions_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_integration_actions_connection` FOREIGN KEY (`connection_id`) REFERENCES `integration_connections` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Runs outlive their action, so they have no key to it. They hold no input, output or address.
CREATE TABLE IF NOT EXISTS `integration_runs` (
  `id` varchar(40) NOT NULL,
  `started_at` datetime(3) NOT NULL,
  `tenant_id` bigint unsigned NOT NULL,
  `user_id` bigint unsigned NOT NULL,
  `action_id` varchar(40) DEFAULT NULL,
  `team` tinyint(1) NOT NULL,
  `test` tinyint(1) NOT NULL,
  `duration_ms` bigint NOT NULL,
  `result` varchar(32) NOT NULL,
  `upstream_status` int DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_integration_runs_tenant_started` (`tenant_id`, `started_at`, `id`),
  KEY `idx_integration_runs_user_started` (`tenant_id`, `user_id`, `started_at`, `id`),
  KEY `idx_integration_runs_started` (`started_at`),
  CONSTRAINT `fk_integration_runs_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
