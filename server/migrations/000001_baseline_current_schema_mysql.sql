-- Baseline schema for WAPro server (MySQL)
-- Generated from current production schema on 2026-06-24.
-- This file is intentionally idempotent for fresh initialization and baseline marking.

SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS;
SET FOREIGN_KEY_CHECKS=0;
SET @OLD_SQL_MODE=@@SQL_MODE;
SET SQL_MODE='NO_AUTO_VALUE_ON_ZERO';

-- Table: `admin_api_keys`
CREATE TABLE IF NOT EXISTS `admin_api_keys` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `tenant_id` bigint unsigned DEFAULT NULL,
  `admin_user_id` bigint unsigned NOT NULL,
  `name` varchar(191) NOT NULL,
  `key_hash` varchar(64) NOT NULL,
  `key_prefix` varchar(32) NOT NULL,
  `permissions` text,
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `last_used_at` datetime DEFAULT NULL,
  `expires_at` datetime DEFAULT NULL,
  `created_by` bigint unsigned DEFAULT NULL,
  `updated_by` bigint unsigned DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_admin_api_keys_key_hash` (`key_hash`),
  KEY `idx_admin_api_keys_tenant_id` (`tenant_id`),
  KEY `idx_admin_api_keys_admin_user_id` (`admin_user_id`),
  KEY `idx_admin_api_keys_key_prefix` (`key_prefix`),
  KEY `idx_admin_api_keys_is_active` (`is_active`),
  CONSTRAINT `fk_admin_api_keys_admin_user` FOREIGN KEY (`admin_user_id`) REFERENCES `admin_users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_admin_api_keys_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `admin_permissions`
CREATE TABLE IF NOT EXISTS `admin_permissions` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `name` varchar(100) NOT NULL,
  `display_name` varchar(255) NOT NULL,
  `resource` varchar(100) NOT NULL,
  `action` varchar(50) NOT NULL,
  `description` text,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_admin_permissions_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `admin_roles`
CREATE TABLE IF NOT EXISTS `admin_roles` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `tenant_id` bigint unsigned DEFAULT NULL,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `name` varchar(50) NOT NULL,
  `display_name` varchar(255) NOT NULL,
  `description` text,
  `permissions` text,
  `is_active` tinyint(1) DEFAULT '1',
  PRIMARY KEY (`id`),
  KEY `idx_admin_roles_tenant_id` (`tenant_id`),
  KEY `idx_admin_roles_tenant_name` (`tenant_id`,`name`),
  CONSTRAINT `fk_admin_roles_tenant_id` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `admin_sessions`
CREATE TABLE IF NOT EXISTS `admin_sessions` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `admin_user_id` bigint unsigned NOT NULL,
  `token` varchar(255) NOT NULL,
  `expires_at` datetime(3) NOT NULL,
  `ip_address` varchar(45) DEFAULT NULL,
  `user_agent` text,
  `is_active` tinyint(1) DEFAULT '1',
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_admin_sessions_token` (`token`),
  KEY `idx_admin_sessions_admin_user_id` (`admin_user_id`),
  CONSTRAINT `fk_admin_sessions_admin_user` FOREIGN KEY (`admin_user_id`) REFERENCES `admin_users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `admin_users`
CREATE TABLE IF NOT EXISTS `admin_users` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `tenant_id` bigint unsigned DEFAULT NULL,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `username` varchar(191) NOT NULL,
  `email` varchar(191) NOT NULL,
  `password_hash` varchar(255) NOT NULL,
  `display_name` varchar(255) DEFAULT NULL,
  `role` varchar(50) NOT NULL DEFAULT 'admin',
  `is_super_admin` tinyint(1) NOT NULL DEFAULT '0',
  `is_active` tinyint(1) DEFAULT '1',
  `last_login_at` datetime(3) DEFAULT NULL,
  `created_by` bigint unsigned DEFAULT NULL,
  `updated_by` bigint unsigned DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_admin_users_username` (`username`),
  UNIQUE KEY `idx_admin_users_email` (`email`),
  KEY `idx_admin_users_tenant_id` (`tenant_id`),
  KEY `idx_admin_users_is_super_admin` (`is_super_admin`),
  CONSTRAINT `fk_admin_users_tenant_id` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `cloud_actions`
CREATE TABLE IF NOT EXISTS `cloud_actions` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `tenant_id` bigint unsigned NOT NULL,
  `user_id` bigint unsigned NOT NULL,
  `action_id` varchar(50) NOT NULL,
  `name` varchar(100) NOT NULL,
  `action` text,
  `checked` bigint DEFAULT '0',
  `icon` varchar(50) DEFAULT NULL,
  `label` varchar(200) DEFAULT NULL,
  `description` varchar(500) DEFAULT NULL,
  `is_default` tinyint(1) DEFAULT '0',
  `priority` bigint DEFAULT '0',
  `version` bigint unsigned DEFAULT '1',
  `data_updated_at` datetime(3) NOT NULL,
  `source` varchar(50) DEFAULT 'extension',
  `is_deleted` tinyint(1) DEFAULT '0',
  PRIMARY KEY (`id`),
  KEY `idx_cloud_actions_action_id` (`action_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `cloud_ai_analysis_reports`
CREATE TABLE IF NOT EXISTS `cloud_ai_analysis_reports` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `tenant_id` bigint unsigned NOT NULL,
  `user_id` bigint unsigned NOT NULL,
  `external_id` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `title` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `description` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `prompt_id` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `prompt_name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `prompt_type` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `contacts` json DEFAULT NULL,
  `message_count` int DEFAULT '0',
  `results` json DEFAULT NULL,
  `contact_details` json DEFAULT NULL,
  `markdown_content` text COLLATE utf8mb4_unicode_ci,
  `status` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT 'completed',
  `error` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `version` bigint DEFAULT '0',
  `deleted_at` timestamp NULL DEFAULT NULL,
  `is_deleted` tinyint(1) NOT NULL DEFAULT '0',
  `data_updated_at` datetime(3) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_cloud_ai_analysis_reports_tenant_id` (`tenant_id`),
  KEY `idx_cloud_ai_analysis_reports_user_id` (`user_id`),
  KEY `idx_cloud_ai_analysis_reports_prompt_id` (`prompt_id`),
  KEY `idx_cloud_ai_analysis_reports_deleted_at` (`deleted_at`),
  KEY `idx_cloud_ai_analysis_reports_status` (`status`),
  KEY `idx_data_updated_at` (`data_updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Table: `cloud_ai_prompts`
CREATE TABLE IF NOT EXISTS `cloud_ai_prompts` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `tenant_id` bigint unsigned NOT NULL,
  `user_id` bigint unsigned NOT NULL,
  `external_id` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `content` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `type` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT 'custom',
  `description` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `is_built_in` tinyint(1) DEFAULT '0',
  `is_active` tinyint(1) DEFAULT '1',
  `usage_count` int DEFAULT '0',
  `version` bigint DEFAULT '0',
  `deleted_at` timestamp NULL DEFAULT NULL,
  `is_deleted` tinyint(1) NOT NULL DEFAULT '0',
  `data_updated_at` datetime(3) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_cloud_ai_prompts_tenant_id` (`tenant_id`),
  KEY `idx_cloud_ai_prompts_user_id` (`user_id`),
  KEY `idx_cloud_ai_prompts_deleted_at` (`deleted_at`),
  KEY `idx_cloud_ai_prompts_type` (`type`),
  KEY `idx_data_updated_at` (`data_updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Table: `cloud_call_logs`
CREATE TABLE IF NOT EXISTS `cloud_call_logs` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `tenant_id` bigint unsigned NOT NULL COMMENT 'ID of the tenant this call log belongs to',
  `user_id` bigint unsigned NOT NULL COMMENT 'ID of the user who owns this call log',
  `call_id` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'Unique identifier for the call from WhatsApp',
  `remote` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'Remote phone number for the call',
  `from_user` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'Caller phone number',
  `to_user` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'Recipient phone number',
  `from_me` tinyint(1) DEFAULT '0' COMMENT 'Whether the call was initiated by the user',
  `type` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'Call type (incoming, outgoing, missed)',
  `timestamp` timestamp NULL DEFAULT NULL COMMENT 'When the call occurred',
  `call_outcome` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'Call result (answered, missed, rejected)',
  `is_video_call` tinyint(1) DEFAULT '0' COMMENT 'Whether this was a video call',
  `call_duration` int DEFAULT '0' COMMENT 'Call duration in seconds',
  `call_creator` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'User who created the call',
  `call_participants` json DEFAULT NULL COMMENT 'JSON data of call participants',
  `view_mode` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'How the call should be displayed',
  `message_range_index` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'Message range index for call context',
  `row_id` bigint DEFAULT '0' COMMENT 'Internal WhatsApp row ID',
  `is_md_history_msg` tinyint(1) DEFAULT '0' COMMENT 'Whether this is a media device history message',
  `is_call_link` tinyint(1) DEFAULT '0' COMMENT 'Whether this contains a call link',
  `star` tinyint(1) DEFAULT '0' COMMENT 'Whether the call is starred',
  `ephemeral_duration` int DEFAULT '0' COMMENT 'Ephemeral message duration in seconds',
  `version` int DEFAULT '1' COMMENT 'Optimistic locking version',
  `source` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT 'server' COMMENT 'Data source (client, server, sync)',
  `is_deleted` tinyint(1) DEFAULT '0' COMMENT 'Soft delete flag',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `data_updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT 'When the call data was last updated',
  `self_phone` varchar(45) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
  `remote_phone` varchar(45) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
  `caller_phone` varchar(45) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
  `callee_phone` varchar(45) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
  `remote_external_id` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
  `caller_external_id` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
  `callee_external_id` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
  PRIMARY KEY (`id`),
  KEY `idx_cloud_call_logs_tenant_id` (`tenant_id`),
  KEY `idx_cloud_call_logs_user_id` (`user_id`),
  KEY `idx_cloud_call_logs_call_id` (`call_id`),
  KEY `idx_cloud_call_logs_tenant_call` (`tenant_id`,`call_id`),
  KEY `idx_cloud_call_logs_user_call` (`user_id`,`call_id`),
  KEY `idx_cloud_call_logs_timestamp` (`timestamp`),
  KEY `idx_cloud_call_logs_data_updated_at` (`data_updated_at`),
  KEY `idx_cloud_call_logs_is_deleted` (`is_deleted`),
  KEY `idx_cloud_call_logs_type` (`type`),
  KEY `idx_cloud_call_logs_call_outcome` (`call_outcome`),
  KEY `idx_cloud_call_logs_remote` (`remote`),
  KEY `idx_cloud_call_logs_user_deleted_timestamp` (`user_id`,`is_deleted`,`timestamp` DESC),
  KEY `idx_cloud_call_logs_user_deleted_updated` (`user_id`,`is_deleted`,`data_updated_at` DESC),
  KEY `idx_cloud_call_logs_tenant_deleted_updated` (`tenant_id`,`is_deleted`,`data_updated_at` DESC),
  KEY `idx_call_logs_self_phone_time` (`self_phone`,`timestamp`,`id`),
  KEY `idx_call_logs_remote_phone_time` (`remote_phone`,`timestamp`,`id`),
  KEY `idx_call_logs_caller_phone_time` (`caller_phone`,`timestamp`,`id`),
  KEY `idx_call_logs_callee_phone_time` (`callee_phone`,`timestamp`,`id`),
  KEY `idx_call_logs_user_self_phone_time` (`user_id`,`self_phone`,`timestamp`,`id`),
  KEY `idx_call_logs_user_remote_phone_time` (`user_id`,`remote_phone`,`timestamp`,`id`),
  KEY `idx_call_logs_user_caller_phone_time` (`user_id`,`caller_phone`,`timestamp`,`id`),
  KEY `idx_call_logs_user_callee_phone_time` (`user_id`,`callee_phone`,`timestamp`,`id`),
  KEY `idx_call_logs_remote_external_time` (`remote_external_id`,`timestamp`,`id`),
  KEY `idx_call_logs_caller_external_time` (`caller_external_id`,`timestamp`,`id`),
  KEY `idx_call_logs_callee_external_time` (`callee_external_id`,`timestamp`,`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Stores WhatsApp call log data synced from client devices';

-- Table: `cloud_campaigns`
CREATE TABLE IF NOT EXISTS `cloud_campaigns` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `tenant_id` bigint unsigned DEFAULT NULL,
  `user_id` bigint unsigned DEFAULT NULL,
  `campaign_id` varchar(191) DEFAULT NULL,
  `name` varchar(255) DEFAULT NULL,
  `message_id` varchar(255) DEFAULT NULL,
  `contact_ids` json DEFAULT NULL,
  `status` varchar(32) DEFAULT NULL,
  `scheduled_at` datetime(3) DEFAULT NULL,
  `completed_at` datetime(3) DEFAULT NULL,
  `success_count` bigint DEFAULT NULL,
  `failed_count` bigint DEFAULT NULL,
  `message_content` text,
  `message_media` json DEFAULT NULL,
  `message_delay` bigint DEFAULT NULL,
  `failure_reason` text,
  `failed_at` datetime(3) DEFAULT NULL,
  `paused_at` datetime(3) DEFAULT NULL,
  `resumed_at` datetime(3) DEFAULT NULL,
  `contact_results` json DEFAULT NULL,
  `version` bigint unsigned DEFAULT NULL,
  `data_updated_at` datetime(3) DEFAULT NULL,
  `source` varchar(32) DEFAULT NULL,
  `is_deleted` tinyint(1) DEFAULT NULL,
  `payload` json DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_campaign_tenant` (`campaign_id`),
  KEY `idx_cloud_campaigns_tenant_id` (`tenant_id`),
  KEY `idx_cloud_campaigns_user_id` (`user_id`),
  KEY `idx_cloud_campaigns_data_updated_at` (`data_updated_at`),
  KEY `idx_cloud_campaigns_is_deleted` (`is_deleted`),
  KEY `idx_cloud_campaigns_admin_list` (`is_deleted`,`created_at`,`id`),
  KEY `idx_cloud_campaigns_admin_tenant_list` (`tenant_id`,`is_deleted`,`created_at`,`id`),
  KEY `idx_cloud_campaigns_admin_tenant_status_list` (`tenant_id`,`status`,`is_deleted`,`created_at`,`id`),
  KEY `idx_cloud_campaigns_admin_user_list` (`user_id`,`is_deleted`,`created_at`,`id`),
  KEY `idx_cloud_campaigns_admin_status_list` (`status`,`is_deleted`,`created_at`,`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `cloud_chat_message_user_states`
CREATE TABLE IF NOT EXISTS `cloud_chat_message_user_states` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `tenant_id` bigint unsigned NOT NULL,
  `user_id` bigint unsigned NOT NULL,
  `message_id` varchar(191) NOT NULL,
  `chat_id` varchar(191) NOT NULL,
  `timestamp` bigint NOT NULL DEFAULT '0',
  `is_from_me` tinyint(1) NOT NULL DEFAULT '0',
  `ack` int NOT NULL DEFAULT '0',
  `is_deleted` tinyint(1) NOT NULL DEFAULT '0',
  `data_updated_at` datetime(3) DEFAULT NULL,
  `version` bigint unsigned NOT NULL DEFAULT '1',
  `source` varchar(32) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_chat_message_user_state_unique` (`tenant_id`,`user_id`,`message_id`),
  KEY `idx_chat_message_user_state_chat` (`tenant_id`,`user_id`,`chat_id`,`timestamp`),
  KEY `idx_chat_message_user_states_message_id` (`message_id`),
  KEY `idx_chat_message_user_states_data_updated_at` (`data_updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `cloud_chat_messages`
CREATE TABLE IF NOT EXISTS `cloud_chat_messages` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `tenant_id` bigint unsigned DEFAULT NULL,
  `user_id` bigint unsigned DEFAULT NULL,
  `message_id` varchar(191) DEFAULT NULL,
  `chat_id` varchar(191) DEFAULT NULL,
  `from` varchar(191) DEFAULT NULL,
  `to` varchar(191) DEFAULT NULL,
  `body` text,
  `type` varchar(32) DEFAULT NULL,
  `timestamp` bigint DEFAULT NULL,
  `is_from_me` tinyint(1) DEFAULT NULL,
  `is_media` tinyint(1) DEFAULT NULL,
  `ack` bigint DEFAULT NULL,
  `has_reaction` tinyint(1) DEFAULT NULL,
  `is_forwarded` tinyint(1) DEFAULT NULL,
  `is_deleted` tinyint(1) DEFAULT NULL,
  `extra` json DEFAULT NULL,
  `data_updated_at` datetime(3) DEFAULT NULL,
  `version` bigint unsigned DEFAULT NULL,
  `source` varchar(32) DEFAULT NULL,
  `quoted_message_id` varchar(191) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_chat_message_unique` (`message_id`),
  KEY `idx_chat_message_tenant_chat` (`tenant_id`,`chat_id`),
  KEY `idx_cloud_chat_messages_user_id` (`user_id`),
  KEY `idx_cloud_chat_messages_from` (`from`),
  KEY `idx_cloud_chat_messages_to` (`to`),
  KEY `idx_cloud_chat_messages_type` (`type`),
  KEY `idx_chat_message_timestamp` (`timestamp`),
  KEY `idx_cloud_chat_messages_is_from_me` (`is_from_me`),
  KEY `idx_cloud_chat_messages_is_deleted` (`is_deleted`),
  KEY `idx_cloud_chat_messages_data_updated_at` (`data_updated_at`),
  KEY `idx_cloud_chat_messages_quoted_message_id` (`quoted_message_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `cloud_contact_mappings`
CREATE TABLE IF NOT EXISTS `cloud_contact_mappings` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `tenant_id` bigint unsigned NOT NULL DEFAULT '0',
  `user_id` bigint unsigned NOT NULL DEFAULT '0',
  `contact_id` bigint unsigned NOT NULL,
  `lookup_value` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `lookup_type` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'alias',
  `contact_external_id` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
  `phone` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_cloud_contact_mapping_lookup` (`tenant_id`,`user_id`,`lookup_value`),
  KEY `idx_cloud_contact_mapping_contact` (`contact_id`),
  KEY `idx_cloud_contact_mapping_phone` (`phone`),
  KEY `idx_cloud_contact_mapping_external` (`contact_external_id`),
  CONSTRAINT `fk_cloud_contact_mappings_contact` FOREIGN KEY (`contact_id`) REFERENCES `cloud_contacts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Table: `cloud_contacts`
CREATE TABLE IF NOT EXISTS `cloud_contacts` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `tenant_id` bigint unsigned DEFAULT NULL,
  `user_id` bigint unsigned DEFAULT NULL,
  `contact_external_id` varchar(191) DEFAULT NULL,
  `contact_info` json DEFAULT NULL,
  `custom_data` json DEFAULT NULL,
  `is_active` tinyint(1) DEFAULT NULL,
  `version` bigint unsigned DEFAULT NULL,
  `data_updated_at` datetime(3) DEFAULT NULL,
  `source` varchar(32) DEFAULT NULL,
  `is_deleted` tinyint(1) DEFAULT NULL,
  `payload` json DEFAULT NULL,
  `server` varchar(45) DEFAULT NULL,
  `display_name` varchar(200) DEFAULT NULL,
  `phone` varchar(45) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_cloud_contacts_tenant_id` (`tenant_id`),
  KEY `idx_cloud_contacts_user_id` (`user_id`),
  KEY `idx_cloud_contacts_data_updated_at` (`data_updated_at`),
  KEY `idx_cloud_contacts_is_deleted` (`is_deleted`),
  KEY `idx_cloud_contacts_external_id` (`contact_external_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `cloud_custom_tags`
CREATE TABLE IF NOT EXISTS `cloud_custom_tags` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `tenant_id` bigint unsigned DEFAULT NULL,
  `user_id` bigint unsigned DEFAULT NULL,
  `tag_id` varchar(191) DEFAULT NULL,
  `name` varchar(100) DEFAULT NULL,
  `color` varchar(20) DEFAULT NULL,
  `version` bigint unsigned DEFAULT NULL,
  `data_updated_at` datetime(3) DEFAULT NULL,
  `source` varchar(32) DEFAULT NULL,
  `is_deleted` tinyint(1) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_tag_tenant` (`tag_id`),
  KEY `idx_cloud_custom_tags_tenant_id` (`tenant_id`),
  KEY `idx_cloud_custom_tags_user_id` (`user_id`),
  KEY `idx_cloud_custom_tags_data_updated_at` (`data_updated_at`),
  KEY `idx_cloud_custom_tags_is_deleted` (`is_deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `cloud_knowledge_entries`
CREATE TABLE IF NOT EXISTS `cloud_knowledge_entries` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `tenant_id` bigint unsigned DEFAULT NULL,
  `user_id` bigint unsigned DEFAULT NULL,
  `entry_id` varchar(191) DEFAULT NULL,
  `title` text,
  `answer` text,
  `tags` json DEFAULT NULL,
  `version` bigint unsigned DEFAULT NULL,
  `data_updated_at` datetime(3) DEFAULT NULL,
  `source` varchar(32) DEFAULT NULL,
  `is_deleted` tinyint(1) DEFAULT NULL,
  `payload` json DEFAULT NULL,
  `answer_type` varchar(50) NOT NULL DEFAULT 'text',
  `workflow_id` varchar(100) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_knowledge_tenant` (`entry_id`),
  KEY `idx_cloud_knowledge_entries_tenant_id` (`tenant_id`),
  KEY `idx_cloud_knowledge_entries_user_id` (`user_id`),
  KEY `idx_cloud_knowledge_entries_data_updated_at` (`data_updated_at`),
  KEY `idx_cloud_knowledge_entries_is_deleted` (`is_deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `cloud_media`
CREATE TABLE IF NOT EXISTS `cloud_media` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `tenant_id` bigint unsigned NOT NULL COMMENT 'ID of the tenant this media belongs to',
  `user_id` bigint unsigned NOT NULL COMMENT 'ID of the user who owns this media',
  `media_id` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'Unique identifier for the media from client',
  `name` varchar(500) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'Display name of the media file',
  `original_name` varchar(500) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'Original filename from WhatsApp',
  `type` enum('image','video','audio','document','other') COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'Media type classification',
  `size` bigint unsigned NOT NULL COMMENT 'File size in bytes',
  `url` varchar(1000) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'Public URL for accessing the media file',
  `local_path` varchar(1000) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'Local file path for downloaded media',
  `mime_type` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'MIME content type of the media',
  `chat_id` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'WhatsApp chat ID where media was shared',
  `message_id` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'WhatsApp message ID for the media',
  `width` int DEFAULT NULL COMMENT 'Media width in pixels (for images/videos)',
  `height` int DEFAULT NULL COMMENT 'Media height in pixels (for images/videos)',
  `duration` decimal(10,3) DEFAULT NULL COMMENT 'Duration in seconds for audio/video files',
  `tags` json DEFAULT NULL COMMENT 'Array of tag names associated with this media',
  `description` text COLLATE utf8mb4_unicode_ci COMMENT 'User-defined description of the media',
  `used_count` int DEFAULT '0' COMMENT 'Number of times this media has been used',
  `thumbnail_url` varchar(1000) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'URL for thumbnail preview',
  `checksum` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'SHA-256 hash for deduplication and integrity',
  `version` int DEFAULT '1' COMMENT 'Optimistic locking version',
  `source` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT 'client' COMMENT 'Data source (client, server, sync)',
  `is_deleted` tinyint(1) DEFAULT '0' COMMENT 'Soft delete flag',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `data_updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT 'When the media data was last updated',
  PRIMARY KEY (`id`),
  KEY `idx_cloud_media_tenant_id` (`tenant_id`),
  KEY `idx_cloud_media_user_id` (`user_id`),
  KEY `idx_cloud_media_media_id` (`media_id`),
  KEY `idx_cloud_media_name` (`name`),
  KEY `idx_cloud_media_type` (`type`),
  KEY `idx_cloud_media_chat_id` (`chat_id`),
  KEY `idx_cloud_media_created_at` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Stores media file information synced from client devices';

-- Table: `cloud_media_tags`
CREATE TABLE IF NOT EXISTS `cloud_media_tags` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `tenant_id` bigint unsigned NOT NULL COMMENT 'ID of the tenant this tag belongs to',
  `user_id` bigint unsigned NOT NULL COMMENT 'ID of the user who owns this tag',
  `tag_id` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'Unique identifier for the tag from client',
  `name` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'Tag name',
  `color` varchar(7) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'Tag color in hex format (e.g., #FF5733)',
  `usage_count` int DEFAULT '0' COMMENT 'Number of media files using this tag',
  `version` int DEFAULT '1' COMMENT 'Optimistic locking version',
  `source` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT 'client' COMMENT 'Data source (client, server, sync)',
  `is_deleted` tinyint(1) DEFAULT '0' COMMENT 'Soft delete flag',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `data_updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT 'When the tag data was last updated',
  PRIMARY KEY (`id`),
  KEY `idx_cloud_media_tags_tenant_id` (`tenant_id`),
  KEY `idx_cloud_media_tags_user_id` (`user_id`),
  KEY `idx_cloud_media_tags_tag_id` (`tag_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Stores media tag information synced from client devices';

-- Table: `cloud_messages`
CREATE TABLE IF NOT EXISTS `cloud_messages` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `tenant_id` bigint unsigned DEFAULT NULL,
  `user_id` bigint unsigned DEFAULT NULL,
  `message_id` varchar(191) DEFAULT NULL,
  `template` text,
  `subject` text,
  `content` text,
  `is_active` tinyint(1) DEFAULT NULL,
  `version` bigint unsigned DEFAULT NULL,
  `data_updated_at` datetime(3) DEFAULT NULL,
  `source` varchar(32) DEFAULT NULL,
  `is_deleted` tinyint(1) DEFAULT NULL,
  `payload` json DEFAULT NULL,
  `workflow_id` varchar(200) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_message_tenant` (`message_id`),
  KEY `idx_cloud_messages_tenant_id` (`tenant_id`),
  KEY `idx_cloud_messages_user_id` (`user_id`),
  KEY `idx_cloud_messages_data_updated_at` (`data_updated_at`),
  KEY `idx_cloud_messages_is_deleted` (`is_deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `cloud_plugins`
CREATE TABLE IF NOT EXISTS `cloud_plugins` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `tenant_id` bigint unsigned NOT NULL,
  `user_id` bigint unsigned NOT NULL,
  `plugin_id` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `icon` varchar(200) COLLATE utf8mb4_unicode_ci DEFAULT '?',
  `webhook_url` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `credential_id` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT '',
  `scope` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'all' COMMENT 'all, individual, group',
  `position` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'right-of-name' COMMENT 'right-of-name, below-name',
  `enabled` tinyint(1) DEFAULT '1',
  `version` bigint unsigned DEFAULT '1',
  `data_updated_at` datetime(3) NOT NULL,
  `source` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT 'extension',
  `is_deleted` tinyint(1) DEFAULT '0',
  `created_at` datetime(3) DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_cloud_plugins_tenant_user` (`tenant_id`,`user_id`),
  KEY `idx_cloud_plugins_plugin_id` (`plugin_id`),
  KEY `idx_cloud_plugins_enabled` (`enabled`),
  KEY `idx_cloud_plugins_is_deleted` (`is_deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Plugin configurations for WhatsApp Plus extension';

-- Table: `cloud_time_based_replies`
CREATE TABLE IF NOT EXISTS `cloud_time_based_replies` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `tenant_id` bigint unsigned DEFAULT NULL,
  `user_id` bigint unsigned DEFAULT NULL,
  `reply_id` varchar(191) DEFAULT NULL,
  `name` text,
  `start_time` varchar(5) DEFAULT NULL,
  `end_time` varchar(5) DEFAULT NULL,
  `message` text,
  `days_of_week` json DEFAULT NULL,
  `enabled` tinyint(1) DEFAULT NULL,
  `version` bigint unsigned DEFAULT NULL,
  `data_updated_at` datetime(3) DEFAULT NULL,
  `source` longtext,
  `is_deleted` tinyint(1) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_cloud_time_based_replies_tenant_id` (`tenant_id`),
  KEY `idx_cloud_time_based_replies_user_id` (`user_id`),
  KEY `idx_cloud_time_based_replies_data_updated_at` (`data_updated_at`),
  KEY `idx_cloud_time_based_replies_is_deleted` (`is_deleted`),
  KEY `idx_cloud_time_based_replies_reply_id` (`reply_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `cloud_todos`
CREATE TABLE IF NOT EXISTS `cloud_todos` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `tenant_id` bigint unsigned DEFAULT NULL,
  `user_id` bigint unsigned DEFAULT NULL,
  `todo_id` varchar(191) DEFAULT NULL,
  `title` text,
  `completed` tinyint(1) DEFAULT NULL,
  `contact_ids` json DEFAULT NULL,
  `due_date` datetime(3) DEFAULT NULL,
  `version` bigint unsigned DEFAULT NULL,
  `data_updated_at` datetime(3) DEFAULT NULL,
  `source` varchar(32) DEFAULT NULL,
  `is_deleted` tinyint(1) DEFAULT NULL,
  `payload` json DEFAULT NULL,
  `auto_execute` tinyint(1) DEFAULT '0' COMMENT 'Enable automatic execution of todo on due date',
  `execution_config` json DEFAULT NULL COMMENT 'Configuration for auto-execution (message template, workflow, custom message)',
  `executed` tinyint(1) DEFAULT '0' COMMENT 'Whether the todo has been executed',
  `executed_at` timestamp NULL DEFAULT NULL COMMENT 'Timestamp when the todo was executed',
  `execution_error` text COMMENT 'Error message if execution failed',
  `message_id` varchar(191) DEFAULT NULL COMMENT 'Linked WhatsApp message ID for navigation from todo to message',
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_todo_tenant` (`todo_id`),
  KEY `idx_cloud_todos_tenant_id` (`tenant_id`),
  KEY `idx_cloud_todos_user_id` (`user_id`),
  KEY `idx_cloud_todos_data_updated_at` (`data_updated_at`),
  KEY `idx_cloud_todos_is_deleted` (`is_deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `common_actions`
CREATE TABLE IF NOT EXISTS `common_actions` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `action_id` varchar(50) NOT NULL,
  `name` varchar(100) NOT NULL,
  `action` text,
  `icon` varchar(50) DEFAULT NULL,
  `label` varchar(200) DEFAULT NULL,
  `description` varchar(500) DEFAULT NULL,
  `priority` bigint DEFAULT '0',
  `is_active` tinyint(1) DEFAULT '1',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uni_common_actions_action_id` (`action_id`),
  UNIQUE KEY `idx_common_actions_action_id` (`action_id`),
  KEY `idx_common_actions_action_code` (`action_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `custom_tags`
CREATE TABLE IF NOT EXISTS `custom_tags` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `tenant_id` bigint unsigned NOT NULL,
  `user_id` bigint unsigned NOT NULL,
  `name` varchar(100) NOT NULL,
  `color` varchar(20) DEFAULT NULL,
  `is_active` tinyint(1) DEFAULT '1',
  PRIMARY KEY (`id`),
  KEY `idx_custom_tags_tenant_id` (`tenant_id`),
  KEY `idx_custom_tags_user_id` (`user_id`),
  CONSTRAINT `fk_custom_tags_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`),
  CONSTRAINT `fk_custom_tags_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `extension_permissions`
CREATE TABLE IF NOT EXISTS `extension_permissions` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `tenant_id` bigint unsigned NOT NULL,
  `user_id` bigint unsigned NOT NULL,
  `smart_reply` tinyint(1) DEFAULT '1',
  `translate` tinyint(1) DEFAULT '1',
  `screenshot` tinyint(1) DEFAULT '1',
  `quick_reply` tinyint(1) DEFAULT '1',
  `message_functions` tinyint(1) DEFAULT '1',
  `pages` text,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_user_permission` (`user_id`),
  KEY `idx_extension_permissions_tenant_id` (`tenant_id`),
  KEY `idx_extension_permissions_user_id` (`user_id`),
  CONSTRAINT `fk_extension_permissions_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`),
  CONSTRAINT `fk_extension_permissions_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `file_uploads`
CREATE TABLE IF NOT EXISTS `file_uploads` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `tenant_id` bigint unsigned NOT NULL COMMENT 'ID of the tenant this file belongs to',
  `user_id` bigint unsigned NOT NULL COMMENT 'ID of the user who uploaded this file',
  `file_key` varchar(500) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'S3 storage key for the file',
  `file_name` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'Original filename',
  `file_url` varchar(1000) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'Public URL for accessing the file',
  `file_size` bigint NOT NULL COMMENT 'File size in bytes',
  `checksum` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'SHA-256 hash of the file for deduplication',
  `content_type` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'MIME content type of the file',
  `folder` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'Storage folder path',
  `upload_count` int DEFAULT '1' COMMENT 'Number of times this file has been uploaded',
  `last_upload_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT 'When this file was last uploaded',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_file_uploads_unique_checksum_user` (`checksum`,`user_id`),
  UNIQUE KEY `idx_file_uploads_unique_filekey_user` (`file_key`,`user_id`),
  KEY `idx_file_uploads_tenant_id` (`tenant_id`),
  KEY `idx_file_uploads_user_id` (`user_id`),
  KEY `idx_file_uploads_file_key` (`file_key`),
  KEY `idx_file_uploads_checksum` (`checksum`),
  KEY `idx_file_uploads_last_upload_at` (`last_upload_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Stores uploaded file information for deduplication and tracking';

-- Table: `logs`
CREATE TABLE IF NOT EXISTS `logs` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `type` varchar(16) NOT NULL,
  `message` text NOT NULL,
  `data` json DEFAULT NULL,
  `tenant_id` bigint unsigned NOT NULL,
  `user_id` bigint unsigned NOT NULL,
  `timestamp` datetime(3) NOT NULL,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `deleted_at` datetime(3) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_logs_type` (`type`),
  KEY `idx_logs_tenant_id` (`tenant_id`),
  KEY `idx_logs_user_id` (`user_id`),
  KEY `idx_logs_timestamp` (`timestamp`),
  KEY `idx_logs_deleted_at` (`deleted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `settings`
CREATE TABLE IF NOT EXISTS `settings` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `tenant_id` bigint unsigned NOT NULL,
  `user_id` bigint unsigned NOT NULL,
  `key` varchar(255) NOT NULL,
  `value` longtext,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `deleted_at` datetime(3) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_user_key` (`user_id`,`key`),
  KEY `idx_settings_tenant_id` (`tenant_id`),
  KEY `idx_settings_deleted_at` (`deleted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `tenant_public_configs`
CREATE TABLE IF NOT EXISTS `tenant_public_configs` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `tenant_id` bigint unsigned NOT NULL,
  `enabled` tinyint(1) DEFAULT '0',
  `allowed_contact_ids` json DEFAULT NULL,
  `allowed_ips` json DEFAULT NULL,
  `message_templates` json DEFAULT NULL,
  `knowledge_base` json DEFAULT NULL,
  `tasks` json DEFAULT NULL,
  `flows` json DEFAULT NULL,
  `plugins` json DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tenant_public_configs_tenant_id` (`tenant_id`),
  KEY `idx_tenant_public_configs_tenant_id` (`tenant_id`),
  KEY `idx_tenant_public_configs_enabled` (`enabled`),
  CONSTRAINT `fk_tenant_public_configs_tenant_id` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Stores tenant-level public configs that can be synced to extension clients';

-- Table: `tenants`
CREATE TABLE IF NOT EXISTS `tenants` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `admin_user_id` bigint unsigned DEFAULT NULL,
  `external_id` varchar(191) DEFAULT NULL,
  `code` varchar(32) NOT NULL,
  `name` longtext,
  `locale` longtext,
  `is_active` tinyint(1) DEFAULT NULL,
  `billing_email` longtext,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_tenants_code` (`code`),
  UNIQUE KEY `idx_tenants_external_id` (`external_id`),
  KEY `idx_tenants_admin_user_id` (`admin_user_id`),
  CONSTRAINT `fk_tenants_admin_user` FOREIGN KEY (`admin_user_id`) REFERENCES `admin_users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `user_actions`
CREATE TABLE IF NOT EXISTS `user_actions` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `tenant_id` bigint unsigned NOT NULL,
  `user_id` bigint unsigned NOT NULL,
  `name` varchar(100) NOT NULL,
  `action` text,
  `checked` bigint DEFAULT '0',
  `icon` varchar(100) DEFAULT NULL,
  `label` varchar(255) DEFAULT NULL,
  `description` text,
  `is_active` tinyint(1) DEFAULT '1',
  PRIMARY KEY (`id`),
  KEY `idx_user_actions_tenant_id` (`tenant_id`),
  KEY `idx_user_actions_user_id` (`user_id`),
  CONSTRAINT `fk_user_actions_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`),
  CONSTRAINT `fk_user_actions_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `user_whatsapp_roles`
CREATE TABLE IF NOT EXISTS `user_whatsapp_roles` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `user_id` bigint unsigned NOT NULL,
  `role_id` bigint unsigned NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_user_whatsapp_roles_user_role` (`user_id`,`role_id`),
  KEY `idx_user_whatsapp_roles_user_id` (`user_id`),
  KEY `idx_user_whatsapp_roles_role_id` (`role_id`),
  CONSTRAINT `fk_user_whatsapp_roles_role` FOREIGN KEY (`role_id`) REFERENCES `whatsapp_roles` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_user_whatsapp_roles_role_id` FOREIGN KEY (`role_id`) REFERENCES `whatsapp_roles` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_user_whatsapp_roles_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_user_whatsapp_roles_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `users`
CREATE TABLE IF NOT EXISTS `users` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `tenant_id` bigint unsigned DEFAULT NULL,
  `external_id` varchar(191) DEFAULT NULL,
  `email` varchar(191) DEFAULT NULL,
  `password` longtext,
  `role` longtext,
  `whatsapp_role_id` bigint unsigned DEFAULT NULL,
  `whats_app_role_id` bigint unsigned DEFAULT NULL,
  `display_name` longtext,
  `phone` longtext,
  `locale` longtext,
  `status` longtext,
  `permissions` text,
  `last_login_at` datetime(3) DEFAULT NULL,
  `profile_image` longtext,
  `auth_token` varchar(191) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_user_external_tenant` (`tenant_id`,`external_id`),
  KEY `idx_users_tenant_id` (`tenant_id`),
  KEY `idx_users_whats_app_role_id` (`whats_app_role_id`),
  KEY `idx_users_auth_token` (`auth_token`),
  KEY `idx_users_whatsapp_role_id` (`whatsapp_role_id`),
  CONSTRAINT `fk_users_whats_app_role` FOREIGN KEY (`whats_app_role_id`) REFERENCES `whatsapp_roles` (`id`),
  CONSTRAINT `fk_users_whatsapp_role_id` FOREIGN KEY (`whatsapp_role_id`) REFERENCES `whatsapp_roles` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `whatsapp_role_actions`
CREATE TABLE IF NOT EXISTS `whatsapp_role_actions` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `role_id` bigint unsigned NOT NULL,
  `action_id` bigint unsigned NOT NULL,
  `checked` bigint DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_whatsapp_role_actions_role_action` (`role_id`,`action_id`),
  KEY `idx_whatsapp_role_actions_role_id` (`role_id`),
  KEY `idx_whatsapp_role_actions_action_id` (`action_id`),
  CONSTRAINT `fk_whatsapp_role_actions_action` FOREIGN KEY (`action_id`) REFERENCES `common_actions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_whatsapp_role_actions_action_id` FOREIGN KEY (`action_id`) REFERENCES `common_actions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_whatsapp_role_actions_role` FOREIGN KEY (`role_id`) REFERENCES `whatsapp_roles` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_whatsapp_role_actions_role_id` FOREIGN KEY (`role_id`) REFERENCES `whatsapp_roles` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `whatsapp_role_permissions`
CREATE TABLE IF NOT EXISTS `whatsapp_role_permissions` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `role_id` bigint unsigned NOT NULL,
  `smart_reply` tinyint(1) DEFAULT '1',
  `translate` tinyint(1) DEFAULT '1',
  `screenshot` tinyint(1) DEFAULT '1',
  `quick_reply` tinyint(1) DEFAULT '1',
  `message_functions` tinyint(1) DEFAULT '1',
  `pages` text,
  `operations` text,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_role_permission_role` (`role_id`),
  CONSTRAINT `fk_whatsapp_role_permissions_role` FOREIGN KEY (`role_id`) REFERENCES `whatsapp_roles` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_whatsapp_role_permissions_role_id` FOREIGN KEY (`role_id`) REFERENCES `whatsapp_roles` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: `whatsapp_roles`
CREATE TABLE IF NOT EXISTS `whatsapp_roles` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `created_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) DEFAULT NULL,
  `tenant_id` bigint unsigned NOT NULL,
  `name` varchar(100) NOT NULL,
  `description` varchar(500) DEFAULT NULL,
  `is_active` tinyint(1) DEFAULT '1',
  `is_default` tinyint(1) DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_role_name_tenant` (`tenant_id`,`name`),
  KEY `idx_whatsapp_roles_tenant_id` (`tenant_id`),
  KEY `idx_whatsapp_roles_tenant_default` (`tenant_id`,`is_default`),
  CONSTRAINT `fk_whatsapp_roles_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_whatsapp_roles_tenant_id` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

SET SQL_MODE=@OLD_SQL_MODE;
SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS;
