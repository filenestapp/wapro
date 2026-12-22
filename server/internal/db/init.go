package db

import (
	"fmt"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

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
