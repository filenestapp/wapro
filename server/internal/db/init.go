package db

import (
	"fmt"
	"log"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// Initialize sets up the database connection and runs migrations
func Initialize(cfg *config.Config) (*gorm.DB, error) {
	// Connect to database
	db, err := Connect(cfg)
	if err != nil {
		return nil, fmt.Errorf("failed to connect to database: %w", err)
	}

	// Run migrations
	if err := AutoMigrate(db); err != nil {
		return nil, fmt.Errorf("failed to run migrations: %w", err)
	}

	// Create indexes for better performance
	if err := createIndexes(db); err != nil {
		log.Printf("Warning: Failed to create some indexes: %v", err)
	}

	log.Println("Database initialized successfully")
	return db, nil
}

// createIndexes creates additional indexes for better query performance
func createIndexes(db *gorm.DB) error {
	// CloudContact indexes
	if err := db.Exec(`
		CREATE INDEX IF NOT EXISTS idx_cloud_contacts_tenant_user_active
		ON cloud_contacts(tenant_id, user_id, is_active)
	`).Error; err != nil {
		return err
	}

	if err := db.Exec(`
		CREATE INDEX IF NOT EXISTS idx_cloud_contacts_data_updated_at
		ON cloud_contacts(data_updated_at DESC)
	`).Error; err != nil {
		return err
	}

	// CloudMessage indexes
	if err := db.Exec(`
		CREATE INDEX IF NOT EXISTS idx_cloud_messages_tenant_user_active
		ON cloud_messages(tenant_id, user_id, is_active)
	`).Error; err != nil {
		return err
	}

	// CloudCampaign indexes
	if err := db.Exec(`
		CREATE INDEX IF NOT EXISTS idx_cloud_campaigns_tenant_user_status
		ON cloud_campaigns(tenant_id, user_id, status)
	`).Error; err != nil {
		return err
	}

	if err := db.Exec(`
		CREATE INDEX IF NOT EXISTS idx_cloud_campaigns_scheduled_at
		ON cloud_campaigns(scheduled_at)
	`).Error; err != nil {
		return err
	}

	// CloudTodo indexes
	if err := db.Exec(`
		CREATE INDEX IF NOT EXISTS idx_cloud_todos_tenant_user_completed
		ON cloud_todos(tenant_id, user_id, completed)
	`).Error; err != nil {
		return err
	}

	if err := db.Exec(`
		CREATE INDEX IF NOT EXISTS idx_cloud_todos_due_date
		ON cloud_todos(due_date)
	`).Error; err != nil {
		return err
	}

	// CloudKnowledgeEntry indexes
	if err := db.Exec(`
		CREATE INDEX IF NOT EXISTS idx_cloud_knowledge_entries_tenant_user
		ON cloud_knowledge_entries(tenant_id, user_id)
	`).Error; err != nil {
		return err
	}

	// TimeBasedReply indexes
	if err := db.Exec(`
		CREATE INDEX IF NOT EXISTS idx_time_based_replies_tenant_user_enabled
		ON time_based_replies(tenant_id, user_id, enabled)
	`).Error; err != nil {
		return err
	}

	// CloudChatMessage indexes
	if err := db.Exec(`
		CREATE INDEX IF NOT EXISTS idx_cloud_chat_messages_tenant_user_chat
		ON cloud_chat_messages(tenant_id, user_id, chat_id, timestamp DESC)
	`).Error; err != nil {
		return err
	}

	// Log indexes
	if err := db.Exec(`
		CREATE INDEX IF NOT EXISTS idx_logs_tenant_user_type_timestamp
		ON logs(tenant_id, user_id, type, timestamp DESC)
	`).Error; err != nil {
		return err
	}

	return nil
}

// GetSchemaVersion returns the current schema version
func GetSchemaVersion() int {
	return 10 // Matching client-side version 10
}

// ValidateSchema checks if all required tables exist
func ValidateSchema(db *gorm.DB) error {
	requiredTables := []interface{}{
		&models.Tenant{},
		&models.User{},
		&models.CloudContact{},
		&models.CloudMessage{},
		&models.CloudCampaign{},
		&models.CloudTodo{},
		&models.CloudKnowledgeEntry{},
		&models.CloudTimeBasedReply{},
		&models.CloudChatMessage{},
		&models.Setting{},
		&models.Log{},
		// New models
		&models.UserAction{},
		&models.CustomTag{},
		&models.ExtensionPermission{},
	}

	for _, model := range requiredTables {
		if !db.Migrator().HasTable(model) {
			return fmt.Errorf("required table for model %T does not exist", model)
		}
	}

	return nil
}
